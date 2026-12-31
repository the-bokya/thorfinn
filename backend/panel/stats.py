"""How busy the server and each sandbox are. CPU comes from the server's own counters, memory and disk from inside each sandbox."""
import os, threading, time
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from . import db, fc

EVERY = 2
host = None         # of all threads of the server
past = deque(maxlen=45)     # the same, over the last three minutes
_past = {}          # sandbox id: percent of one CPU, over the last three minutes
_use = {}           # sandbox id: percent of one CPU
_in = {}            # sandbox id: when it answered, memory used in MB, disk used in GB
_asking = set()
_pool = ThreadPoolExecutor(8)
_root = "/sys/fs/cgroup/sandboxes"


def _host():
    v = [int(x) for x in open("/proc/stat").readline().split()[1:9]]      # guest time is part of user time already
    return sum(v), v[3] + v[4]


def _boxes():
    out = {}
    for d in os.scandir(_root) if os.path.isdir(_root) else []:
        if d.is_dir():
            try:
                with open(f"{d.path}/cpu.stat") as f:
                    out[d.name] = (time.monotonic(), int(f.readline().split()[1]))
            except (OSError, ValueError, IndexError):
                pass        # it just stopped
    return out


def loop():
    global host, _use
    h, b, n, sums = _host(), _boxes(), 0, {}
    while True:
        time.sleep(EVERY)
        try:
            h2, b2 = _host(), _boxes()
            total = h2[0] - h[0]
            host = round(100 * (1 - (h2[1] - h[1]) / total)) if total > 0 else host
            # The counter starts again when a sandbox restarts.
            _use = {i: 100 * (u - b[i][1]) / 1e6 / (t - b[i][0]) for i, (t, u) in b2.items() if i in b and u >= b[i][1]}
            h, b = h2, b2
            for i, u in [("", host or 0), *_use.items()]:
                sums.setdefault(i, []).append(u)
            n += 1
            if n % 2 == 0:
                past.append(round(sum(sums[""]) / len(sums[""])))
                for i in set(_past) - set(_use):
                    _past.pop(i, None)
                for i in _use:
                    _past.setdefault(i, deque(maxlen=45)).append(sum(sums[i]) / len(sums[i]))
                sums = {}
        except Exception as e:
            print("cpu", repr(e), flush=True)


def _ask(sid):
    try:
        r = fc.guest(sid, "stats", timeout=4)
        _in[sid] = (time.monotonic(), r["mem_used"] >> 20, round(r["disk_used"] / 2**30, 1))
    except Exception:
        pass        # busy, or just starting
    finally:
        _asking.discard(sid)


def ask_loop():
    while True:
        try:
            ids = [s["id"] for s in db.q("select id from sandboxes where status='running'")]
            for i in set(_in) - set(ids):
                _in.pop(i, None)
            for i in ids:
                if i not in _asking:        # a slow one must not hold up the others
                    _asking.add(i)
                    _pool.submit(_ask, i)
        except Exception as e:
            print("stats", repr(e), flush=True)
        time.sleep(3)


def inside(s):
    """Memory in MB and disk in GB that the sandbox uses, or None if it did not say so lately."""
    v = _in.get(s["id"]) if s["status"] == "running" else None
    return (v[1], v[2]) if v and time.monotonic() - v[0] < 20 else (None, None)


def of(s):
    """Percent of the sandbox's own CPUs, or None if it is not running."""
    u = _use.get(s["id"]) if s["status"] == "running" else None
    return None if u is None else min(100, round(u / s["vcpus"]))


def history(s):
    return [min(100, round(u / s["vcpus"])) for u in list(_past.get(s["id"], ()))] if s["status"] == "running" else []


def start():
    threading.Thread(target=loop, daemon=True).start()
    threading.Thread(target=ask_loop, daemon=True).start()
