"""When alerts go out. Runs anywhere, in about half a minute, with a pretend agent and Telegram: python tests/alerts.py"""
import os, sys, tempfile, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "backend"))
from panel import config
d = tempfile.mkdtemp(); config.DATA, config.DB, config.KEY = d, d + "/panel.db", d + "/key"
from panel import alerts, db, seal
seal.start(True); db.init()
res, sent, slow, now = [], [], [2.0], time.time()


def check(name, good, info=""):
    res.append(bool(good)); print("PASS" if good else "FAIL", name, "" if good else f"[{info}]", flush=True)


def sandbox(sid, n):
    db.insert("sandboxes", id=sid, n=n, name=sid, role="orchestrator", status="running", generation="g", token="t", oc_password="p", vcpus=1, mem_mib=1, disk_gib=1, policy="{}", created_at=now, user_id=1)


def write(sid): time.sleep(slow[0]); return "report"
alerts.write, alerts.token = write, lambda uid: "x"
alerts.send = lambda uid, chat, text: sent.append((time.time(), text.split("\n")[0]))
def until(t):
    while time.time() < t: alerts.tick(); time.sleep(.3)


sandbox("a", 1); alerts.put("a", True, "123", "Me", 5, "what", False)
check("a new orchestrator starts with the last choice, turned off", sandbox("b", 2) is None and (b := alerts.get("b"))["chat"] == "123" and b["every"] == 5 and not b["quiet"] and not b["on"], alerts.get("b"))
db.ex("update alerts set every=? where sandbox_id='a'", .1); t0 = time.time() + 6; db.ex("update alerts set next_at=? where sandbox_id='a'", t0)      # every 6 seconds
until(t0 + 13); late = [round(t - t0 - 6 * i, 2) for i, (t, _) in enumerate(sent)]
check("each one goes out when it is due, and delays do not add up", len(sent) == 3 and all(0 <= x < .5 for x in late), late)
sent.clear(); db.ex("update alerts set next_at=? where sandbox_id='a'", time.time() + 4); until(time.time() + 2.5); db.ex("update alerts set on_=0 where sandbox_id='a'"); until(time.time() + 3)
check("turned off while one waits: it is not sent", not sent, sent)
db.ex("update alerts set on_=1, next_at=? where sandbox_id='a'", time.time() - 3600); until(time.time() + 2.8)
n = db.one("select next_at from alerts where sandbox_id='a'")["next_at"]; check("after a long stop: one alert, not all that were missed", len(sent) == 1 and 0 < n - time.time() <= 12, (len(sent), n - time.time()))
print(f"{sum(res)}/{len(res)} passed", flush=True); os._exit(not all(res))
