"""Runs as its own process: DNS and web proxy for sandboxes. Decides per sandbox, by the network link the traffic came from."""
import asyncio, ipaddress, socket, struct, time
import dns.flags, dns.message, dns.rcode, dns.rdatatype
from . import config, db, net

_pol = {}


def who(ip):
    """Sandbox and policy for a source address, cached for a second."""
    hit = _pol.get(ip)
    if hit and hit[0] > time.monotonic():
        return hit[1]
    try:
        a, b, c, d = map(int, ip.split("."))
        n = (c << 6) | (d >> 2)
        sb = db.one("select * from sandboxes where n=?", n) if (a, b) == (10, 99) and net.addrs(n)[1] == ip else None
    except ValueError:
        sb = None
    r = (sb, net.effective(sb)) if sb else None
    _pol[ip] = (time.monotonic() + 1, r)
    return r


def seen(sb, host, port, ok):
    db.ex("insert into net_seen values(?,?,?,?,1,?) on conflict do update set hits=hits+1, last=excluded.last", sb["id"], host[:253], port, "allowed" if ok else "blocked", time.time())
    if ok is False or int(time.time()) % 50 == 0:
        db.ex("delete from net_seen where sandbox_id=? and rowid not in (select rowid from net_seen where sandbox_id=? order by last desc limit 500)", sb["id"], sb["id"])


def public(ip):
    a = ipaddress.ip_address(ip)
    own = {config.MAIN_IP} | {r["addr"] for r in db.q("select addr from ips")}
    return a.version == 4 and a.is_global and not a.is_multicast and ip not in own


async def upstream(data):
    loop = asyncio.get_running_loop()
    fut = loop.create_future()

    class P(asyncio.DatagramProtocol):
        def datagram_received(self, d, _):
            if not fut.done() and d[:2] == data[:2]:
                fut.set_result(d)

        def error_received(self, e):
            if not fut.done():
                fut.set_exception(e)
    t, _ = await loop.create_datagram_endpoint(P, remote_addr=(config.UPSTREAM_DNS, 53))
    try:
        t.sendto(data)
        return await asyncio.wait_for(fut, 5)
    finally:
        t.close()


async def answer(data, src):
    w = who(src)
    if not w:
        return None
    sb, pol = w
    q = dns.message.from_wire(data)
    if len(q.question) != 1:
        return None
    name, typ = str(q.question[0].name).rstrip(".").lower(), q.question[0].rdtype
    r = dns.message.make_response(q)
    r.flags |= dns.flags.RA
    if not pol.may_resolve(name):
        seen(sb, name, 53, False)
        r.set_rcode(dns.rcode.REFUSED)
        return r.to_wire()
    if typ in (dns.rdatatype.HTTPS, dns.rdatatype.SVCB) or typ == dns.rdatatype.AAAA and not net.v6out(sb):
        return r.to_wire()    # most sandboxes use only IPv4 for outbound traffic
    clean = dns.message.make_query(q.question[0].name, typ)
    clean.use_edns(0, payload=1232)
    a = dns.message.from_wire(await upstream(clean.to_wire()))
    r.set_rcode(a.rcode())
    r.answer = a.answer
    if pol.has_domains and typ == dns.rdatatype.A:
        ips = {x.address for rr in a.answer if rr.rdtype == dns.rdatatype.A for x in rr if public(x.address)}
        cmds = []
        for i, rule in enumerate(pol.rules):
            if rule.type == "domain" and rule.domain_ok(name):
                cmds += [f"add element inet sandbox s{sb['n']}_{i} {{ {ip} timeout 10m }}" for ip in ips]
        if cmds:
            for ip in ips:
                db.ex("insert into dnsmap values(?,?,?,?) on conflict do update set expires=excluded.expires", sb["id"], name, ip, time.time() + 600)
            p = await asyncio.create_subprocess_exec("nft", "-f", "-", stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
            await p.communicate("\n".join(cmds).encode())
    return r.to_wire()


class Dns(asyncio.DatagramProtocol):
    busy = 0

    def connection_made(self, t):
        self.t = t

    def datagram_received(self, data, addr):
        if Dns.busy < 500:
            asyncio.ensure_future(self.go(data, addr))

    async def go(self, data, addr):
        Dns.busy += 1
        try:
            out = await answer(data, addr[0])
            if out and len(out) > 1232:
                m = dns.message.make_response(dns.message.from_wire(data))
                m.flags |= dns.flags.TC
                out = m.to_wire()
            if out:
                self.t.sendto(out, addr)
        except Exception:
            pass
        finally:
            Dns.busy -= 1


async def dns_tcp(r, w):
    try:
        while True:
            n = struct.unpack("!H", await asyncio.wait_for(r.readexactly(2), 10))[0]
            out = await answer(await asyncio.wait_for(r.readexactly(n), 10), w.get_extra_info("peername")[0])
            if not out:
                break
            w.write(struct.pack("!H", len(out)) + out)
            await w.drain()
    except Exception:
        pass
    finally:
        w.close()


def sni(rec):
    """Server name from a TLS ClientHello. None if there is none."""
    p = 5 + 4 + 2 + 32
    p += 1 + rec[p]
    p += 2 + struct.unpack_from("!H", rec, p)[0]
    p += 1 + rec[p]
    end = p + 2 + struct.unpack_from("!H", rec, p)[0]
    p += 2
    while p + 4 <= end:
        t, n = struct.unpack_from("!HH", rec, p)
        p += 4
        if t == 0:
            m = struct.unpack_from("!H", rec, p + 3)[0]
            return rec[p + 5:p + 5 + m].decode("ascii").lower().rstrip(".")
        p += n
    return None


async def first_bytes(r, tls):
    if tls:
        h = await r.readexactly(5)
        if h[0] != 22:
            return h, None
        buf = h + await r.readexactly(struct.unpack("!H", h[3:5])[0])
        need = 9 + int.from_bytes(buf[6:9], "big")
        body = buf
        while len(body) < need and need < 65536:     # large hellos span several records
            h = await r.readexactly(5)
            part = await r.readexactly(struct.unpack("!H", h[3:5])[0])
            buf, body = buf + h + part, body + part
        return buf, sni(body)
    buf = await r.readuntil(b"\r\n\r\n")
    hosts = [l.split(b":", 1)[1].strip().decode("ascii").lower() for l in buf.split(b"\r\n")[1:] if l.lower().startswith(b"host:")]
    if len(hosts) != 1:
        return buf, None
    return buf, hosts[0].rsplit(":", 1)[0].rstrip(".")


async def pipe(r, w):
    try:
        while b := await asyncio.wait_for(r.read(65536), 900):
            w.write(b)
            await w.drain()
        if w.can_write_eof():
            w.write_eof()
    except Exception:
        w.close()


def proxy(tls):
    port = 443 if tls else 80

    async def go(r, w):
        up = None
        try:
            hit = who(w.get_extra_info("peername")[0])
            if not hit:
                return
            sb, pol = hit
            buf, host = await asyncio.wait_for(first_bytes(r, tls), 10)
            if not host:
                return seen(sb, "(no site name)", port, False)
            try:
                ips = [str(ipaddress.ip_address(host))]
                name = None
            except ValueError:
                name = host
                if not pol.may_resolve(host):
                    return seen(sb, host, port, False)
                ips = [a[4][0] for a in await asyncio.get_running_loop().getaddrinfo(host, port, family=socket.AF_INET, type=socket.SOCK_STREAM)]
            ips = [i for i in ips if public(i) and pol.decide(name, i, port)]
            seen(sb, host, port, bool(ips))
            for ip in ips[:4]:
                try:
                    ur, up = await asyncio.wait_for(asyncio.open_connection(ip, port), 10)
                    break
                except (OSError, asyncio.TimeoutError):
                    continue
            if not up:
                return
            if not tls:
                # One request per connection, so a later request cannot switch to another site.
                head, rest = buf.split(b"\r\n", 1)
                lines = [l for l in rest.split(b"\r\n") if not l.lower().startswith((b"connection:", b"keep-alive:", b"proxy-connection:"))]
                if b"upgrade:" not in rest.lower():
                    buf = head + b"\r\nConnection: close\r\n" + b"\r\n".join(lines)
            up.write(buf)
            await up.drain()
            await asyncio.gather(pipe(r, up), pipe(ur, w))
        except Exception:
            pass
        finally:
            for x in (w, up):
                if x:
                    x.close()
    return go


async def main():
    db.init()
    net.setup(guests=False)   # the panel sets up IPv6 inside the sandboxes
    loop = asyncio.get_running_loop()
    await loop.create_datagram_endpoint(Dns, local_addr=(config.GW, 53))
    await asyncio.start_server(dns_tcp, config.GW, 53)
    await asyncio.start_server(proxy(False), config.GW, config.GW_HTTP, limit=65536)
    await asyncio.start_server(proxy(True), config.GW, config.GW_TLS, limit=131072)
    print("gateway ready", flush=True)
    while True:
        await asyncio.sleep(300)
        db.ex("delete from dnsmap where expires<?", time.time())
        if len(_pol) > 5000:
            _pol.clear()


if __name__ == "__main__":
    asyncio.run(main())
