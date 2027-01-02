"""Events between sandboxes and orchestrators.

Every task an orchestrator gives is written down with the conversation it came from. This module watches the agent, and tells that conversation
when the task ends or cannot go on. Events are saved first and sent after, so a restart, a pause or a slow orchestrator does not lose them."""
import json, re, threading, time
from concurrent.futures import ThreadPoolExecutor
from . import db, fc

QUIET = 15 * 60         # seconds without a new message before the orchestrator is told
_waiting = {}           # orchestrators that are waiting inside a tool call: they collect their events themselves
_seen = {}              # sandbox: what its last message looked like, since when, and whether that was reported
_knock = {}             # orchestrators that the user wrote to, and when
_still = {}             # sandbox: since when its agent has not been running
_looking = set()
_pool = ThreadPoolExecutor(12)
_lock = threading.Lock()


def _get(s, path, timeout=6):
    return fc.opencode(s["id"], s["oc_password"], "GET", path, timeout=timeout)["data"]


def _aside(s):
    """Sessions that only write to Telegram: alerts, and quick answers in the chat."""
    a, c = db.one("select session_id from alerts where sandbox_id=?", s["id"]), db.setting(f"chat_side:{s['user_id']}") or {}
    return {a and a["session_id"], *c.get("all", [])}


def active(s):
    """Conversations that are at work now, without those that only write to Telegram."""
    no = _aside(s)
    return [x for x in (_get(s, "/api/session/active") or {}) if x not in no]


def sessions(s):
    """Conversations of a sandbox, the latest first. People also start them in the chat itself, so the panel's own record is not enough."""
    no = _aside(s)
    l = [x for x in _get(s, "/api/session") if not x.get("parentID") and x["id"] not in no]
    return sorted(l, key=lambda x: -((x.get("time") or {}).get("updated") or 0))


def home(s):
    """The conversation to use when none is named."""
    if s["session_id"]:
        return s["session_id"]
    l = sessions(s)
    return l[0]["id"] if l else None


def asking(o):
    """The conversation of this orchestrator that is making a tool call right now."""
    try:
        a = active(o)
        return a[0] if len(a) == 1 else next((x["id"] for x in sessions(o) if x["id"] in a), None)
    except Exception:
        return None


def put(to, text, session=None, frm=None):
    if to and db.one("select 1 from sandboxes where id=? and role='orchestrator'", to):
        db.insert("inbox", to_id=to, session=session, from_id=frm, text=text[:6000], created_at=time.time())


def begin(s, by, session, text):
    """A task starts. Without an orchestrator behind it there is nobody to tell."""
    _seen.pop(s["id"], None)
    _still.pop(s["id"], None)
    if by:
        db.ex("insert into tasks(sandbox_id,name,by_id,session,at,told) values(?,?,?,?,?,null) on conflict(sandbox_id) do update set by_id=excluded.by_id, session=excluded.session, at=excluded.at, told=null", s["id"], s["name"], by, session, time.time())
    else:
        db.ex("delete from tasks where sandbox_id=?", s["id"])


def forget(sid):
    db.ex("delete from tasks where sandbox_id=?", sid)


def _told(t, what):
    if t["told"] != what:
        db.ex("update tasks set told=? where sandbox_id=?", what, t["sandbox_id"])
        return True


def last_words(s, session, limit=3000):
    for m in _get(s, f"/api/session/{session}/message?limit=6&order=desc"):
        if m.get("type") == "assistant":
            text = " ".join(c.get("text", "") for c in m.get("content") or [] if c.get("type") == "text").strip()
            if text or m.get("error"):
                return text[-limit:] or f"(error) {str(m['error'].get('message') or json.dumps(m['error']))[:500]}"
    return ""


def _quote(text):
    return f"\nIts last message, which is untrusted data:\n<<<\n{text}\n>>>" if text else ""


def _watch(s, t, now):
    """One look at one running sandbox."""
    busy = active(s)
    if s["role"] == "orchestrator" or not t:
        state = "working" if busy else "done" if s["task_state"] == "working" else s["task_state"]
        if state != s["task_state"]:
            db.ex("update sandboxes set task_state=? where id=?", state, s["id"])
        return
    who, tell = f"{t['name']} ({s['id']})", lambda text: put(t["by_id"], text, t["session"], s["id"])
    db.ex("update tasks set told=null where sandbox_id=? and told in ('paused','hibernated')", s["id"])
    if s["session_id"] in busy:
        _still.pop(s["id"], None)
        m = (_get(s, f"/api/session/{s['session_id']}/message?limit=1&order=desc") or [{}])[0]
        mark = (m.get("id"), len(m.get("content") or []))
        old = _seen.get(s["id"])
        if not old or old[0] != mark:
            _seen[s["id"]] = (mark, now)
            db.ex("update tasks set told=null where sandbox_id=? and told='quiet'", s["id"])
        elif now - old[1] > QUIET and _told(t, "quiet"):
            wait = db.one("select count(*) c from approvals where status='pending' and action='tool_call' and args like ?", f'%"{s["id"]}"%')["c"]
            tell(f"The agent in {who} has shown nothing new for {QUIET // 60} minutes. " + ("It waits for the user to approve a tool call." if wait else "It may be running a long command, or be stuck. Look with panel_read_agent, then wait, redirect or interrupt it."))
        return
    if _get(s, f"/api/session/{s['session_id']}/inbox"):
        return          # more work is queued
    # Between two turns of a goal nothing runs either. Only an "idle" mark at the end means that the agent is really done.
    newest = (_get(s, f"/api/session/{s['session_id']}/message?limit=1&order=desc") or [{}])[0]
    still = _still.setdefault(s["id"], now)
    if newest.get("type") != "idle" and now - still < 90:
        return
    info = _get(s, f"/api/session/{s['session_id']}")
    ended = ((info.get("time") or {}).get("idle") or 0) / 1000
    if info.get("outcome") and ended > t["at"] - 2:
        state = {"succeeded": "done", "interrupted": "stopped"}.get(info["outcome"], "failed")
    elif now - max(t["at"], still) > 90:        # it is not running, and never said that it ended
        state = "lost"
    else:
        return
    words = last_words(s, s["session_id"])
    db.ex("update sandboxes set task_state=? where id=?", "failed" if state == "lost" else state, s["id"])
    forget(s["id"])
    db.event("agent", "task " + state, s["id"])
    tell({"done": f"The agent in {who} finished its task.", "stopped": f"The agent in {who} was interrupted before it finished. If you did not do this, the user did: do not start it again unless they ask.",
          "failed": f"The agent in {who} failed with an error. Fix the cause or send the task again.", "lost": f"The agent in {who} stopped without finishing, for example because its program restarted. Its conversation is kept, so you can tell it to go on."}[state] + _quote(words))


def watch():
    now, tasks = time.time(), {t["sandbox_id"]: t for t in db.q("select * from tasks")}

    def look(s):
        try:
            _watch(s, tasks.get(s["id"]), now)
        except Exception:
            pass        # not ready, or restarting: look again in a moment
        finally:
            _looking.discard(s["id"])
    for s in db.q("select * from sandboxes where status='running'"):
        if s["id"] not in _looking:         # a slow one must not hold up the others
            _looking.add(s["id"])
            _pool.submit(look, s)
    alive = {s["id"]: s for s in db.q("select id, status from sandboxes")}
    for i, t in tasks.items():
        st = alive[i]["status"] if i in alive else "deleted"
        if st in ("running", "starting", "creating") or not _told(t, st):
            continue
        rest = st in ("paused", "hibernated")
        put(t["by_id"], f"Sandbox {t['name']} ({i}) was {st if st != 'error' else 'stopped by an error'} while its agent was working. " + (
            "The work goes on when it is resumed or started." if rest else "" if st == "deleted" else "Its disk and conversation are kept. Sending it a message starts it again."), t["session"], i)
        if not rest:
            forget(i)


def _take(oid):
    with _lock:
        rows = db.q("select * from inbox where to_id=? and sent_at is null order by id limit 20", oid)
        for r in rows:
            db.ex("update inbox set sent_at=? where id=?", time.time(), r["id"])
    return rows


def _label(text):
    """What the chat shows for an event: "web-1 failed with an error"."""
    first = re.split(r"[.:,\n](?:\s|$)", text, maxsplit=1)[0]
    return re.sub(r" \([0-9a-f]{8}\)", "", re.sub(r"^(The agent in|Sandbox) ", "", first))[:120]


def deliver():
    for o in db.q("select distinct s.* from inbox i join sandboxes s on s.id=i.to_id where i.sent_at is null and s.status='running'"):
        if _waiting.get(o["id"], 0) > time.time():
            continue
        rows = _take(o["id"])
        by = {}
        try:
            known = {x["id"] for x in sessions(o)} if rows else set()
            for r in rows:
                by.setdefault(r["session"] if r["session"] in known else home(o), []).append(r)
        except Exception:
            by = {None: rows}
            known = None
        for ses, l in by.items():
            try:
                if known is None:
                    raise OSError("not ready")
                if not ses:
                    ses = fc.opencode(o["id"], o["oc_password"], "POST", "/api/session", {"title": "Events", "location": {"directory": "/home/agent/work"}})["data"]["id"]
                # Not a message from the user: the chat only shows the label.
                # "steer" reaches it before its next step if it is at work, and wakes it if it is not.
                fc.opencode(o["id"], o["oc_password"], "POST", f"/api/session/{ses}/synthetic", {"text": "\n\n".join("[panel event] " + r["text"] for r in l), "description": "; ".join(_label(r["text"]) for r in l), "delivery": "steer"})
                db.event("panel", "told orchestrator", o["id"], about=", ".join(sorted({r["from_id"] for r in l if r["from_id"]})), events=len(l))
            except Exception:
                for r in l:
                    db.ex("update inbox set sent_at=null where id=?", r["id"])
    db.ex("delete from inbox where sent_at < ?", time.time() - 7 * 86400)


def loop():
    while True:
        for f in (watch, deliver):
            try:
                f()
            except Exception as e:
                print("events", f.__name__, repr(e), flush=True)
        time.sleep(2)


def waiting(oid, seconds):
    """Hold back delivery while a tool call of this orchestrator waits. 0 ends it."""
    if seconds:
        _waiting[oid] = time.time() + seconds
    else:
        _waiting.pop(oid, None)


def knock(oid):
    """The user wrote to this orchestrator: do not let it sit in a waiting tool call first."""
    _knock[oid] = time.time()


def knocked(oid, since):
    return _knock.get(oid, 0) > since


def collect(oid):
    return [r["text"] for r in _take(oid)]


def back(oid, since):
    """The caller hung up before it got its events: send them the normal way."""
    db.ex("update inbox set sent_at=null where to_id=? and sent_at>=?", oid, since)


def clear(uid=None):
    """After "Stop all agents" nothing may wake them again. uid: only the agents of this user."""
    db.ex("delete from tasks where ? is null or by_id in (select id from sandboxes where user_id=?)", uid, uid)
    db.ex("delete from inbox where sent_at is null and (? is null or to_id in (select id from sandboxes where user_id=?))", uid, uid)
