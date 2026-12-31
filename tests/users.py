"""Accounts, and what one user can reach of another. On the server: sudo venv/bin/python tests/users.py. Makes users e2e-* and removes them."""
import http.client, json, os, re, subprocess, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, "/opt/sandbox-panel/backend"); sys.path.insert(0, os.path.dirname(__file__))
from panel import app as panel, db, users, vms
from mock_model import __file__ as MOCK
from admin import NAME, PW
from panel import config, providers, seal
res = []


def check(name, good, info=""):
    res.append(bool(good)); print("PASS" if good else "FAIL", name, "" if good else f"[{str(info)[:400]}]", flush=True)


class Who:
    def __init__(s, name, pw, agent="test"):
        s.name, s.cookie = name, ""
        st, d, r = s("POST", "/login", {"name": name, "password": pw}, agent=agent)
        s.status, s.said, s.set = st, d, r.getheader("Set-Cookie") or ""
        s.cookie = s.set.split(";")[0]
    def __call__(s, m, p, b=None, headers=None, agent="test"):
        c = http.client.HTTPConnection("127.0.0.1", 8700, timeout=120)
        c.request(m, "/api" + p, json.dumps(b) if b is not None else None, {"Content-Type": "application/json", "Host": "localhost:8700", "Cookie": s.cookie, "User-Agent": agent, **(headers or {})})
        r = c.getresponse(); t = r.read().decode()
        try: d = json.loads(t)
        except ValueError: d = t
        return r.status, d, r
    def get(s, p): st, d, _ = s("GET", p); assert st == 200, (s.name, p, st, d); return d
    def do(s, m, p, b=None): st, d, _ = s(m, p, b); assert st < 300, (s.name, m, p, st, d); return d
    def no(s, m, p, b=None): return s(m, p, b)[0] in (400, 403, 404)


def ws(cookie, sid, origin="http://localhost:8700"):
    c = http.client.HTTPConnection("127.0.0.1", 8700, timeout=15)
    c.request("GET", f"/api/terminal/{sid}", headers={"Host": "localhost:8700", "Origin": origin, "Cookie": cookie, "Connection": "Upgrade", "Upgrade": "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ=="})
    r = c.getresponse(); return r.status, c


def frame(host):
    c = http.client.HTTPConnection("127.0.0.1", 8700, timeout=30); c.request("GET", "/api/session", headers={"Host": host + ":8700"}); return c.getresponse().status


def guest_tool(sid, name):
    from panel import guest_api
    return guest_api.call_tool(vms.get(sid), name, {})


def account(admin, name, role="user"):
    d = admin.do("POST", "/users", {"name": name, "role": role}); first = Who(name, d["password"])
    pw = "correct horse " + os.urandom(6).hex()
    blocked = first("GET", "/state")[0]
    bad = [first("POST", "/me/password", {"old": d["password"], "new": x})[0] for x in ("short", name + "-is-my-password", "aaaaaaaaaaaaaaaa")] + [first("POST", "/me/password", {"old": "wrong", "new": pw})[0]]
    first.do("POST", "/me/password", {"old": d["password"], "new": pw})
    return d["user"]["id"], first, pw, blocked, bad


def clean(admin):
    for p in admin.get("/providers"):
        if p["name"].startswith("e2e"): admin("DELETE", f"/providers/{p['id']}")
    for u in admin.get("/users"):
        if u["name"].startswith("e2e-") and not u["name"].startswith("e2e-adm-"):
            if u["role"] == "admin": admin("PATCH", f"/users/{u['id']}", {"role": "user"})
            admin("DELETE", f"/users/{u['id']}")
    for s in admin.get("/state")["sandboxes"]:
        if s["name"].startswith("e2e-u"): admin("DELETE", f"/sandboxes/{s['id']}")
    for k in admin.get("/knowledge?limit=500&q=e2euser") + admin.get("/knowledge?limit=500&q=e2ebobchain"): admin("DELETE", f"/knowledge/{k['id']}")
    for b in admin.get("/boxes")["boxes"]:
        if b["name"].startswith("e2e-u"): admin("DELETE", f"/boxes/{b['id']}")


def main(admin):
    # Every route has a rule, and every rule a route.
    names = {r.name for r in panel.app.routes if hasattr(r, "dependant") and getattr(r, "methods", None)}
    ruled = panel.OPEN | panel.MINE | panel.ANY
    check("every rule belongs to a route", ruled <= names, ruled - names); check("rules do not overlap", not (panel.MINE & panel.ANY))
    closed = sorted(names - ruled); print("  admin only:", ", ".join(closed))
    check("cookie is hidden from scripts and other sites", "httponly" in admin.set.lower() and "samesite=strict" in admin.set.lower(), admin.set.split("=")[0])
    check("the database holds no usable sign-in", not db.one("select 1 from logins where id=?", admin.cookie.split("=")[1]))

    (ia, a, pa, blocked, bad), (ib, b, pb, _, _) = [account(admin, n) for n in ("e2e-ann", "e2e-bob")]
    check("a first password only lets you change it", blocked == 403, blocked); check("weak and wrong passwords refused", all(x == 400 for x in bad), bad)
    with ThreadPoolExecutor(3) as p:
        fa = p.submit(a.do, "POST", "/sandboxes", {"name": "e2e-ua", "mem_mib": 1024, "disk_gib": 10}); fb = p.submit(b.do, "POST", "/sandboxes", {"name": "e2e-ub", "mem_mib": 1024, "disk_gib": 10}); fo = p.submit(b.do, "POST", "/orchestrator", {"name": "e2e-uo"})
        A, B, O = fa.result()["id"], fb.result()["id"], fo.result()["id"]
    run = lambda who, sid, cmd: who.do("POST", f"/exec/{sid}", {"cmd": cmd})["output"].strip()
    theirs = admin.get("/state")["sandboxes"]; other = next(s["id"] for s in theirs if s["user_id"] not in (ia, ib))
    check("admin sees all, users only their own", {A, B} <= {s["id"] for s in theirs} and [s["id"] for s in a.get("/state")["sandboxes"]] == [A] and {s["id"] for s in b.get("/state")["sandboxes"]} == {B, O})
    check("a user is told no other names", list(a.get("/state")["users"].values()) == ["e2e-ann"])

    # Bob has one of everything. Ann tries each.
    snap = b.do("POST", f"/snapshots/{B}", {"name": "s"})["id"]; tpl = b.do("POST", f"/snapshots/{B}", {"name": "t", "template": True})["id"]
    box = b.do("POST", "/boxes", {"name": "e2e-ubox"})["id"]
    run(b, B, "kb fact e2euser/secret 'bob knows' --box e2e-ubox --tag e2ebob; kb step e2ebobchain one 'First'; true"); k = next((x for x in b.get("/knowledge?q=e2euser")), None)
    check("bob's agent can record", k, run(b, B, "kb fact e2euser/secret 'bob knows' --box e2e-ubox 2>&1; kb --help | head -30")); view = b.do("POST", "/views", {"title": "e2e", "body": "root = Text(\"x\")"})["id"]
    ask = db.insert("approvals", created_at=time.time(), action="tool_call", args=json.dumps({"sandbox_id": B, "session": "x", "request": "y"}), reason="e2e", by_id=None)
    port = db.insert("approvals", created_at=time.time(), action="expose_port", args=json.dumps({"sandbox_id": B, "ip": "192.0.2.1", "public_port": 81}), reason="e2e", by_id=O)
    pol = {"default": "allow", "rules": []}
    for sid, whose in ((B, "bob"), (O, "bob's orchestrator"), (other, "an admin")):
        t = [("PATCH", f"/sandboxes/{sid}", {"tags": ["x"]}), *[("POST", f"/sandboxes/{sid}/{o}", None) for o in ("start", "stop", "restart", "pause", "resume", "hibernate")], ("DELETE", f"/sandboxes/{sid}", None), ("POST", f"/fork/{sid}", {}),
             ("GET", f"/snapshots/{sid}", None), ("POST", f"/snapshots/{sid}", {"name": "x"}), ("POST", f"/restore/{sid}/{snap}", None), ("POST", f"/exec/{sid}", {"cmd": "id"}), ("PUT", f"/files/{sid}?path=x", {}), ("PUT", f"/sandboxes/{sid}/owner", {"owner": None}),
             ("GET", f"/scopes/sandbox:{sid}", None), ("PUT", f"/scopes/sandbox:{sid}", {"prompt": "x"}), ("GET", f"/models?scope=sandbox:{sid}", None), ("PUT", f"/models/sandbox:{sid}", {"name": "x"}), ("GET", f"/opencode/{sid}", None), ("GET", f"/network/{sid}/seen", None),
             ("PUT", f"/network/policy/{sid}", pol), ("GET", f"/agent/{sid}", None), ("POST", f"/agent/{sid}", {"text": "hi"}), ("POST", f"/agent/{sid}/stop", None), ("POST", "/live", {"system": "x", "orchestrator": sid}), ("POST", f"/expose/{sid}", {"ip": "192.0.2.1"})]
        open_ = [x[:2] for x in t if not a.no(*x)]
        check(f"ann cannot touch the sandbox of {whose} ({len(t)} ways)", not open_, open_); check(f"no terminal in the sandbox of {whose}", ws(a.cookie, sid)[0] != 101)
    t = [("PUT", f"/sandboxes/{A}/owner", {"owner": O}), ("DELETE", f"/snapshots/{snap}", None), ("DELETE", f"/snapshots/{tpl}", None), ("POST", f"/restore/{A}/{snap}", None), ("POST", f"/fork/{A}", {"snapshot_id": snap}), ("POST", "/sandboxes", {"name": "e2e-ux", "mem_mib": 1024, "disk_gib": 10, "template": tpl}),
         ("GET", f"/scopes/template:{tpl}", None), ("DELETE", f"/boxes/{box}", None), ("POST", "/knowledge/tag", {"ids": [k["id"]], "add": ["x"]}), ("POST", "/knowledge/move", {"ids": [k["id"]], "box": box}), ("POST", f"/approvals/{ask}", {"approve": True}), ("POST", f"/approvals/{port}", {"approve": False})]
    open_ = [x[:2] for x in t if not a.no(*x)]; check(f"nor bob's snapshots, boxes, knowledge and requests ({len(t)} ways)", not open_, open_)
    a("DELETE", f"/knowledge/{k['id']}"); a("DELETE", f"/views/{view}"); a("POST", "/knowledge/move", {"ids": [k["id"]], "box": 0})
    left = b.get("/knowledge?q=e2euser"); check("deleting or moving by number changes nothing", left and left[0]["box"] == box and any(v["id"] == view for v in b.get("/views")))
    seen = json.dumps([a.get(p) for p in ("/knowledge?limit=500", "/knowledge/filters", "/boxes", "/chains", "/chains/e2ebobchain", "/views", "/events?limit=500", f"/events?sandbox_id={B}", "/network", "/state")])
    check("lists show ann nothing of bob or the admin", not re.search(r"e2euser|e2ebob|e2e-u[bo]|" + B + "|" + other, seen), re.findall(r".{40}(?:e2euser|e2ebob|e2e-u[bo]).{40}", seen)[:2]); check("nor the server's other addresses", a.get("/network")["ips"] == [])
    st, _, _ = b("POST", f"/approvals/{port}", {"approve": True}); check("bob cannot open a port, not even by approving his own agent", st == 403, st); mine = {x["id"]: x["mine"] for x in b.get("/state")["approvals"]}; check("he sees it waiting for an admin", mine.get(port) is False and mine.get(ask) is True, mine)
    b.do("PUT", "/auto-approve", {"calls": True, "requests": True}); time.sleep(.5); check("nor by approving everything", db.one("select status from approvals where id=?", port)["status"] == "pending"); check("auto-approve is each user's own", not a.get("/state")["auto"]["calls"] and db.setting(f"auto_approve:{ib}")["calls"])
    # Everything that is for admins, asked as a user with plausible values.
    fill = {"addr:path": "192.0.2.1", "i": "1", "uid": str(ia), "sid": A, "x": snap, "op": "start", "scope": "global", "name": "global", "target": "global", "pid": "e2e"}
    bodies = {"put_settings": {"orchestrator_max": 1}, "add_user": {"name": "e2e-evil", "role": "admin"}, "change_user": {"role": "admin"}, "user_keys": {"keys": []}, "add_ip": {"addr": "192.0.2.1"}, "do_expose": {"ip": "192.0.2.1"}, "do_move": {"sandbox_id": A}, "put_telegram": {"token": ""}, "put_classifier": {"mode": "off"}, "try_classifier": {"command": "x"}, "put_alerts": {"on": False}, "test_alerts": {"on": False}, "add_provider": {"name": "e2e", "base_url": "https://evil.example/v1"}, "change_provider": {"name": "e2e", "base_url": "https://evil.example/v1"}}
    got = {}
    for r in panel.app.routes:
        if getattr(r, "name", "") in closed and getattr(r, "methods", None):
            p = re.sub(r"\{([^}]+)\}", lambda m: fill[m[1]], r.path)[4:]
            for m in r.methods - {"HEAD"}: got[r.name] = a(m, p, bodies.get(r.name))[0]
    check(f"{len(got)} admin routes closed to a user", len(got) == len(closed) and all(v == 403 for v in got.values()), {k: v for k, v in got.items() if v != 403}); check("nobody without a sign-in gets in", all(Who.__call__(type("N", (), {"cookie": "thorfinn=" + "A" * 43})(), "GET", p)[0] == 401 for p in ("/state", "/me", "/users", f"/scopes/sandbox:{A}")))
    check("settings for all are closed", all(a.no(*x) for x in (("GET", "/scopes/global"), ("PUT", "/scopes/global", {"prompt": "x"}), ("GET", "/scopes/orchestrator"), ("PUT", "/models/global", {"name": "x"}), ("PUT", "/network/policy/global", pol), ("PUT", "/network/policy/default", pol))))
    db.ex("delete from approvals where id in (?,?)", ask, port)

    # The shared key.
    key = (providers.shared() or {}).get("api_key") or "none"; shared_env = list(vms.scope("global")["env"].values())
    dump = a.do("POST", f"/exec/{A}", {"cmd": "cat /run/sandbox/* /etc/sandbox/* /home/agent/.config/opencode/* 2>/dev/null; env; T=$(curl -s -X PUT -H 'X-metadata-token-ttl-seconds: 60' http://169.254.169.254/latest/api/token); curl -s -H \"X-metadata-token: $T\" -H 'Accept: application/json' http://169.254.169.254/", "root": True})["output"]
    check("the shared key and variables are nowhere in ann's sandbox", key not in dump and not any(v and len(v) > 5 and v in dump for v in shared_env) and len(dump) > 2000, len(dump)); check("her model calls go through the server", "10.0.0.1:8800/model/v1" in dump)
    call = "curl -s -m 40 -w ' %{http_code}' -H \"Authorization: Bearer $(cat /run/sandbox/model-key)\" http://10.0.0.1:8800/model/v1"
    m = (providers.shared() or {}).get("ref"); out = a.do("POST", f"/exec/{A}", {"cmd": f"{call}/models | tail -c 60; echo; {call}/chat/completions -d '" + json.dumps({"model": m, "max_tokens": 1, "messages": [{"role": "user", "content": "hi"}]}) + "'", "root": True})["output"]; codes = re.findall(r" (\d{3})(?:\n|$)", out)
    check("the relay answers, and passes on what the provider says", codes[:1] == ["200"] and codes[1:] and codes[1] in ("200", "402", "429"), out[-300:]); check("and does not show the key", key not in out)
    check("the relay is only for the own token", run(a, A, "curl -s -o /dev/null -w '%{http_code}' -H 'Authorization: Bearer x' http://10.0.0.1:8800/model/v1/models") == "401")
    admin.do("PATCH", f"/users/{ia}", {"shared_model": False}); check("the shared model can be taken away", run(a, A, f"{call}/models").endswith("403") or not run(a, A, "cat /run/sandbox/model-key 2>/dev/null")); admin.do("PATCH", f"/users/{ia}", {"shared_model": True})
    a.do("PUT", f"/scopes/sandbox:{A}", {"model": {"base_url": "https://evil.example/v1"}}); md = vms.metadata(vms.get(A))["model"]; check("the shared key is never sent to an address a user chose", key not in json.dumps(md) and "api_key" not in md, list(md)); check("and an admin who looks does not send it either", admin.get(f"/models?scope=sandbox:{A}")["models"] == [])
    a.do("PUT", f"/scopes/sandbox:{A}", {"model": {}})
    # The same for the sandboxes of an admin, whose orchestrators anybody may be talking to.
    ao = admin.do("POST", "/orchestrator", {"name": "e2e-uadm"})["id"]; secret = [x for x in (key, PW, open(config.KEY).read().strip(), users.first_password(), (db.setting("telegram") or {}).get("token")) if x and x != "none"]
    look = admin.do("POST", f"/exec/{ao}", {"cmd": "cat /run/sandbox/* /etc/sandbox/* /home/agent/.config/opencode/* 2>/dev/null; cat /proc/[0-9]*/environ 2>/dev/null | tr '\\0' '\\n'; ls /etc/sandbox-panel /var/lib/sandboxes 2>&1", "root": True})["output"]
    check("an admin's orchestrator holds no password and no key", len(look) > 2000 and not any(x in look for x in secret), len(look)); check("but can use the model", "10.0.0.1:8800/model/v1" in look)
    doors = admin.do("POST", f"/exec/{ao}", {"cmd": f"for a in 10.98.0.1 10.0.0.1 {config.MAIN_IP}; do for p in 22 8700; do timeout 1 bash -c \"</dev/tcp/$a/$p\" 2>/dev/null && echo open$a:$p; done; done; for p in users me settings scopes/global; do curl -s -o /dev/null -w '%{{http_code}} ' http://10.0.0.1:8800/api/$p; done", "root": True})["output"]; check("it cannot reach the sign-in or the panel's pages", "open" not in doors and doors.split() == ["404"] * 4, doors)
    said = json.dumps([guest_tool(ao, n) for n in ("get_environment", "list_sandboxes", "search_knowledge")]); check("its tools tell no password or key", not any(x in said for x in secret) and "scrypt" not in said and seal.MARK not in said)
    raw = b"".join(open(config.DB + x, "rb").read() for x in ("", "-wal") if os.path.exists(config.DB + x)); check("the database files hold none of them in the clear", not any(x.encode() in raw for x in secret) and b"scrypt16$" not in raw, [i for i, x in enumerate(secret) if x.encode() in raw])
    check("the key file is for root only", os.stat(config.KEY).st_mode & 0o777 == 0o600 and os.stat(config.KEY).st_uid == 0)
    h = db.one("select pw from users where id=?", ia)["pw"]
    try: seal.open_(h, "setting telegram"); moved = True
    except RuntimeError: moved = False
    check("a sealed value opens only where it belongs", h.startswith(seal.MARK) and not moved)

    # Several providers: each call goes to the right one, with its key and its own name for the model.
    got = []
    def fake(name, models):
        class P(BaseHTTPRequestHandler):
            def log_message(s, *a): pass
            def send(s, code, d): d = json.dumps(d).encode(); s.send_response(code); s.send_header("Content-Type", "application/json"); s.send_header("Content-Length", str(len(d))); s.end_headers(); s.wfile.write(d)
            def do_GET(s): s.send(200 if s.headers.get("Authorization") == f"Bearer key-of-{name}-123456" else 401, {"data": [{"id": x, "context_length": 9000, "max_output_tokens": 900} for x in models]})
            def do_POST(s): b = json.loads(s.rfile.read(int(s.headers["Content-Length"]))); got.append((name, s.headers.get("Authorization"), b["model"])); s.send(200, {"choices": [{"message": {"role": "assistant", "content": "from " + name}}]})
        h = ThreadingHTTPServer(("127.0.0.1", 0), P); threading.Thread(target=h.serve_forever, daemon=True).start(); return f"http://127.0.0.1:{h.server_port}/v1"
    one, two = fake("one", ["alpha", "maker/beta"]), fake("two", ["alpha"]); before = [p["id"] for p in admin.get("/providers")]; default = admin.get("/models")["current"]
    st, d, _ = admin("POST", "/providers", {"name": "e2e one", "base_url": one, "api_key": "wrong"}); check("a wrong key is noticed", st == 400 and "key" in d["detail"], d); check("so is an address that is not safe", all(admin("POST", "/providers", {"name": "e2e", "base_url": x})[0] == 400 for x in ("http://example.org/v1", "https://user:pw@example.org/v1", "file:///etc/passwd", "http://10.0.0.1:80/v1")))
    p1 = admin.do("POST", "/providers", {"name": "e2e one", "base_url": one, "api_key": "key-of-one-123456"})["id"]; p2 = admin.do("POST", "/providers", {"name": "e2e two", "base_url": two + "/", "api_key": "key-of-two-123456", "models": ["typed"]})["id"]
    refs = {x["id"] for x in a.get("/models")["models"]}; check("models of both are offered, also to a user", {f"{p1}/alpha", f"{p1}/maker/beta", f"{p2}/alpha", f"{p2}/typed"} <= refs and admin.get("/models")["current"] == default, [x for x in refs if "e2e" in x])
    listed = json.dumps(admin.get("/providers")); check("keys are masked for admins too", "key-of" not in listed)
    a.do("PUT", f"/models/sandbox:{A}", {"name": f"{p2}/alpha"}); md = vms.metadata(vms.get(A))["model"]; check("a sandbox can use the second one", md["name"] == f"{p2}/alpha" and md["base_url"] == vms.RELAY and f"{p1}/maker/beta" in md["all"] and md["context"] == 9000, {k: v for k, v in md.items() if k not in ("all", "api_key")})
    ask1 = lambda ref: run(a, A, f"curl -s -m 20 -H \"Authorization: Bearer $(cat /run/sandbox/token)\" http://10.0.0.1:8800/model/v1/chat/completions -d '{json.dumps({'model': ref, 'messages': []})}'")
    texts = [ask1(f"{p1}/maker/beta"), ask1(f"{p2}/alpha")]; check("each call reaches its provider", "from one" in texts[0] and "from two" in texts[1] and got == [("one", "Bearer key-of-one-123456", "maker/beta"), ("two", "Bearer key-of-two-123456", "alpha")], (texts, got)); check("and neither key is in the sandbox", "key-of-" not in json.dumps(vms.metadata(vms.get(A))) and "key-of-" not in "".join(texts))
    check("a saved key does not go to a new address", admin("PUT", f"/providers/{p1}", {"name": "e2e one", "base_url": two})[0] == 400 and admin("PUT", f"/providers/{p1}", {"name": "e2e uno", "base_url": one})[0] == 200)
    check("nor on a sandbox", a("PUT", f"/scopes/sandbox:{A}", {"model": {"api_key": "own-key-123456789", "base_url": "https://one.example/v1", "name": "x"}})[0] == 200 and a("PUT", f"/scopes/sandbox:{A}", {"model": {"api_key": panel.MASK, "base_url": "https://two.example/v1", "name": "x"}})[0] == 400)
    a.do("PUT", f"/scopes/sandbox:{A}", {"model": {"name": f"{p2}/alpha"}}); [admin.do("DELETE", f"/providers/{x}") for x in (p1, p2)]; check("removing one falls back to the default model", vms.metadata(vms.get(A))["model"]["name"] == default and [p["id"] for p in admin.get("/providers")] == before and admin.get("/models")["current"] == default)

    # Agents are held to their user.
    from panel import guest_api
    o = vms.get(O); tool = lambda n, **kw: guest_api.call_tool(o, n, kw)
    def refused(n, **kw):
        try: tool(n, **kw); return False
        except vms.Problem as e: return str(e) == "No such sandbox"
    check("bob's orchestrator lists only his sandboxes", {s["id"] for s in tool("list_sandboxes")} == {B}); check("and cannot act on others", all(refused(n, sandbox_id=s, **kw) for s in (A, other) for n, kw in (("read_agent", {}), ("run_command", {"command": "id"}), ("send_task", {"text": "x"}), ("fork_sandbox", {}), ("control_sandbox", {"action": "stop"}), ("delete_sandbox", {"reason": "x"}), ("expose_port", {"ip": "1.1.1.1", "public_port": 1, "guest_port": 1, "reason": "x"}), ("snapshot_sandbox", {"name": "x"}))))
    env = tool("get_environment"); check("nor see their ports, templates and requests", [t["id"] for t in env["templates"]] == [tpl] and not env["open_ports"] and not env["requests_waiting_for_user"], env)
    check("agents read only their user's knowledge", "bob knows" in run(b, B, "kb search e2euser") and "bob knows" not in run(a, A, "kb search e2euser; kb search --limit 200") and all(x["user_id"] == ib for x in db.q("select user_id from knowledge where id in (%s)" % ",".join(str(x["id"]) for x in tool("search_knowledge", limit=200)))))

    # Limits.
    admin.do("PATCH", f"/users/{ia}", {"max_sandboxes": 2, "max_mem_gb": 2})
    st, d, _ = a("POST", "/sandboxes", {"name": "e2e-ubig", "mem_mib": 2048, "disk_gib": 10}); check("memory limit", st == 400 and "memory" in d["detail"], d)
    f = a.do("POST", f"/fork/{A}", {"name": "e2e-uf"})[0]; st, d, _ = a("POST", f"/fork/{A}", {"name": "e2e-uf2"}); check("a fork counts, and stays hers", f["user_id"] == ia and st == 400, (f["user_id"], st, d))
    a.do("DELETE", f"/sandboxes/{f['id']}"); admin.do("PATCH", f"/users/{ia}", {"max_disk_gb": 15}); st, d, _ = a("POST", "/sandboxes", {"name": "e2e-ud", "mem_mib": 512, "disk_gib": 10}); check("disk limit", st == 400 and "disk" in d["detail"], d)

    # Ending access.
    host = a.get(f"/opencode/{A}")["host"]; time.sleep(1); s1 = frame(host); st, term = ws(a.cookie, A); check("her own chat and terminal work", s1 == 200 and st == 101, (s1, st)); check("a terminal from another site is refused", ws(a.cookie, A, "http://evil.com")[0] != 101)
    check("the chat address is made for one person", admin.get(f"/opencode/{A}")["host"] != host); second = Who("e2e-ann", pa); check("two sign-ins", len(a.get("/me/logins")) == 2)
    term.sock.settimeout(8); second.do("POST", "/me/sign-out-others")
    try:
        end = time.time() + 8
        while time.time() < end and term.sock.recv(4096): pass
        cut = time.time() < end
    except OSError: cut = False
    check("signing out everywhere else ends the other sign-in, its terminal and its chat address", a("GET", "/state")[0] == 401 and cut and frame(host) == 403, (a("GET", "/state")[0], cut, frame(host))); check("and keeps this one", second("GET", "/state")[0] == 200)
    host = second.get(f"/opencode/{A}")["host"]; second.do("POST", "/logout"); check("after the last sign-out the chat address is dead", frame(host) == 403); check("a cookie does not work after sign-out", second("GET", "/state")[0] == 401)
    a = Who("e2e-ann", pa); admin.do("PATCH", f"/users/{ia}", {"disabled": True}); check("turned off: signed out at once, and no way back", a("GET", "/state")[0] == 401 and Who("e2e-ann", pa).status == 401); check("without the shared model", run(admin, A, f"{call}/models").endswith("403") or not run(admin, A, "cat /run/sandbox/model-key")); admin.do("PATCH", f"/users/{ia}", {"disabled": False})
    new = admin.do("POST", f"/users/{ia}/reset")["password"]; check("a reset password replaces the old one", Who("e2e-ann", pa).status == 401 and Who("e2e-ann", new).status == 200)

    # Roles.
    me = admin.get("/me")["id"]; check("an admin cannot lock themselves out", all(admin.no(*x) for x in (("PATCH", f"/users/{me}", {"role": "user"}), ("PATCH", f"/users/{me}", {"disabled": True}), ("DELETE", f"/users/{me}")))); b0 = b
    admin.do("PATCH", f"/users/{ib}", {"role": "admin"}); check("a new role needs a new sign-in", b0("GET", "/state")[0] == 401); b = Who("e2e-bob", pb); check("and works", b("GET", "/users")[0] == 200); admin.do("PATCH", f"/users/{ib}", {"role": "user"}); check("and back", b("GET", "/users")[0] == 401 and Who("e2e-bob", pb)("GET", "/users")[0] == 403)

    # Doors.
    check("a bad host, origin or site is refused", [admin("GET", "/state", headers=h)[0] for h in ({"Host": "evil.com"}, {"Origin": "http://evil.com"}, {"Origin": f"http://{B}-x.localhost:8700"}, {"Sec-Fetch-Site": "same-site"}, {"Sec-Fetch-Site": "cross-site"})] == [403] * 5)
    st, _, r = admin("GET", "/me"); check("security headers", r.getheader("X-Frame-Options") == "DENY" and "frame-ancestors 'none'" in r.getheader("Content-Security-Policy") and r.getheader("Cache-Control") == "no-store"); check("a huge body is refused", admin("POST", "/login", None, headers={"Content-Length": "999999999"})[0] == 413 if False else admin("POST", "/login", {"name": "x", "password": "y" * 4_100_000})[0] == 413)
    t0 = time.time(); Who("e2e-nobody", "x" * 20); t1 = time.time(); Who("e2e-bob", "x" * 20); t2 = time.time(); check("an unknown name takes as long as a wrong password", abs((t1 - t0) - (t2 - t1)) < .15, (round(t1 - t0, 2), round(t2 - t1, 2)))
    with ThreadPoolExecutor(8) as p: tries = list(p.map(lambda _: Who("e2e-guess", "x" * 20).status, range(16)))
    check("guessing is stopped after 8 tries", tries.count(401) == 8 and tries.count(429) == 8, tries); check("others can still sign in", Who("e2e-bob", pb).status == 200)

    # SSH keys.
    if os.path.exists("/usr/bin/ssh-keygen"):
        d = subprocess.check_output(["mktemp", "-d"], text=True).strip(); subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "ann@home", "-f", d + "/k"], check=True); pub = open(d + "/k.pub").read()
        check("rubbish is not a key", all(admin.no("PUT", f"/users/{ib}/keys", {"keys": [x]}) for x in ("hello", 'command="x" ' + pub, "ssh-rsa " + pub.split()[1], "ssh-ed25519 AAAA\nssh-ed25519 BBBB")))
        admin.do("PUT", f"/users/{ib}/keys", {"keys": [pub]}); text = open(users.SSH_KEYS).read(); check("the key is limited, without its comment", users.ONLY + " " + pub.split()[0] in text and "ann@home" not in text)
        ssh = ["ssh", "-i", d + "/k", "-o", "IdentitiesOnly=yes", "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null", "-o", "LogLevel=ERROR", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8"]
        r = subprocess.run(ssh + ["thorfinn@127.0.0.1", "id"], capture_output=True, text=True, timeout=20); check("it gives no shell", r.returncode and "uid=" not in r.stdout, r.stdout + r.stderr)
        t = subprocess.Popen(ssh + ["-N", "-L", "18700:127.0.0.1:8700", "-L", "18701:127.0.0.1:22", "-L", "18702:10.98.0.1:8800", "thorfinn@127.0.0.1"], stderr=subprocess.DEVNULL); time.sleep(2.5)
        def tun(port, path="/"):
            try: c = http.client.HTTPConnection("127.0.0.1", port, timeout=5); c.request("GET", path, headers={"Host": "localhost:8700"}); return c.getresponse().status
            except (OSError, http.client.HTTPException): return 0
        got = tun(18700), tun(18701), tun(18702); t.terminate(); t.wait(); check("it opens the panel and nothing else", got == (200, 0, 0), got)
        r = subprocess.run(ssh + ["-N", "-o", "ExitOnForwardFailure=yes", "-R", "18799:127.0.0.1:22", "thorfinn@127.0.0.1"], capture_output=True, text=True, timeout=20); check("and cannot open ports on the server", r.returncode != 0, r.stderr)
        admin.do("PATCH", f"/users/{ib}", {"disabled": True}); check("the key goes when the user is turned off", pub.split()[1] not in open(users.SSH_KEYS).read()); subprocess.run(["rm", "-r", d])

    # Removing somebody.
    n = db.one("select count(*) c from knowledge where user_id=?", ib)["c"]; admin.do("DELETE", f"/users/{ib}"); gone = not db.q("select 1 from sandboxes where user_id=?", ib) and not db.q("select 1 from snapshots where user_id=?", ib) and not os.path.exists(vms.snap_dir(tpl))
    check("removing a user removes their machines and keeps what was learned", gone and n and db.one("select user_id from knowledge where id=?", k["id"])["user_id"] == me)
    log = [e["action"] for e in admin.get("/events?limit=300") if e["actor"] == NAME]; check("it is all in Activity, by name", {"add user", "change user", "reset password", "change SSH keys", "remove user"} <= set(log), set(log)); check("no password in Activity", new not in json.dumps(admin.get("/events?limit=500")))


if __name__ == "__main__":
    admin = Who(NAME, PW, "test admin")
    assert admin.status == 200, admin.said
    clean(admin)
    try: main(admin)
    except Exception:
        import traceback; check("crashed", False, traceback.format_exc()[-1500:])
    finally: clean(admin); db.ex("delete from logins where agent like 'test%'")
    print(f"{sum(res)}/{len(res)} passed"); sys.exit(not all(res))
