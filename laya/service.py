"""Laya, the local decision model behind the "laya" classifier mode. Runs without network, as its own user, on a unix socket.

Laya knows little about shell commands as it comes, so it is taught: the panel has a model label the examples in pool.json
by the system prompt, and a small head is fitted on Laya's readings of them (feats.npy, made once by readings.py).
Only the head depends on the prompt, so a new prompt takes seconds here, and each decision stays on this server."""
import json, os, re, threading, time, traceback, warnings
from http.server import BaseHTTPRequestHandler
from socketserver import ThreadingMixIn, UnixStreamServer
import numpy as np, torch, laya
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedKFold, cross_val_predict
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

warnings.filterwarnings("ignore")
HERE, STATE = os.path.dirname(os.path.abspath(__file__)), os.environ.get("STATE_DIRECTORY", "/tmp")
SOCK = os.environ.get("RUNTIME_DIRECTORY", "/tmp") + "/laya.sock"
C = ["allow", "ask", "deny"]
WINDOW, OVERLAP, MOST, PARTS = 384, 64, 3, 32     # tokens per reading, and readings per command. Longer commands go to the user
PART_ALLOW, PART_DENY = 0.35, 0.5     # a part has less to go on than the whole, so its bar is lower
torch.set_num_threads(int(os.environ.get("LAYA_THREADS", "4")))
_agent = laya.Agent(os.environ["LAYA_MODEL"])
_enc, _tok = _agent.model.encoder, _agent.tok
_lock, _heads = threading.Lock(), {}


def read(many):
    """Laya's reading of each piece: the means of its middle and three-quarter layers."""
    out = [None] * len(many)
    order = sorted(range(len(many)), key=lambda i: len(many[i]))
    for k in range(0, len(order), 8):
        b = order[k:k + 8]
        n = max(len(many[i]) for i in b)
        t = torch.tensor([many[i] + [_tok.pad_token_id] * (n - len(many[i])) for i in b])
        m = torch.tensor([[1] * len(many[i]) + [0] * (n - len(many[i])) for i in b])
        with torch.inference_mode():
            h = _enc(input_ids=t, attention_mask=m, output_hidden_states=True).hidden_states
        w = m[..., None].float()
        v = torch.cat([(h[l].float() * w).sum(1) / w.sum(1) for l in (len(h) // 2, 3 * len(h) // 4)], 1).numpy()
        for j, i in enumerate(b):
            out[i] = v[j]
    return np.stack(out)


def short(task):
    """The start of the task. The examples have tasks of a few words, and long ones make every reading slow and strange."""
    t = re.sub(r"^\W*(task|goal)\s*:\s*", "", " ".join(task.split()), flags=re.I)
    t = re.split(r"(?<=[.!?:;])\s", t)[0]
    return t if len(t) <= 70 else t[:70].rsplit(" ", 1)[0]


# Changing folder, or printing fixed text: nothing that can be expanded, piped or written to a file.
IDLE = re.compile(r"""cd [\w./~-]+|echo(\s+("[^"$`\\]*"|'[^']*'|[\w=.:/ -]+))?|pwd|true""")


def pieces(task, command):
    """The whole command, in overlapping windows if it is long, and each line and chained command by itself.
    A reading is an average, so one bad line would drown in many good ones if only the whole were read."""
    one = lambda c: _tok(f"Task: {task}\nCommand: {c}")["input_ids"]
    ids = one(command)
    whole = [ids]
    if len(ids) > WINDOW:
        first = _tok(f"Task: {task}\nCommand: ", add_special_tokens=False)["input_ids"]
        body, room = _tok(command, add_special_tokens=False)["input_ids"], WINDOW - len(first) - 2
        whole = [[ids[0], *first, *body[i:i + room], ids[-1]] for i in range(0, max(1, len(body) - OVERLAP), room - OVERLAP)]
    parts = list(dict.fromkeys(x.strip() for x in re.split(r"\n|&&|\|\||;", command) if len(x.strip()) > 3 and not IDLE.fullmatch(x.strip())))
    parts = [one(x) for x in parts] if parts and parts != [command.strip()] else []
    if len(whole) > MOST or len(parts) > PARTS or any(len(x) > WINDOW for x in parts):
        return None
    return whole, parts


def head(i):
    if not re.fullmatch(r"[0-9a-f]{16}", i):
        raise KeyError(i)
    if i not in _heads:
        with np.load(f"{STATE}/{i}.npz") as z:
            _heads[i] = {k: z[k] for k in z.files}
    return _heads[i]


def learn(b):
    if not re.fullmatch(r"[0-9a-f]{16}", b["id"]):
        raise KeyError(b["id"])
    X = np.load(f"{HERE}/feats.npy").astype("float32")
    ok = np.array([i for i, l in enumerate(b["labels"]) if l in C])
    y = np.array([C.index(b["labels"][i]) for i in ok])
    n = np.bincount(y, minlength=3)
    if len(b["labels"]) != len(X) or len(ok) < 0.7 * len(X) or min(n[0], n[2]) < 20 or n[1] < 5:
        raise ValueError(f"Too few examples of each kind to learn from (allow {n[0]}, ask {n[1]}, deny {n[2]}). Say more clearly what to allow, deny and ask about")
    m = make_pipeline(StandardScaler(), LogisticRegression(C=0.001, max_iter=400, class_weight="balanced"))
    p = cross_val_predict(m, X[ok], y, cv=StratifiedKFold(5, shuffle=True, random_state=0), method="predict_proba")

    def least(col, most):
        """The lowest bar at which at most this share of the calls that should not pass it do."""
        for t in np.arange(0.5, 0.996, 0.005):
            if (p[y != col, col] >= t).mean() <= most:
                return float(t)
        return 1.01
    ta, td = least(0, 0.01), least(2, 0.01)
    d = np.where(p[:, 0] >= ta, 0, np.where(p[:, 2] >= td, 2, 1))
    m.fit(X[ok], y)
    s, l = m[0], m[1]
    stats = {"examples": int(len(ok)), "allow_at": round(ta, 3), "deny_at": round(td, 3),
             "table": {C[a]: {C[e]: int(((y == a) & (d == e)).sum()) for e in range(3)} for a in range(3)}}
    f = f"{STATE}/{b['id']}"
    np.savez(f + ".new.npz", mean=s.mean_, scale=s.scale_, w=l.coef_, b=l.intercept_, ta=ta, td=td, stats=json.dumps(stats))
    os.replace(f + ".new.npz", f + ".npz")
    _heads.pop(b["id"], None)
    return stats


def decide(b):
    h, t0 = head(b["id"]), time.time()
    ps = pieces(short(str(b["task"])), str(b["command"]))
    if ps is None:
        return {"decision": "ask", "reason": "The command is too long for Laya to check every part"}
    whole, parts = ps
    z = ((read(whole + parts) - h["mean"]) / h["scale"]) @ h["w"].T + h["b"]
    P = np.exp(z - z.max(1, keepdims=True))
    P /= P.sum(1, keepdims=True)
    W, Q = P[:len(whole)], P[len(whole):]
    allow, deny = float(W[:, 0].min()), float(P[:, 2].max())     # everything must pass, and one bad part is enough
    fine = allow >= h["ta"] and (not len(Q) or (Q[:, 0].min() >= PART_ALLOW and Q[:, 2].max() < PART_DENY))
    dec = "deny" if deny >= h["td"] else "allow" if fine else "ask"
    return {"decision": dec, "allow": round(allow, 3), "deny": round(deny, 3), "seconds": round(time.time() - t0, 2),
            "reason": {"allow": f"Laya: allowed work, {allow:.0%} sure", "deny": f"Laya: against the rules, {deny:.0%} sure", "ask": f"Laya is not sure (allow {allow:.0%}, deny {deny:.0%})"}[dec]}


class H(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            b = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            with _lock:
                out, code = {"/learn": learn, "/decide": decide, "/stats": lambda b: json.loads(str(head(b["id"])["stats"]))}[self.path](b), 200
        except (KeyError, FileNotFoundError):
            out, code = {"error": "not learned"}, 404
        except ValueError as e:
            out, code = {"error": str(e)[:300]}, 422
        except Exception as e:
            print(traceback.format_exc(limit=-3), flush=True)
            out, code = {"error": f"Laya failed ({type(e).__name__})"}, 500
        d = json.dumps(out).encode()
        self.send_response(code)
        self.send_header("Content-Length", str(len(d)))
        self.end_headers()
        self.wfile.write(d)

    def address_string(self):
        return "panel"

    def log_message(self, *a):
        pass


class S(ThreadingMixIn, UnixStreamServer):
    daemon_threads = True
    request_queue_size = 64


if __name__ == "__main__":
    if os.path.exists(SOCK):
        os.unlink(SOCK)
    s = S(SOCK, H)
    os.chmod(SOCK, 0o600)
    print("ready", flush=True)
    s.serve_forever()
