"""Events between orchestrators and sandboxes, with real models: sudo venv/bin/python tests/events.py. Uses temporary sandboxes."""
import json, os, sys, threading, time
only = sys.argv[1:]; sys.argv = ["x"]; sys.path[:0] = [os.path.dirname(os.path.abspath(__file__)), "/opt/sandbox-panel/backend"]
import e2e
from concurrent.futures import ThreadPoolExecutor
from panel import db, fc, vms
check, run, call = e2e.check, e2e.run, e2e.call
_, _, r = call("POST", "/api/login", {"name": e2e.NAME, "password": e2e.PW}, ok=False); e2e.cookie = r.getheader("Set-Cookie").split(";")[0]
def oc(i, m, u, b=None): s = vms.get(i); return fc.opencode(i, s["oc_password"], m, u, b, timeout=20)
def until(f, t=60):
    end = time.time() + t
    while time.time() < end:
        try:
            if v := f(): return v
        except Exception: pass
        time.sleep(.7)
def ready(i): return until(lambda: oc(i, "GET", "/api/command?location%5Bdirectory%5D=/home/agent/work")["data"], 40)
def orch(n): i = call("POST", "/api/orchestrator", {"name": "e2e-" + n})["id"]; e2e.made.append(i); ready(i); return i
def box(n): i = e2e.new(n); ready(i); return i
def chat(i, text):      # as when somebody types in the chat itself: the panel is not told
    s = oc(i, "POST", "/api/session", {"title": "chat", "location": {"directory": "/home/agent/work"}})["data"]["id"]; oc(i, "POST", f"/api/session/{s}/prompt", {"text": text}); return s
def says(i, s): return "\n".join(json.dumps(m) for m in reversed(oc(i, "GET", f"/api/session/{s}/message?limit=60&order=desc")["data"]))
def tool(i, name, t=30, **a):      # a tool call, from inside the VM as its agent would make it
    b = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": a}}).replace("'", "")
    return json.loads(run(i, f"curl -s -m {t} -H \"Authorization: Bearer $(cat /run/sandbox/token)\" -d '{b}' http://10.0.0.1:8800/mcp")[1] or "{}").get("result", {}).get("content", [{}])[0].get("text", "")
def fact(k): return next((x["value"] for x in call("GET", f"/api/knowledge?q={k}") if x["key"] == k), None)

def t_chat():
    with ThreadPoolExecutor(2) as p: o, w = p.map(lambda f: f(), (lambda: orch("evo"), lambda: box("evw")))
    s = chat(o, f"Send this task to sandbox {w}: 'Run sleep 4, then answer with one line: the fruit is pear'. Then end your turn at once. When a panel event says it finished, record a fact with key e2eev/fruit and the fruit as value.")
    check("a chat the panel did not start gets its event", until(lambda: fact("e2eev/fruit"), 80) and "[panel event]" in says(o, s) and "pear" in says(o, s), fact("e2eev/fruit") or "")
    check("the chat is found for the page", call("GET", f"/api/opencode/{o}")["latest"] == s)

def t_goal():
    with ThreadPoolExecutor(2) as p: o, w = p.map(lambda f: f(), (lambda: orch("goo"), lambda: box("gow")))
    names = tool(o, "list_commands", sandbox_id=w); check("commands are listed", '"goal"' in names and '"init"' in names)
    tool(o, "send_task", sandbox_id=w, text="/goal The file /home/agent/work/n.txt contains exactly the numbers 1 to 3, one per line, and you add only one number per turn, then end your turn."); t = time.time()
    got = until(lambda: next((x["text"] for x in db.q("select text from inbox where to_id=?", o)), None), 85) or ""
    check("/goal runs to the end over several turns", "finished its task" in got and run(w, "cat ~/work/n.txt")[1].split() == ["1", "2", "3"] and says(w, vms.get(w)["session_id"]).count("Continue working toward the active goal") >= 2, f"{time.time()-t:.0f}s")
    until(lambda: not db.one("select 1 from inbox where to_id=? and sent_at is null", o), 15); left = tool(o, "wait_for_events"); check("nothing left to wait for", "nothing to wait for" in left, "" if "nothing to wait for" in left else left[:200]); check("a path is not a command", tool(o, "send_task", sandbox_id=w, text="/home/agent/work/n.txt: say how many lines it has").startswith("Sent")); tool(o, "interrupt_agent", sandbox_id=w)

def t_wait():
    with ThreadPoolExecutor(2) as p: o, w = p.map(lambda f: f(), (lambda: orch("wao"), lambda: box("waw")))
    s = chat(o, f"Send this task to sandbox {w}: 'Run the command sleep 70, then answer with one line: WAITWORD'. Then call panel_wait_for_events with minutes 3, once. When it returns, repeat exactly what it returned and end your turn.")
    def call_(): return next((c for m in oc(o, "GET", f"/api/session/{s}/message?limit=30&order=desc")["data"] for c in m.get("content") or [] if isinstance(c, dict) and c.get("name") == "panel_wait_for_events" and (c.get("state") or {}).get("status") in ("completed", "error")), None)
    c = until(call_, 105) or {}; check("an orchestrator can wait for more than a minute", "WAITWORD" in json.dumps(c.get("state", {})) and c["state"]["status"] == "completed", json.dumps(c)[:500])

def t_life():
    with ThreadPoolExecutor(3) as p: o, w, x = p.map(lambda f: f(), (lambda: orch("lio"), lambda: box("liw"), lambda: box("lix")))
    s = chat(o, "Answer every message with only the word ok, and call no tools."); until(lambda: s not in oc(o, "GET", "/api/session/active")["data"], 25)
    for i in (w, x): tool(o, "send_task", sandbox_id=i, text="Run this command and wait for it: sleep 300")
    until(lambda: call("GET", f"/api/agent/{w}")["task_state"] == "working", 10)
    check("an agent can ask", tool(w, "report", kind="question", text="Which branch? QWORD") == "sent" and until(lambda: "QWORD" in says(o, s), 15))
    db.ex("update sandboxes set expires_at=? where id=?", time.time() - 5, w); time.sleep(5); check("no hibernation during a task", e2e.get(w)["status"] == "running" and e2e.get(w)["expires_at"] > time.time())
    call("POST", f"/api/sandboxes/{w}/hibernate"); check("told of hibernation", until(lambda: "was hibernated while" in says(o, s), 15))
    call("POST", f"/api/sandboxes/{x}/stop"); check("told of a stop", until(lambda: "was stopped while" in says(o, s), 15))
    check("a message wakes a stopped sandbox", tool(o, "send_task", 60, sandbox_id=x, text="Say hi").startswith("Sent") and e2e.get(x)["status"] == "running")
    call("POST", f"/api/sandboxes/{w}/start"); call("POST", f"/api/sandboxes/{o}/pause"); call("DELETE", f"/api/sandboxes/{w}"); time.sleep(4); call("POST", f"/api/sandboxes/{o}/resume")
    check("an event for a paused orchestrator arrives later", until(lambda: "was deleted while" in says(o, s), 20))

def t_hang():
    with ThreadPoolExecutor(2) as p: o, w = p.map(lambda f: f(), (lambda: orch("hao"), lambda: box("haw")))
    s = chat(o, "Answer every message with only the word ok, and call no tools."); until(lambda: s not in oc(o, "GET", "/api/session/active")["data"], 25)
    tool(o, "send_task", sandbox_id=w, text="Run this command and wait for it: sleep 300"); time.sleep(3)
    tool(o, "wait_for_events", 2, minutes=5); tool(w, "report", kind="blocked", text="HANGWORD"); check("a waiter that hung up loses nothing", until(lambda: "HANGWORD" in says(o, s), 20))
    until(lambda: oc(w, "GET", "/api/session/active")["data"], 10); run(w, "systemctl restart opencode", True); check("told when the agent's program restarts", until(lambda: ("stopped without finishing" in says(o, s)) or "was interrupted" in says(o, s) or "failed with" in says(o, s), 110))

def t_alert():      # chat 7 does not exist, so nobody gets anything
    from panel import alerts
    o = orch("alo"); call("PUT", f"/api/alerts/{o}", {"on": False, "chat": "7", "every": 5, "about": "", "quiet": False})
    def gone(*_): raise SystemExit
    keep, alerts._finish = alerts._finish, gone
    try: alerts.write(o)
    except SystemExit: pass
    alerts._finish = keep; check("an alert survives a restart of the panel", until(lambda: "chat not found" in (call("GET", f"/api/alerts/{o}")["error"] or ""), 80), call("GET", f"/api/alerts/{o}")["error"])

if __name__ == "__main__":
    def go(f):
        try: f()
        except Exception as e: check(f.__name__ + " crashed", False, repr(e)[:400])
    try:
        with ThreadPoolExecutor(4) as p: list(p.map(go, [f for f in (t_chat, t_goal, t_wait, t_life, t_hang, t_alert) if not only or f.__name__[2:] in only]))
    finally:
        for i in call("GET", "/api/knowledge?q=e2eev&limit=50"): call("DELETE", f"/api/knowledge/{i['id']}") if i["sandbox_id"] in e2e.made else None
        with ThreadPoolExecutor(4) as p: list(p.map(lambda i: call("DELETE", f"/api/sandboxes/{i}", ok=False), e2e.made))
        time.sleep(4); left = db.one("select (select count(*) from tasks) t, (select count(*) from inbox where sent_at is null) i"); print("left", left)
    print(f"{sum(e2e.results)}/{len(e2e.results)} passed")
