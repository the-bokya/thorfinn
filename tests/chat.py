"""Chat on Telegram. Runs anywhere, in a few seconds, with a pretend agent and Telegram: python tests/chat.py"""
import os, sys, tempfile, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "backend"))
from panel import config
d = tempfile.mkdtemp(); config.DATA, config.DB, config.KEY = d, d + "/panel.db", d + "/key"
from panel import actions, alerts, chat, db, mail, seal, vms
seal.start(True); db.init()
res, out, prompts, log, busy, updates, offsets, fail = [], [], [], [], [False], [], [], [None]


def check(name, good, info=""):
    res.append(bool(good)); print("PASS" if good else "FAIL", name, "" if good else f"[{info}]", flush=True)


def call(method, tok, patience=20, **b):
    if fail[0] and method == fail[0][0] and fail[0][2](b): raise vms.Problem(fail[0][1])
    if method == "getMe": return {"username": "testbot"}
    if method == "getUpdates": offsets.append(b["offset"]); return [u for u in updates if u["update_id"] >= b["offset"]]
    if method == "sendMessage": out.append(b)
    return True


def prompt(sid, text, actor="user", new_session=False, delivery="queue", by=None): prompts.append((sid, text, delivery)); msg("user", text); return "s1"
def oc(s, method, path, body=None, timeout=5): n = int(path.split("limit=")[1].split("&")[0]); return {"data": log[::-1][:n]}
def msg(kind, text="", **more): log.append({"id": f"m{len(log)}", "type": kind, **({"content": [{"type": "text", "text": text}], "time": {"streamed": 1}} if kind == "assistant" else {"text": text}), **more})
alerts.call, actions.prompt_agent, actions._oc, actions.commands = call, prompt, oc, lambda sid: [{"name": "goal"}]
mail.active, mail.home, vms.push_metadata = lambda s: ["s1"] if busy[0] else [], lambda s: "s1", lambda sid=None, uid=None: []
quicks, real_quick, chat.quick = [], chat.quick, lambda *a: quicks.append(a)
ME, OTHER, n = {"id": 7, "first_name": "Ann"}, {"id": 8, "first_name": "Eve"}, [0]


def write(text, who=ME, kind="private", date=None, **more):
    n[0] += 1; out.clear(); prompts.clear()
    updates.append({"update_id": n[0], "message": {"date": date or int(time.time()), "chat": {"id": who["id"] if kind == "private" else -5, "type": kind, "title": None}, "from": who, **({"text": text} if text else {}), **more}})
    chat.read(1, TOK, 0); return [o["text"] for o in out]


def words(): out.clear(); chat.follow(1); return [o["text"] for o in out]
def sandbox(sid, n, status="running", user=1): db.insert("sandboxes", id=sid, n=n, name=sid, role="orchestrator", status=status, generation="g", token="t", oc_password="p", vcpus=1, mem_mib=1, disk_gib=1, policy="{}", created_at=n, user_id=user)


TOK = "123456789:" + "a" * 35
alerts.set_bot(1, TOK); sandbox("old", 1); sandbox("new", 2); sandbox("theirs", 3, user=2); msg("assistant", "before the chat"); msg("idle", outcome="succeeded")
check("a stranger gets no answer", write("hello", OTHER) == [] and not prompts); check("and a wrong code does not link", write("/start nonsense", OTHER) == ["This bot is private."] and not chat.view(1)["linked"])
code = chat.link(1).split("start=")[1]; r = write("/start " + code); check("the link works", r[0].startswith("Linked.") and chat.view(1)["linked"] == "Ann", r)
check("only once", write("/start " + code, OTHER) == ["This bot is private."] and chat.view(1)["linked"] == "Ann")
chat.link(1); chat._codes[1] = (chat._codes[1][0], time.time() - 1); write("/start " + chat._codes[1][0], OTHER); check("and not after it ended", chat.view(1)["linked"] == "Ann"); check("others are still ignored", write("do it", OTHER) == [] and not prompts)
check("groups are ignored, also from the linked account, but are listed for alerts", write("do it", kind="group") == [] and not prompts and "-5" in {c["id"] for c in alerts.chats(1)})
check("what was written before linking is ignored", write("old one", date=int(time.time()) - 60) == [] and not prompts)
r = write("Audit <b> & report"); check("a prompt goes to the newest orchestrator and is acknowledged at once", prompts == [("new", "[Telegram] Audit <b> & report", "steer")] and r == ["Got it. new is on it."], (prompts, r))
check("what was said before is not sent", words() == []); msg("assistant", time={"created": 1}); check("nothing while it is still writing", words() == [])
log.pop(); msg("assistant", "On it: **three** audits."); check("its first words are sent", (r := words()) == ["On it: <b>three</b> audits."], r)
msg("assistant", "thinking aloud"); check("but not what it says between steps", words() == []); msg("assistant", "All done."); msg("idle", outcome="succeeded"); check("its last words are", (r := words()) == ["All done."], r); check("and only once", words() == [])
msg("synthetic", "[panel event] x finished"); msg("assistant", "Web is clean."); msg("idle", outcome="succeeded"); check("a later turn, when an agent finished, is sent too", words() == ["Web is clean."])
busy[0] = True; check("while it works: says so", write("more")[0] == "Got it. new is busy and reads this before its next step."); check("and ends a waiting tool call", mail.knocked("new", time.time() - 5) and not mail.knocked("old", 0)); busy[0] = False
msg("assistant", "", error={"message": "no credit"}); msg("idle", outcome="failed"); check("an error is told", words() == ["It stopped with an error: no credit"])
msg("assistant", "kept"); msg("idle", outcome="succeeded"); fail[0] = ("sendMessage", "Telegram: down", lambda b: True)
try: chat.follow(1); bad = True
except vms.Problem: bad = False
fail[0] = None; check("if Telegram is down, it is sent later", not bad and words() == ["kept"])
msg("assistant", "a <b> ** x"); msg("idle", outcome="succeeded"); fail[0] = ("sendMessage", "Telegram: Bad Request: can't parse entities", lambda b: "parse_mode" in b); check("if Telegram refuses the layout, it goes as plain text", words() == ["a <b> ** x"]); fail[0] = None
check("/goal goes through as a command", write("/goal all green") == ["Got it. new is on it."] and prompts == [("new", "/goal all green", "steer")]); check("an unknown command does not", "no /rubbish" in write("/rubbish")[0] and not prompts)
write("/list"); check("/list offers only the user's own", [b[0]["callback_data"] for b in out[0]["reply_markup"]["inline_keyboard"]] == ["use:new", "use:old"])
def press(data, who=ME): n[0] += 1; out.clear(); updates.append({"update_id": n[0], "callback_query": {"id": "1", "from": who, "data": data}}); chat.read(1, TOK, 0)
press("use:old", OTHER); check("a stranger cannot choose", chat.target(1)["id"] == "new"); press("use:theirs"); check("nor can the user choose somebody else's", chat.target(1)["id"] == "new"); press("use:old"); write("hi"); check("the chosen one gets the next prompt", prompts[0][0] == "old")
check("a picture is answered", write("", photo=[]) == ["I can only read text."]); r = write("/status"); check("/status", r[0].startswith("old: idle"), r)
halted = []; alerts.halt = lambda uid: halted.append(uid) or {"stopped": 2, "failed": []}; check("/stop stops all", write("/stop") == ["Stopped. 2 agents were working. Alerts are off."] and halted == [1] and not prompts)
def boom(*a, **k): raise RuntimeError("x")
actions.prompt_agent = boom; r = write("again"); check("a failure is told, never acknowledged", len(r) == 1 and r[0].startswith("That did not work"), r); actions.prompt_agent = prompt
out.clear(); prompts.clear(); chat.read(1, TOK, 0); check("no message is read twice", offsets[-1] == n[0] + 1 and not out and not prompts)
long = "word " * 2000; check("long text is cut, and nothing is lost", "".join("".join(chat.pieces(long)).split()) == "".join(long.split()) and all(len(p) <= 3500 for p in chat.pieces(long)) and len(list(chat.pieces("x" * 9000))) == 3)
check("layout", chat.rich("## Top\n- a `b<c` **d**\n```sh\nx & y\n```") == "<b>Top</b>\n• a <code>b&lt;c</code> <b>d</b>\n<pre>x &amp; y</pre>", chat.rich("## Top\n- a `b<c` **d**\n```sh\nx & y\n```"))
# quick answers
side, real = [], actions._oc; quicks.clear()
write("idle"); check("no quick answer when it is idle", not quicks); busy[0] = True; write("how far?"); time.sleep(.1); check("one when it is busy", [q[3] for q in quicks] == ["how far?"]); write("/goal x"); time.sleep(.1); check("but not for commands", len(quicks) == 1); busy[0] = False
def oc2(s, method, path, body=None, timeout=5):
    if path == "/api/session": side.append("new"); return {"data": {"id": f"side{side.count('new')}"}}
    if "/session/side" not in path: return oc(s, method, path, body)
    if path.endswith("/prompt"): side.append(body["text"]); return {"data": {"id": "q"}}
    if path.endswith("/interrupt"): side.append("interrupt"); return {}
    return {"data": [{"id": "z", "type": "idle"}, {"id": "y", "type": "assistant", "content": [{"type": "text", "text": "Half way."}]}, {"id": "q", "type": "user"}]}
actions._oc, chat.quick = oc2, real_quick; o = chat.target(1); msg("assistant", "Testing web", time={"created": 1})
out.clear(); chat.quick(1, o, "s1", "how far?"); check("the quick answer is sent, and knows the question and the state", [x["text"] for x in out] == ["Half way."] and all(w in side[1] for w in ("how far?", "Testing web", "still going on", "old: idle")), (out, side))
out.clear(); chat._answered[1] = time.time() + 5; chat.quick(1, o, "s1", "x"); check("not if the orchestrator was faster", not out and side[-1] == "interrupt" and side.count("new") == 1); chat._answered.clear()
db.set_setting("chat_side:1", {**db.setting("chat_side:1"), "n": 20}); chat.quick(1, o, "s1", "x"); check("its session is renewed, and the old one stays hidden", db.setting("chat_side:1")["all"] == ["side1", "side2"] and {"side1", "side2"} <= mail._aside(o)); actions._oc = real
log.pop(); write("early"); log.append({"id": "e1", "type": "assistant", "time": {"created": 1}, "content": [{"type": "text", "text": "On it"}]}); check("half a sentence is not sent", words() == [])
log[-1]["content"] = [{"type": "text", "text": "On it now."}, {"type": "tool"}]; check("first words go out while the step goes on", words() == ["On it now."] and words() == []); log[-1]["time"]["completed"] = 2; msg("idle", outcome="succeeded"); check("and not again when it ends", words() == [])
chat.unlink(1); check("after unlinking nobody is heard", write("hello") == [] and not prompts and words() == [])
write("/start " + chat.link(1).split("start=")[1]); alerts.set_bot(1, "987654321:" + "b" * 35); check("another bot starts without a link", not chat.view(1)["linked"])
print(f"{sum(res)}/{len(res)} passed", flush=True); os._exit(not all(res))
