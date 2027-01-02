"""Lets sandboxes read private GitHub repos with a token that they never see.

Git in a sandbox asks the panel instead of github.com (see guest/sandbox-agent.py), and the panel adds the token of the sandbox's user.
Only what clone and fetch need goes through, so this stays read-only even if the token may write."""
import base64, hashlib, re, socket, time
import httpx
from . import db, gateway, net, users

WEB, API = "https://github.com", "https://api.github.com"
NEW = re.compile(r"github_pat_[A-Za-z0-9_]{20,240}")
OWNER, REPO = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,99}"), re.compile(r"(?!\.{1,2}(\.git)?$)[A-Za-z0-9._-]{1,104}")
_moved = {}         # old /owner/repo -> new one
_refused = {}       # hash of a token that GitHub did not accept -> when


def _problem(text):
    from .vms import Problem
    return Problem(text)


def saved(uid):
    return db.setting(f"github:{uid}") or {}


def view(uid):
    """For the browser, without the token."""
    t = saved(uid)
    return {"set": bool(t.get("token")), "login": t.get("login", ""), "expires": t.get("expires", ""), "refused": bool(t) and refused(t["token"])}


def save(uid, token):
    if not token:
        db.ex("delete from settings where key=?", f"github:{uid}")
        return
    if not NEW.fullmatch(token):
        raise _problem("That is not a fine-grained token. Those start with github_pat_")
    try:
        r = httpx.get(API + "/user", headers={"Authorization": "Bearer " + token, "Accept": "application/vnd.github+json"}, timeout=15)
    except httpx.HTTPError as e:
        raise _problem(f"GitHub cannot be reached ({type(e).__name__})") from None
    if r.status_code == 401:
        raise _problem("GitHub does not accept this token")
    if r.status_code != 200:
        raise _problem(f"GitHub answered {r.status_code}. Try again later")
    db.set_setting(f"github:{uid}", {"token": token, "login": str(r.json().get("login", ""))[:100], "expires": r.headers.get("github-authentication-token-expiration", "")[:10]})
    _refused.pop(_id(token), None)


def _id(token): return hashlib.sha256(token.encode()).hexdigest()
def refused(token): return _refused.get(_id(token), 0) > time.time() - 300
def refuse(token): _refused[_id(token)] = time.time()


def head(token):
    return {"Authorization": "Basic " + base64.b64encode(f"x-access-token:{token}".encode()).decode()}


def token_for(sb):
    """The token of the user a sandbox belongs to. Empty if there is none."""
    u = users.get(sb["user_id"])
    return saved(sb["user_id"]).get("token", "") if u and not u["disabled"] else ""


def allowed(sb):
    """The way through the panel is no way around the network rules of a sandbox."""
    pol = net.effective(sb)
    try:
        ips = {a[4][0] for a in socket.getaddrinfo("github.com", 443, socket.AF_INET, socket.SOCK_STREAM)}
    except OSError:
        raise _problem("github.com cannot be found") from None
    ok = all(pol.decide("github.com", ip, 443) for ip in ips)
    gateway.seen(sb, "github.com", 443, ok)
    return ok


def moved(owner, repo, location):
    """Notes where a renamed repo is now, if GitHub says so."""
    m = re.fullmatch(re.escape(WEB) + r"/([^/?#]+)/([^/?#]+)/info/refs\?service=git-upload-pack", location)
    if m and OWNER.fullmatch(m[1]) and REPO.fullmatch(m[2]):
        if len(_moved) > 1000:
            _moved.clear()
        _moved[f"/{owner}/{repo}"] = f"/{m[1]}/{m[2]}"
        return _moved[f"/{owner}/{repo}"]
    _moved.pop(f"/{owner}/{repo}", None)


def place(owner, repo):
    return _moved.get(f"/{owner}/{repo}", f"/{owner}/{repo}")
