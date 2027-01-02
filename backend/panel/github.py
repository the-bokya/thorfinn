"""Lets sandboxes read private GitHub repos with a token that they never see.

Git in a sandbox asks the panel instead of github.com (see guest/sandbox-agent.py), and the panel adds the token of the sandbox's user.
Only what clone and fetch need goes through, and reading issues and pull requests. So this stays read-only even if the token may write."""
import base64, hashlib, json, re, socket, time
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


def allowed(sb, host="github.com"):
    """The way through the panel is no way around the network rules of a sandbox."""
    pol = net.effective(sb)
    try:
        ips = {a[4][0] for a in socket.getaddrinfo(host, 443, socket.AF_INET, socket.SOCK_STREAM)}
    except OSError:
        raise _problem(f"{host} cannot be found") from None
    ok = all(pol.decide(host, ip, 443) for ip in ips)
    gateway.seen(sb, host, 443, ok)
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


# ---- issues and pull requests -----------------------------------------------------------------------------------

_what = r"(?:(?:issues|pulls)(?:/comments)?(?:/[0-9]{1,10})?|(?:issues|pulls)/[0-9]{1,10}/(?:comments|events|timeline|labels|files|commits|reviews|sub_issues)|labels|milestones)"
READ = re.compile(rf"repos/({OWNER.pattern})/(?!\.{{1,2}}/)[A-Za-z0-9._-]{{1,104}}/{_what}|search/issues")
AFTER = re.compile(rf"/repositories/[0-9]+/{_what}(\?.*)?")          # where GitHub sends requests for a renamed repo or a moved issue
ASK = {"state", "per_page", "page", "sort", "direction", "order", "labels", "since", "creator", "assignee", "mentioned", "milestone", "base", "head", "q", "advanced_search", "after", "before"}
FORMATS = {"json": "application/vnd.github+json", "diff": "application/vnd.github.diff", "patch": "application/vnd.github.patch"}
HELP = "Only issues and pull requests can be read: repos/OWNER/REPO/issues, .../issues/5, .../issues/5/comments, .../pulls, .../pulls/5, .../pulls/5/files, /commits, /reviews or /comments, and search/issues?q=repo:OWNER/REPO+is:issue+words"
BIG = 20_000_000


def read(sb, path, params, form="json"):
    """One GET to the GitHub API with the user's token. Returns the status, type, text and next page."""
    path = path.strip("/")
    if not READ.fullmatch(path) or form not in FORMATS:
        raise _problem(HELP)
    if bad := sorted(set(params) - ASK):
        raise _problem(f"Unknown parameters: {', '.join(bad)[:200]}. Known are {', '.join(sorted(ASK))}")
    tok = token_for(sb)
    if not tok:
        raise _problem("The user has no GitHub token in Settings")
    if refused(tok):
        raise _problem("GitHub does not accept the token in Settings. It may have expired")
    h = {"Authorization": "Bearer " + tok, "Accept": FORMATS[form], "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "sandbox-panel"}
    try:
        with httpx.Client(timeout=30, follow_redirects=False) as c:
            r = _get(c, f"{API}/{path}", h, params)
            to = r.headers.get("location", "")
            if r.status_code in (301, 302, 307, 308) and to.startswith(API + "/") and AFTER.fullmatch(to[len(API):]):
                r = _get(c, to, h)
    except httpx.HTTPError as e:
        raise _problem(f"GitHub cannot be reached ({type(e).__name__})") from None
    if r.status_code == 401:
        refuse(tok)
        raise _problem("GitHub does not accept the token in Settings. It may have expired")
    more = re.search(r'[?&](page|after)=([^&>]+)[^>]*>; rel="next"', r.headers.get("link", ""))
    return r.status_code, r.headers.get("content-type", "application/json"), r.text, f"{more[1]}={more[2]}" if more else ""


def _get(c, url, h, params=None):
    with c.stream("GET", url, headers=h, params=params or None) as r:
        out = b""
        for x in r.iter_bytes():
            out += x
            if len(out) > BIG:
                raise _problem("That is too large. Ask for less with per_page")
        return httpx.Response(r.status_code, headers={k: v for k, v in r.headers.items() if k in ("content-type", "location", "link")}, content=out)


def why(status, text):
    """What GitHub says is wrong, in words that help."""
    if status == 404:
        return "GitHub has no such issue, pull request or repository, or the token in Settings does not include it. The token needs read access to Issues and Pull requests"
    try:
        said = str(json.loads(text).get("message"))[:300]
    except (ValueError, AttributeError):
        said = ""
    return f"GitHub answered {status}. {said}".strip()


def slim(x):
    """Without the many addresses and ids that an agent has no use for."""
    if isinstance(x, list):
        return [slim(i) for i in x]
    if not isinstance(x, dict):
        return x
    if "login" in x and "node_id" in x:
        return x["login"]
    if "full_name" in x and "node_id" in x:
        return x["full_name"]
    return {k: slim(v) for k, v in x.items() if k not in ("node_id", "_links", "reactions", "performed_via_github_app", "url") and not (k.endswith("_url") and k != "html_url") and v is not None}
