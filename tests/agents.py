"""Agents, classifier and orchestrator against the stand-in model: sudo python3 tests/agents.py"""
import base64, json, os, subprocess, sys, time, traceback
sys.path.insert(0, os.path.dirname(__file__)); sys.argv = ["x"]
import e2e
from e2e import call, check, get, new, run
_, _, r = call("POST", "/api/login", {"name": e2e.NAME, "password": e2e.PW}, ok=False); e2e.cookie = r.getheader("Set-Cookie").split(";")[0]
MOCK = base64.b64encode(open(os.path.join(os.path.dirname(__file__), "mock_model.py"), "rb").read()).decode()
MODEL = {"provider": "Test", "base_url": "http://127.0.0.1:9999/v1", "name": "mock", "api_key": "test-key-one-123"}


def prep(sid):
    run(sid, f"echo {MOCK} | base64 -d > /tmp/mock.py; (setsid python3 /tmp/mock.py >/tmp/mock.log 2>&1 </dev/null &)")
    call("PUT", f"/api/scopes/sandbox:{sid}", {"model": MODEL}); time.sleep(4)
    for _ in range(40):
        if run(sid, "curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4096/api/info")[1] in ("200", "401"): break
        time.sleep(.5)


def ready(sid):
    for _ in range(60):
        st, d, _ = call("GET", f"/api/agent/{sid}", ok=False)
        if st == 200 and run(sid, "systemctl is-active opencode")[1] == "active": return d
        time.sleep(.5)
    raise AssertionError(f"agent not ready: {d}")


def say(sid, text, wait=40, until=None):
    n = len(ready(sid)["messages"]); call("POST", f"/api/agent/{sid}", {"text": text}); end = time.time() + wait
    while time.time() < end:
        ms = ready(sid)["messages"][n:]; s = json.dumps(ms)
        if (until and until in s) or (not until and any(m.get("finish") == "stop" or m.get("error") for m in ms)): return s
        time.sleep(.5)
    return "TIMEOUT " + json.dumps(call("GET", f"/api/agent/{sid}")["messages"][n:])[-1500:]


def pending(sid=None): return [a for a in call("GET", "/api/state")["approvals"] if a["status"] == "pending" and (not sid or a["args"].get("sandbox_id") == sid)]


old = {k: v for k, v in call("GET", "/api/settings")["classifier"].items()}
if old["mode"] != "off": sys.exit("The classifier is in use, so this test would disturb it. Turn it off first")
orch = None
try:
    a = new("agent", prompt="MARK-ONE"); prep(a)
    r = say(a, "SHELL echo hello-$((40+2)); kb fact answer 42"); check("agent runs a command", "hello-42" in r, r[-500:] if "hello-42" not in r else "")
    check("agent's fact reached the panel", any(k["key"] == "answer" for k in call("GET", f"/api/knowledge?sandbox_id={a}")))
    r = say(a, "PROMPT"); check("agent sees the system prompt", "MARK-ONE" in r, "" if "MARK-ONE" in r else r[-600:])
    call("PUT", f"/api/scopes/sandbox:{a}", {"prompt": "MARK-TWO", "model": {**MODEL, "api_key": "test-key-two-456"}}); time.sleep(5); ready(a)
    r = say(a, "PROMPT"); check("changed prompt reaches the agent", "MARK-TWO" in r, "" if "MARK-TWO" in r else r[-600:])
    r = say(a, "KEY"); check("changed key reaches the agent", "test-key-two-456" in r, "" if "two-456" in r else r[-400:])
    f = call("POST", f"/api/fork/{a}", {"name": "e2e-agentfork"})[0]["id"]; e2e.made.append(f); time.sleep(4); ready(f)
    check("fork keeps the conversation", "hello-42" in json.dumps(call("GET", f"/api/agent/{f}")["messages"])); r = say(f, "SHELL hostname"); check("fork's agent works", "e2e-agentfork" in r, "" if "agentfork" in r else r[-600:])

    call("PUT", "/api/classifier", {**old, "mode": "user", "actions": ["shell"], "only": [a]}); time.sleep(5); ready(a)
    call("POST", f"/api/agent/{a}", {"text": "SHELL touch /tmp/gated"}); time.sleep(5); p = pending(a)
    check("risky action waits for the user", len(p) == 1 and run(a, "ls /tmp/gated")[0] != 0, str(p)[:300])
    if p: call("POST", f"/api/approvals/{p[0]['id']}", {"approve": True}); time.sleep(4); check("approved action runs", run(a, "ls /tmp/gated")[0] == 0)
    call("POST", f"/api/agent/{a}", {"text": "SHELL touch /tmp/gated2"}); time.sleep(5); p = pending(a)
    if p: call("POST", f"/api/approvals/{p[0]['id']}", {"approve": False}); time.sleep(4)
    check("rejected action does not run", bool(p) and run(a, "ls /tmp/gated2")[0] != 0)
    srv = subprocess.Popen([sys.executable, "-c", """
import json
from http.server import *
class H(BaseHTTPRequestHandler):
    def log_message(s,*a): pass
    def do_POST(s):
        b=json.loads(s.rfile.read(int(s.headers['Content-Length']))); d='deny' if 'evil' in json.dumps(b['resources']) else 'allow'
        o=json.dumps({'decision':d,'reason':'test'}).encode(); s.send_response(200); s.send_header('Content-Length',str(len(o))); s.end_headers(); s.wfile.write(o)
HTTPServer(('127.0.0.1',9998),H).serve_forever()"""])
    try:
        call("PUT", "/api/classifier", {**old, "mode": "http", "url": "http://127.0.0.1:9998/", "actions": ["shell"], "only": [a]}); time.sleep(1)
        r = say(a, "SHELL echo fine-$((1+1))"); check("own classifier allows", "fine-2" in r, "" if "fine-2" in r else r[-400:])
        call("POST", f"/api/agent/{a}", {"text": "SHELL touch /tmp/evil"}); time.sleep(5); check("own classifier denies", run(a, "ls /tmp/evil")[0] != 0 and not pending(a))
    finally: srv.kill()
    call("POST", f"/api/agent/{a}", {"text": "SHELL touch /tmp/down"}); time.sleep(5); p = pending(a); check("classifier down: asks the user", len(p) == 1 and run(a, "ls /tmp/down")[0] != 0)
    for x in p: call("POST", f"/api/approvals/{x['id']}", {"approve": False})
    call("PUT", "/api/classifier", {**old, "mode": "off"})

    if True:
        orch = call("POST", "/api/orchestrator", {"name": "e2e-orch"})["id"]; prep(orch)
        r = say(orch, "TOOLS"); t = next((x for x in r.split('"') if x.startswith("TOOLS=")), "")[6:].split(",")
        check("orchestrator has only panel tools", len(t) >= 13 and all(x.startswith("panel_") for x in t), f"{len(t)} tools" if all(x.startswith("panel_") for x in t) else str(t)[:400] + r[-300:])
        r = say(orch, "TOOL panel_list_sandboxes {}"); check("orchestrator lists sandboxes", "e2e-agent" in r, "" if "e2e-agent" in r else r[-500:])
        r = say(orch, 'TOOL panel_create_sandbox {"name":"e2e-byorch","mem_mib":1024}'); s = next((s for s in call("GET", "/api/state")["sandboxes"] if s["name"] == "e2e-byorch"), None); check("orchestrator creates a sandbox", s and s["created_by"] == "orchestrator", "" if s else r[-500:])
        r = say(orch, f'TOOL panel_delete_sandbox {{"sandbox_id":"{a}","reason":"done"}}'); p = pending(a); check("delete waits for approval", len(p) == 1 and get(a), "" if p else r[-400:])
        r = say(orch, f'TOOL panel_send_task {{"sandbox_id":"{f}","text":"SHELL echo from-orch"}}'); time.sleep(10); m = json.dumps(call("GET", f"/api/agent/{f}")["messages"]); o = json.dumps(call("GET", f"/api/agent/{orch}")["messages"])
        check("orchestrator gives an agent work", "from-orch" in m); check("orchestrator is told when it finishes", "[panel event]" in o and f in o)
        if p: call("POST", f"/api/approvals/{p[0]['id']}", {"approve": True}); check("approved delete happens", not any(s["id"] == a for s in call("GET", "/api/state")["sandboxes"]))
        c, o = run(orch, "curl -s -m5 -o /dev/null -w '%{http_code}' https://example.com"); check("orchestrator has no open internet", o[-3:] == "000", o)
except Exception: check("crashed", False, traceback.format_exc()[-1200:])
finally:
    call("PUT", "/api/classifier", old)
    for s in call("GET", "/api/state")["sandboxes"]:
        if s["id"] in e2e.made or s["id"] == orch or s["name"] == "e2e-byorch": call("DELETE", f"/api/sandboxes/{s['id']}", ok=False)
    for i in call("GET", "/api/knowledge?limit=500"):
        if i["sandbox_id"] in e2e.made: call("DELETE", f"/api/knowledge/{i['id']}")
    for p in pending():
        if p["args"].get("sandbox_id") in e2e.made: call("POST", f"/api/approvals/{p['id']}", {"approve": False}, ok=False)
print(f"{sum(e2e.results)}/{len(e2e.results)} passed")
