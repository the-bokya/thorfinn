"""The way to GitHub: real git against a stand-in for github.com that wants the token. Runs anywhere: python tests/github.py. Touches no real panel."""
import base64, http.client, os, subprocess, sys, tempfile, threading, types
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "backend"))
import uvicorn
from panel import gateway, github, guest_api
T, BOX = "github_pat_" + "a" * 40, "sandbox-token"
d, res, seen, state = tempfile.mkdtemp(), [], [], {"ok": True, "has": True}


def check(name, good, info=""):
    res.append(bool(good)); print("PASS" if good else "FAIL", name, "" if good else f"[{str(info)[:600]}]", flush=True)


def git(*a, home=None, cwd=d):
    r = subprocess.run(["git", *a], capture_output=True, text=True, cwd=cwd, timeout=60, env={**os.environ, "HOME": home or d, "GIT_CONFIG_NOSYSTEM": "1", "GIT_TERMINAL_PROMPT": "0", "LC_ALL": "C"})
    return r.returncode, r.stdout + r.stderr


class Hub(BaseHTTPRequestHandler):
    """github.com: /me/private.git and /me/public.git by git http-backend, /me/old.git has moved."""
    def log_message(s, *a): pass
    def do_GET(s):
        seen.append((s.command, s.path, dict(s.headers)))
        path, _, q = s.path.partition("?")
        auth = s.headers.get("Authorization")
        good = auth == "Basic " + base64.b64encode(f"x-access-token:{T}".encode()).decode() and state["ok"]
        if (auth and not good) or ("private" in path and not good): return s.say(401)
        if path.startswith("/me/old.git"): return s.say(301, f"{github.WEB}{s.path.replace('old', 'private')}")
        if "missing" in path: return s.say(404)
        if s.headers.get("Transfer-Encoding") == "chunked":
            body = b""
            while n := int(s.rfile.readline(), 16): body += s.rfile.read(n); s.rfile.readline()
            s.rfile.readline()
        else: body = s.rfile.read(int(s.headers.get("Content-Length") or 0))
        env = {**os.environ, "GIT_PROJECT_ROOT": d + "/hub", "GIT_HTTP_EXPORT_ALL": "1", "PATH_INFO": path, "QUERY_STRING": q, "REQUEST_METHOD": s.command, "CONTENT_TYPE": s.headers.get("Content-Type", ""),
               "CONTENT_LENGTH": str(len(body)), "HTTP_CONTENT_ENCODING": s.headers.get("Content-Encoding", ""), "GIT_PROTOCOL": s.headers.get("Git-Protocol", "")}
        head, _, out = subprocess.run(["git", "http-backend"], input=body, capture_output=True, env=env).stdout.partition(b"\r\n\r\n")
        h = dict(l.split(": ", 1) for l in head.decode().split("\r\n"))
        s.send_response(int(h.pop("Status", "200").split()[0]))
        for k, v in h.items(): s.send_header(k, v)
        s.send_header("Content-Length", str(len(out))); s.end_headers(); s.wfile.write(out)
    do_POST = do_GET
    def say(s, code, to=None):
        s.send_response(code); to and s.send_header("Location", to); s.send_header("Content-Length", "0"); s.end_headers()


hub = ThreadingHTTPServer(("127.0.0.1", 0), Hub); threading.Thread(target=hub.serve_forever, daemon=True).start()
github.WEB = f"http://127.0.0.1:{hub.server_port}"
gateway.who = lambda ip: ({"id": "x", "token": BOX, "user_id": 1},)
github.token_for = lambda sb: T if state["has"] else ""
github.allowed = lambda sb: state.get("net", True)
srv = uvicorn.Server(uvicorn.Config(guest_api.app, host="127.0.0.1", port=0, log_level="warning"))
threading.Thread(target=srv.run, daemon=True).start()
while not srv.started: pass
PORT = srv.servers[0].sockets[0].getsockname()[1]; URL = f"http://127.0.0.1:{PORT}"

# The git settings that a sandbox gets, from the guest agent itself.
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "guest", "sandbox-agent.py")).read()
agent = types.ModuleType("agent"); exec(compile(src, "agent", "exec"), agent.__dict__)
open(d + "/token", "w").write(BOX); open(d + "/.gitconfig", "w").write(agent.GIT.replace("{url}", URL).replace("/run/sandbox/token", d + "/token"))
plain = tempfile.mkdtemp()
for r in ("private", "public"):
    git("init", "-q", "--bare", "-b", "main", f"{d}/hub/me/{r}.git", home=plain); w = f"{d}/w-{r}"; git("init", "-q", "-b", "main", w, home=plain)
    for i in range(300): open(f"{w}/f{i}", "wb").write(os.urandom(3000))
    git("add", ".", cwd=w, home=plain); git("-c", "user.name=a", "-c", "user.email=a@b", "commit", "-qm", r, cwd=w, home=plain); git("push", "-q", f"{d}/hub/me/{r}.git", "main", cwd=w, home=plain)


def raw(path, auth=BOX, m="GET"):
    c = http.client.HTTPConnection("127.0.0.1", PORT, timeout=20); c.request(m, path, headers={"Authorization": "Basic " + base64.b64encode(f"x:{auth}".encode()).decode()} if auth else {}); r = c.getresponse(); return r.status, r.read().decode(errors="replace")


REFS = "/github/me/private.git/info/refs?service=git-"
r = git("clone", "-q", "https://github.com/me/private.git", "a"); check("clone a private repo", r[0] == 0 and len(os.listdir(d + "/a")) == 301, r)
check("the address stays that of GitHub", git("config", "remote.origin.url", cwd=d + "/a")[1].strip() == "https://github.com/me/private.git")
open(d + "/w-private/new", "w").write("x"); w = d + "/w-private"; git("add", ".", cwd=w, home=plain); git("-c", "user.name=a", "-c", "user.email=a@b", "commit", "-qm", "2", cwd=w, home=plain); git("push", "-q", f"{d}/hub/me/private.git", "main", cwd=w, home=plain)
r = git("pull", "-q", cwd=d + "/a"); check("pull", r[0] == 0 and os.path.exists(d + "/a/new"), r)
for n, u in (("ssh", "git@github.com:me/private.git"), ("ssh-url", "ssh://git@github.com/me/private.git"), ("no-git", "https://github.com/me/private"), ("old", "https://github.com/me/old.git")):
    if n == "no-git": os.symlink(d + "/hub/me/private.git", d + "/hub/me/private")
    r = git("clone", "-q", "--depth", "1", u, n); check(f"clone, {n}", r[0] == 0, r)
check("git never gets the token", T not in subprocess.run(["grep", "-rha", "github_pat_", d + "/a", d + "/.gitconfig"], capture_output=True, text=True).stdout)
check("GitHub never gets the sandbox's token", BOX not in str(seen) and base64.b64encode(f"sandbox:{BOX}".encode()).decode() not in str(seen))
r = [git("remote", "get-url", "--push", "x", cwd=d + "/a")[1].strip() for u in ("https://github.com/me/private.git", "git@github.com:me/private.git", "ssh://git@github.com/me/private.git") if git("remote", "remove", "x", cwd=d + "/a") and git("remote", "add", "x", u, cwd=d + "/a")]
check("a push goes to GitHub itself", r == ["https://github.com/me/private.git", "git@github.com:me/private.git", "ssh://git@github.com/me/private.git"], r)
n = len(seen); check("no push through here", raw(REFS + "receive-pack")[0] == 403 and raw("/github/me/private.git/git-receive-pack", m="POST")[0] in (404, 405) and raw("/github/me/private.git/info/refs")[0] == 403)
check("no other address of GitHub", all(raw("/github/" + p)[0] in (400, 403, 404, 405) for p in ("me/private", "me/private/settings", "../x/info/refs?service=git-upload-pack", "me/../info/refs?service=git-upload-pack", "me/..%2f..%2flogin/info/refs?service=git-upload-pack", "me/a%3fb/info/refs?service=git-upload-pack", "a%40evil.com/b/info/refs?service=git-upload-pack")) and len(seen) == n, seen[n:])
check("only with the sandbox's token", raw(REFS + "upload-pack", None)[0] == 401 and raw(REFS + "upload-pack", "wrong")[0] == 401 and len(seen) == n)
state["net"] = False; check("not past the network rules", raw(REFS + "upload-pack")[0] == 403 and raw("/github/me/private.git/git-upload-pack", m="POST")[0] == 403 and len(seen) == n); state["net"] = True
state["has"] = False; check("nothing without a token", raw(REFS + "upload-pack")[0] == 403 and len(seen) == n); state["has"] = True
r = git("clone", "https://github.com/me/missing.git", "m"); check("a repo the token does not include", r[0] and "does not include it" in r[1], r)
state["ok"] = False; r = git("clone", "https://github.com/me/private.git", "e"); check("an expired token is named", r[0] and "may have expired" in r[1] and github.refused(T), r)
r = git("clone", "-q", "https://github.com/me/public.git", "p"); check("public repos still work then", r[0] == 0, r)
srv.should_exit = True; hub.shutdown(); subprocess.run(["rm", "-rf", d, plain])
print(f"{sum(res)}/{len(res)} passed"); sys.exit(not all(res))
