"""Public addresses, tested from outside. Run it on a computer with the SSH tunnel open and IPv4 and IPv6 internet:
PW=<password of admin> python3 tests/ips.py SERVER_IP SERVER_IPV6. Uses temporary sandboxes, a free extra IPv4 address, and lets in only this computer."""
import http.client, json, os, socket, subprocess, sys, time, urllib.request
HOST, MAIN6, cookie, made, res = sys.argv[1], sys.argv[2], "", [], []
def call(m, p, b=None, ok=True):
    c = http.client.HTTPConnection("127.0.0.1", 8700, timeout=90); c.request(m, "/api" + p, json.dumps(b) if b is not None else None, {"Content-Type": "application/json", "Host": "localhost:8700", "Cookie": cookie})
    r = c.getresponse(); d = json.loads(r.read() or "null")
    if ok and r.status >= 300: raise AssertionError(f"{m} {p}: {r.status} {d}")
    return d if ok else (r.status, d, r)
def check(n, good, info=""): res.append(bool(good)); print("PASS" if good else "FAIL", n, "" if good and not info else f"[{info}]", flush=True)
def run(s, cmd, root=False): return call("POST", f"/exec/{s}", {"cmd": cmd, "root": root})["output"].strip()
def get(ip, port=81, path="who", t=4):
    try: return urllib.request.urlopen(f"http://{f'[{ip}]' if ':' in ip else ip}:{port}/{path}", timeout=t).read().decode()
    except Exception as e: return f"no ({type(e).__name__})"
def ping(ip): return subprocess.run(["ping", "-c1", "-W2", ip], capture_output=True).returncode == 0
def mine(v): return subprocess.run(["curl", f"-{v}s", "-m8", "https://ifconfig.me/ip"], capture_output=True, text=True).stdout.strip()
SRV = r'''
import http.server,socket,subprocess
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(s):
        b=b"x"*8000000 if s.path=="/big" else (subprocess.check_output("hostname",text=True).strip()+" "+s.client_address[0].replace("::ffff:","")).encode()
        s.send_response(200); s.send_header("Content-Length",str(len(b))); s.end_headers(); s.wfile.write(b)
    def log_message(s,*a): pass
class S(http.server.ThreadingHTTPServer): address_family=socket.AF_INET6
S(("::",81),H).serve_forever()'''
def new(name):
    s = call("POST", "/sandboxes", {"name": "e2e-" + name, "mem_mib": 1024, "disk_gib": 10})["id"]; made.append(s); return s
def serve(s): run(s, f"cat > /tmp/s.py <<'E'\n{SRV}\nE\n(setsid python3 /tmp/s.py >/tmp/s.log 2>&1 </dev/null &); sleep 0.7", True)
def exp(s): return next(x for x in call("GET", "/state")["sandboxes"] if x["id"] == s)["exposures"]
_, _, r = call("POST", "/login", {"name": "admin", "password": os.environ["PW"]}, ok=False); cookie = r.getheader("Set-Cookie").split(";")[0]
me4, me6 = mine(4), mine(6); net = call("GET", "/network"); used = {e["ip"] for e in net["exposures"]}
IP = next(i["addr"] for i in net["ips"] if ":" not in i["addr"] and i["addr"] not in used); block = next(i["addr"] for i in net["ips"] if ":" in i["addr"])
try:
    a, b = new("ipa"), new("ipb"); serve(a); serve(b); src = {"sources": [me4]}
    check("a free address answers nothing", get(IP, t=2).startswith("no") and not ping(IP)); check("panel is not public", get(HOST, 8700, t=2).startswith("no") and get(HOST, 8800, t=2).startswith("no"))
    check("before: leaves through the server's address", run(a, "curl -4s -m8 https://ifconfig.me/ip") == HOST)
    x = call("POST", f"/expose/{a}", {"ip": IP, **src})["id"]; check("attach whole IPv4", get(IP) == f"e2e-ipa {me4}", get(IP)); check("ping it", ping(IP))
    check("leaves from its own address", run(a, "curl -4s -m8 https://ifconfig.me/ip") == IP); t = time.time(); check("large download", len(get(IP, path="big", t=40)) == 8000000, f"{time.time()-t:.1f}s")
    check("same IP twice is refused", call("POST", f"/expose/{b}", {"ip": IP}, ok=False)[0] == 400)
    p = call("POST", f"/expose/{b}", {"ip": IP, "public_port": 8081, "guest_port": 81, **src})["id"]; check("one port of it to another sandbox", get(IP, 8081).startswith("e2e-ipb") and get(IP).startswith("e2e-ipa"))
    k = socket.create_connection((IP, 81), 5); call("DELETE", f"/expose/{p}"); k.sendall(b"GET /who HTTP/1.0\r\n\r\n"); k.settimeout(5); d = b""
    while (c := k.recv(9999)): d += c
    check("closing a port keeps other connections", b"e2e-ipa" in d and get(IP, 8081, t=2).startswith("no"), d[-60:]); k.close()
    call("PUT", f"/expose/{x}", {"sandbox_id": b}); check("move to another sandbox", get(IP) == f"e2e-ipb {me4}" and run(a, "curl -4s -m8 https://ifconfig.me/ip") == HOST and run(b, "curl -4s -m8 https://ifconfig.me/ip") == IP)
    call("DELETE", f"/expose/{x}"); check("detach", get(IP, t=2).startswith("no") and run(b, "curl -4s -m8 https://ifconfig.me/ip") == HOST and not ping(IP))
    x = call("POST", f"/expose/{a}", {"ip": IP, "sources": ["192.0.2.1"]})["id"]; check("other sources are shut out", get(IP, t=2).startswith("no")); call("DELETE", f"/expose/{x}")
    m = call("POST", f"/expose/{a}", {"ip": HOST, "public_port": 18081, "guest_port": 81, **src})["id"]; check("port on the server's address", get(HOST, 18081) == f"e2e-ipa {me4}"); call("DELETE", f"/expose/{m}"); check("closed again", get(HOST, 18081, t=2).startswith("no"))
    u = call("POST", f"/expose/{a}", {"ip": IP, "proto": "udp", "public_port": 5353, "guest_port": 5000, **src}); run(a, "(setsid python3 -c \"import socket;s=socket.socket(2,2);s.bind(('',5000))\nwhile 1:\n d,f=s.recvfrom(99);s.sendto(b'echo '+d,f)\" >/dev/null 2>&1 </dev/null &); sleep 0.5"); k = socket.socket(2, 2); k.settimeout(4); k.sendto(b"hi", (IP, 5353))
    try: d = k.recv(99)
    except OSError: d = b""
    check("UDP port", d == b"echo hi"); call("DELETE", f"/expose/{u['id']}")
    s6 = {"ip": block, "sources": [me6]}; call("POST", f"/expose/{a}", s6); call("POST", f"/expose/{b}", s6); A, B = (next(e["ip"] for e in exp(s) if ":" in e["ip"]) for s in (a, b)); time.sleep(4)
    check("two random IPv6 addresses", A != B, f"{A} {B}"); check("reached over IPv6", get(A) == f"e2e-ipa {me6}" and get(B) == f"e2e-ipb {me6}", get(A) + " / " + get(B)); check("ping over IPv6", ping(A))
    check("large download over IPv6", len(get(A, path="big", t=40)) == 8000000); check("leaves from its own IPv6", run(a, "curl -6s -m8 https://ifconfig.me/ip") == A, run(a, "curl -6s -m8 https://ifconfig.me/ip"))
    check("only one each", call("POST", f"/expose/{a}", s6, ok=False)[0] == 400); check("the server's SSH is not on it", run(b, "true") == "" and subprocess.run(["ssh-keyscan", "-T3", A], capture_output=True).stdout == b"")
    own = [B, A] + [f"fd5b::{n:x}:0:0:0:{h}" for n in range(3) for h in (1, 2)] + [MAIN6, "fd5c::1", "2606:4700:4700::1111"]
    o = run(a, "for h in " + " ".join(own) + "; do for p in 22 81 443; do (timeout 2 bash -c \"</dev/tcp/$h/$p\" 2>/dev/null && echo $h $p) & done; done; wait; echo end"); lines = set(o.split("\n")) - {f"{A} {p}" for p in (22, 81, 443)}; check("other sandboxes and the server closed over IPv6", lines == {"end", "2606:4700:4700::1111 443"}, o.replace("\n", ", "))
    f = call("POST", f"/fork/{a}", {"count": 1})[0]["id"]; made.append(f); time.sleep(3); check("a fork gets no address, the parent keeps its own", not exp(f) and "fd5c" not in run(f, "ip -6 addr") and get(A).startswith("e2e-ipa"))
    call("PUT", f"/network/policy/{a}", {"default": "allow", "rules": [{"action": "deny", "type": "domain", "value": "example.org"}]}); time.sleep(1.2); check("with rules: no outgoing IPv6, still reachable", run(a, "curl -6s -m4 -o /dev/null -w '%{http_code}' https://[2606:4700:4700::1111]/ -k") == "000" and get(A).startswith("e2e-ipa"))
    call("POST", f"/sandboxes/{a}/hibernate"); call("POST", f"/sandboxes/{a}/start"); time.sleep(3); check("kept after hibernate and wake", get(A).startswith("e2e-ipa"), get(A))
    call("DELETE", f"/expose/{next(e['id'] for e in exp(a) if ':' in e['ip'])}"); time.sleep(3); check("detach IPv6", get(A, t=2).startswith("no") and get(B).startswith("e2e-ipb") and "fd5c" not in run(a, "ip -6 addr"))
finally:
    for s in made: call("DELETE", f"/sandboxes/{s}", ok=False)
    check("nothing left", not [e for e in call("GET", "/network")["exposures"] if e["sandbox_id"] in made]); print(f"{sum(res)}/{len(res)} passed")
