import ipaddress, json, os, subprocess, threading, time
from . import config, db
from .policy import Policy, parse_ports

_lock = threading.Lock()
G6 = "fd5c::2"      # every guest has this IPv6 address inside, like 10.0.0.2. It is translated twice, as for IPv4
PRIVATE = ("0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.168.0.0/16 "
           "198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/3").split()


def sh(cmd, check=True, stdin=None):
    r = subprocess.run(cmd, shell=isinstance(cmd, str), capture_output=True, text=True, input=stdin)
    if check and r.returncode:
        raise RuntimeError(f"{cmd if isinstance(cmd, str) else ' '.join(cmd)}: {r.stderr.strip()[:2000]}")
    return r.stdout


def addrs(n):
    base = f"10.99.{n >> 6}."
    o = (n & 63) << 2
    return f"{base}{o + 1}", f"{base}{o + 2}"


def addrs6(n):
    return f"fd5b:0:0:{n:x}::1", f"fd5b:0:0:{n:x}::2"


def blocks():
    """IPv6 blocks of this server that sandboxes get addresses from."""
    return [r["addr"] for r in db.q("select addr from ips order by addr") if ":" in r["addr"]]


def v6out(sb):
    """IPv6 has no site checks, so a sandbox with any network rule may not start connections over it."""
    p = effective(sb)
    return p.default == "allow" and not p.rules and bool(db.one("select 1 from exposures where sandbox_id=? and ip like '%:%'", sb["id"]))


def _up6(n):
    """IPv6 for one running sandbox. Safe to repeat."""
    if not os.path.exists(f"/sys/class/net/sbv{n}"):
        return
    host, peer = addrs6(n)
    sh(f"""set -e
sysctl -qw net.ipv6.conf.sbv{n}.accept_ra=0 net.ipv6.conf.sbv{n}.disable_ipv6=0 net.ipv6.conf.sbv{n}.force_forwarding=1
ip -6 addr replace {host}/64 dev sbv{n} nodad
ip netns exec sb{n} sysctl -qw net.ipv6.conf.all.disable_ipv6=0 net.ipv6.conf.all.forwarding=1
ip -n sb{n} -6 addr replace {peer}/64 dev up0 nodad
ip -n sb{n} -6 addr replace fd5c::1/64 dev tap0 nodad
ip -n sb{n} -6 route replace default via {host} dev up0""")
    sh(["ip", "netns", "exec", ns(n), "nft", "-f", "-"], stdin=f"""
table ip6 g
delete table ip6 g
table ip6 g {{
  chain raw {{ type filter hook prerouting priority -300; iifname "tap0" ip6 saddr != {{ {G6}, fe80::/10 }} drop; }}
  chain pre {{ type nat hook prerouting priority -100; iifname "up0" ip6 daddr {peer} meta l4proto {{ tcp, udp }} dnat to {G6}; iifname "up0" ip6 daddr {peer} icmpv6 type echo-request dnat to {G6}; }}
  chain in {{ type filter hook input priority 0; policy drop; ct state established accept; icmpv6 type {{ nd-neighbor-solicit, nd-neighbor-advert }} accept; }}
  chain post {{ type nat hook postrouting priority 100; oifname "up0" ip6 saddr {G6} snat to {peer}; }}
}}""")


def sync6():
    """The router asks who has an address, so the server holds the ones in use. The firewall keeps them away from the server's own programs."""
    want = {r["ip"] for r in db.q("select ip from exposures where ip like '%:%'")}
    ours = [ipaddress.ip_network(b) for b in blocks()]
    have = {a["local"] for l in json.loads(sh(["ip", "-j", "-6", "addr", "show", "dev", config.WAN])) for a in l.get("addr_info", [])
            if a.get("local") and a["prefixlen"] == 128 and not a.get("dynamic") and any(ipaddress.ip_address(a["local"]) in b for b in ours)}
    if want - have:
        sh(f"sysctl -qw net.ipv6.conf.{config.WAN}.force_forwarding=1")
    for a in want - have:       # never chosen as the source of the server's own connections
        sh(["ip", "-6", "addr", "replace", f"{a}/128", "dev", config.WAN, "nodad", "preferred_lft", "0"])
    for a in have - want:
        sh(["ip", "-6", "addr", "del", f"{a}/128", "dev", config.WAN], check=False)


def ns(n):
    return f"sb{n}"


def up(n):
    """A private network namespace per VM, so every guest can keep the same address, even after a fork.
    The gateway's MAC is fixed too: a fork wakes up with its parent's ARP table."""
    host, peer = addrs(n)
    down(n)
    sh(f"""set -e
ip netns add sb{n}
ip link add sbv{n} type veth peer name up0 netns sb{n}
ip addr add {host}/30 dev sbv{n}
sysctl -qw net.ipv6.conf.sbv{n}.disable_ipv6=1 net.ipv4.conf.sbv{n}.rp_filter=1
ip link set sbv{n} up
ip netns exec sb{n} sysctl -qw net.ipv4.ip_forward=1 net.ipv6.conf.all.disable_ipv6=1
ip -n sb{n} link set lo up
ip -n sb{n} addr add {peer}/30 dev up0
ip -n sb{n} link set up0 up
ip -n sb{n} route add default via {host}
ip netns exec sb{n} ip tuntap add tap0 mode tap user {uid(n)}
ip -n sb{n} link set tap0 address 06:00:0a:00:00:01
ip -n sb{n} addr add 10.0.0.1/30 dev tap0
ip -n sb{n} link set tap0 up""")
    sh(["ip", "netns", "exec", ns(n), "nft", "-f", "-"], stdin=f"""
table ip g {{
  chain raw {{ type filter hook prerouting priority -300; iifname "tap0" ip saddr != 10.0.0.2 drop; }}
  chain pre {{ type nat hook prerouting priority -100; iifname "tap0" ip daddr 10.0.0.1 dnat to {config.GW}; iifname "up0" ip daddr {peer} dnat to 10.0.0.2; }}
  chain in {{ type filter hook input priority 0; policy drop; ct state established accept; icmp type echo-request accept; }}
  chain post {{ type nat hook postrouting priority 100; oifname "up0" snat to {peer}; }}
}}""")


def down(n):
    sh(f"ip netns del sb{n}; ip link del sbv{n}", check=False)


def uid(n):
    return 200000 + n


def flush_conns(n):
    peer = addrs(n)[1]
    p6 = addrs6(n)[1]
    sh(f"conntrack -D -s {peer}; conntrack -D -r {peer}; conntrack -D -f ipv6 -s {p6}; conntrack -D -f ipv6 -r {p6}", check=False)


def flush_exposure(e):
    """End the connections that used this mapping, and no others."""
    f = f"conntrack -D -f {'ipv6' if ':' in e['ip'] else 'ipv4'}"
    if e["public_port"]:
        sh(f"{f} -p {e['proto']} --orig-dst {e['ip']} --orig-port-dst {e['public_port']}", check=False)
    else:
        sh(f"{f} --orig-dst {e['ip']}; {f} --reply-dst {e['ip']}", check=False)


def _ports(r):
    p = parse_ports(r.ports)
    if not p:
        return "" if r.proto == "any" else f"meta l4proto {r.proto} "
    s = "{ " + ", ".join(f"{a}-{b}" if a != b else str(a) for a, b in p) + " }"
    return (f"meta l4proto {{ tcp, udp }} th dport {s} " if r.proto == "any" else f"{r.proto} dport {s} ")


def global_policy():
    return Policy(**(db.setting("global_policy") or {"rules": []}))


def effective(sb):
    return Policy(**json.loads(sb["policy"])).merged(global_policy())


def render():
    sbs = {s["id"]: s for s in db.q("select * from sandboxes")}
    extra = {r["addr"] for r in db.q("select addr from ips") if ":" not in r["addr"]}
    ips = extra | {config.MAIN_IP}
    own6 = blocks()
    now = time.time()
    sets, chains, pre, post, jumps, out6 = [], [], [], [], [], []
    for e in db.q("select * from exposures order by public_port is null, id"):
        sb = sbs.get(e["sandbox_id"])
        if not sb:
            continue
        if ":" in e["ip"]:
            peer, src = addrs6(sb["n"])[1], json.loads(e["sources"])
            m = f'iifname "{config.WAN}" ip6 daddr {e["ip"]} ' + (f"ip6 saddr {{ {', '.join(src)} }} " if src else "")
            pre += [f"{m}meta l4proto {{ tcp, udp }} dnat ip6 to {peer}", f"{m}icmpv6 type echo-request dnat ip6 to {peer}"]
            post.append(f'ip6 saddr {peer} oifname "{config.WAN}" snat ip6 to {e["ip"]}')
            if v6out(sb):
                out6.append(f'"sbv{sb["n"]}"')
            continue
        peer = addrs(sb["n"])[1]
        src = json.loads(e["sources"])
        m = f'iifname "{config.WAN}" ip daddr {e["ip"]} ' + (f"ip saddr {{ {', '.join(src)} }} " if src else "")
        if e["public_port"]:
            pre.append(f'{m}{e["proto"]} dport {e["public_port"]} dnat ip to {peer}:{e["guest_port"]}')
        else:
            pre += [f"{m}meta l4proto {{ tcp, udp }} dnat ip to {peer}", f"{m}icmp type echo-request dnat ip to {peer}"]
            post.append(f'ip saddr {peer} oifname "{config.WAN}" snat ip to {e["ip"]}')
    for sb in sbs.values():
        n, pol, peer = sb["n"], effective(sb), addrs(sb["n"])[1]
        body = [f"ip saddr != {peer} drop"]
        ip_allow_web = []
        for r in pol.rules:
            if r.type == "ip" and r.action == "deny":
                body.append(f"ip daddr {r.value} {_ports(r)}drop")
        for i, r in enumerate(pol.rules):
            if r.type != "domain":
                continue
            live = {d["ip"] for d in db.q("select domain, ip from dnsmap where sandbox_id=? and expires>?", sb["id"], now) if r.domain_ok(d["domain"])}
            el = f" elements = {{ {', '.join(f'{x} timeout 10m' for x in sorted(live))} }};" if live else ""
            sets.append(f"  set s{n}_{i} {{ type ipv4_addr; flags timeout;{el} }}")
            if r.action == "deny":
                body.append(f"ip daddr @s{n}_{i} {_ports(r)}drop")
        for i, r in enumerate(pol.rules):
            if r.action != "allow":
                continue
            if r.type == "ip":
                body.append(f"ip daddr {r.value} {_ports(r)}accept")
                ip_allow_web += [(p, r.value) for p in (80, 443) if r.port_ok(p)]
            else:
                body.append(f"ip daddr @s{n}_{i} {_ports(r)}accept")
        if pol.default == "allow":
            body.append("tcp dport 25 drop")
            if pol.has_domains:
                body.append("udp dport 443 drop")   # QUIC would hide the site name; browsers fall back to TCP
            body.append("accept")
        else:
            body.append("drop")
        if pol.has_domains:
            # Web traffic goes through the gateway, which checks the real site name, not only the IP.
            for p, gw in ((80, config.GW_HTTP), (443, config.GW_TLS)):
                for port, cidr in ip_allow_web:
                    if port == p:
                        pre.append(f'iifname "sbv{n}" ip daddr {cidr} tcp dport {p} accept')
                pre.append(f'iifname "sbv{n}" ip daddr != {config.GW} tcp dport {p} dnat ip to {config.GW}:{gw}')
        chains.append(f"  chain f{n} {{\n    " + "\n    ".join(body) + "\n  }")
        jumps.append(f'"sbv{n}" : jump f{n}')
    nl = "\n    "
    # Traffic for an address of ours that no mapping took must not travel on, nor reach the server.
    lost = f'iifname "{config.WAN}" ip daddr {{ {", ".join(sorted(extra))} }} drop' if extra else ""
    hold = f'ip6 daddr {{ {", ".join(own6)} }} ' if own6 else ""
    guard6 = f"{hold}icmpv6 type {{ nd-neighbor-solicit, nd-neighbor-advert }} accept\n    {hold}drop" if own6 else ""
    vmap = f"iifname vmap {{ {', '.join(jumps)} }}" if jumps else ""
    return f"""table inet sandbox
delete table inet sandbox
table inet sandbox {{
  set private4 {{ type ipv4_addr; flags interval; auto-merge; elements = {{ {', '.join(PRIVATE + sorted(ips))} }}; }}
{chr(10).join(sets)}
{chr(10).join(chains)}
  chain pre {{ type nat hook prerouting priority dstnat - 5;
    iifname "sbv*" meta l4proto {{ tcp, udp }} th dport 53 dnat ip to {config.GW}
    {nl.join(pre)}
  }}
  chain post {{ type nat hook postrouting priority srcnat - 5;
    {nl.join(post)}
    ip saddr 10.99.0.0/16 oifname "{config.WAN}" masquerade
  }}
  chain guest_in {{
    icmpv6 type {{ nd-neighbor-solicit, nd-neighbor-advert }} accept
    ip daddr {config.GW} udp dport 53 accept
    ip daddr {config.GW} tcp dport {{ 53, {config.GW_API}, {config.GW_HTTP}, {config.GW_TLS} }} accept
    ip daddr {config.GW} ct state established,related accept
    drop
  }}
  chain input {{ type filter hook input priority filter - 10;
    iifname "sbv*" jump guest_in
    {guard6}
    iifname != {{ "lo" }} ip daddr {config.GW} iifname != "sbv*" drop
  }}
  chain from_guest6 {{
    oifname != "{config.WAN}" drop
    ip6 saddr != fd5b::/32 drop
    ip6 daddr != 2000::/3 drop
    ip6 daddr {{ {', '.join(["2001::/32", "2001:db8::/32", "2002::/16"] + own6)} }} drop
    ct state established,related accept
    tcp dport 25 drop
    {f"iifname {{ {', '.join(sorted(set(out6)))} }} accept" if out6 else ""}
    drop
  }}
  chain from_guest {{
    meta nfproto ipv6 goto from_guest6
    oifname != "{config.WAN}" drop
    ip daddr @private4 drop
    ct state established,related accept
    {vmap}
    drop
  }}
  chain to_guest {{
    iifname != "{config.WAN}" drop
    ct state established,related accept
    ct status dnat accept
    drop
  }}
  chain forwarding {{ type filter hook forward priority filter - 10;
    {lost}
    iifname "sbv*" jump from_guest
    oifname "sbv*" jump to_guest
  }}
}}
"""


def reload(guests=True):
    """guests=False leaves the sandboxes' own network namespaces alone: the gateway may not enter them."""
    with _lock:
        sh(["nft", "-f", "-"], stdin=render())
        if guests:
            for r in db.q("select distinct s.n from exposures e join sandboxes s on s.id=e.sandbox_id where e.ip like '%:%'"):
                _up6(r["n"])
            sync6()


def setup(guests=True):
    sh(f"ip link add sbgw0 type dummy 2>/dev/null; ip addr replace {config.GW}/32 dev sbgw0; ip link set sbgw0 up")
    sh("sysctl -qw net.ipv4.ip_forward=1")
    # Docker drops forwarded traffic by default. Our own table above makes the real decision, earlier.
    for d in ("-i", "-o"):
        if subprocess.run(["iptables", "-C", "DOCKER-USER", d, "sbv+", "-j", "ACCEPT"], capture_output=True).returncode:
            sh(["iptables", "-I", "DOCKER-USER", d, "sbv+", "-j", "ACCEPT"], check=False)
    reload(guests)
