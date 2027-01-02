#!/usr/bin/env python3
"""Guest agent: watches the metadata service, applies changes, handles forks, serves the panel over vsock.

vsock 52: one JSON request line, then a JSON reply line (or a raw terminal stream for "pty").
vsock 53: plain tunnel to opencode on 127.0.0.1:4096.
The host is the only peer that can open these: vsock has no route between VMs.
"""
import fcntl, grp, hashlib, json, os, pty, pwd, select, signal, socket, struct, subprocess, termios, threading, time, urllib.error, urllib.request

MD = "http://169.254.169.254"
RUN, ETC = "/run/sandbox", "/etc/sandbox"
USER = "agent"
lock = threading.RLock()
state = {"version": None, "generation": None, "error": None, "token": None, "opencode": None}


def log(*a):
    print(*a, flush=True)


def write(path, data, mode=0o644, group=None):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = f"{path}.tmp{threading.get_ident()}"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(data)
    if group:
        os.chown(tmp, 0, grp.getgrnam(group).gr_gid)
    os.chmod(tmp, mode)
    os.replace(tmp, path)


def http(method, path, headers, timeout=3):
    req = urllib.request.Request(MD + path, method=method, headers=headers)
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=timeout) as r:
        return r.read().decode()


def md(path="/"):
    for attempt in (0, 1):
        if not state["token"]:
            state["token"] = http("PUT", "/latest/api/token", {"X-metadata-token-ttl-seconds": "3600"})
        try:
            return json.loads(http("GET", path, {"X-metadata-token": state["token"], "Accept": "application/json"}))
        except urllib.error.HTTPError as e:
            # A fork or restore invalidates the old session token.
            state["token"] = None
            if e.code != 401 or attempt:
                raise


def sh(*cmd, check=False):
    return subprocess.run(cmd, check=check, capture_output=True, text=True)


def opencode_config(d):
    model = d.get("model") or {}
    cfg = {"$schema": "https://opencode.ai/config.json", "update": "disable", "instructions": [f"{ETC}/system-prompt.md"]}
    if model.get("base_url") and model.get("name"):
        cfg["model"] = f"panel/{model['name']}"
        cfg["providers"] = {"panel": {
            "name": model.get("provider", "Panel"),
            "package": "@opencode/ai/providers/openai-compatible",
            "settings": {"baseURL": model["base_url"], "apiKey": "{file:/run/sandbox/model-key}"},
            "models": {k: {"name": k, **({"limit": {"context": v[0], "output": v[1]}} if v else {})}
                       for k, v in sorted({**(model.get("all") or {}), model["name"]: [model["context"], model["max_output"]] if model.get("context") else None}.items())},
        }}
    # Knowledge tools for every agent, and sandbox tools for the orchestrator. The panel decides by caller and enforces every limit.
    cfg["mcp"] = {"servers": {"panel": {"type": "remote", "url": d["endpoint"]["url"] + "/mcp", "oauth": False, "codemode": False,
                                         "headers": {"Authorization": "Bearer {file:/run/sandbox/token}"}}}}
    if d["instance"].get("role") == "orchestrator":
        cfg["default_agent"] = "orchestrator"
        cfg["agents"] = {"orchestrator": {"mode": "primary", "description": "Runs the sandboxes through the panel", "permissions": [
            {"action": "*", "resource": "*", "effect": "deny"}, {"action": "panel_*", "resource": "*", "effect": "allow"}]},
            # Writes the Telegram alerts in its own session. It can look, but not change anything.
            "alerts": {"mode": "primary", "description": "Writes alerts for the user. Read only", "permissions": [{"action": "*", "resource": "*", "effect": "deny"}] + [
                {"action": "panel_" + t, "resource": "*", "effect": "allow"} for t in d.get("read_tools", [])]}}
    else:
        cfg["permissions"] = [{"action": "*", "resource": "*", "effect": "allow"}] + [{"action": a, "resource": "*", "effect": "ask"} for a in d.get("gated", [])]
    return cfg


# Fetches from GitHub go through the panel, which adds the user's token. Pushes do not: they go to GitHub as always.
GIT = """# Written by the panel
[url "{url}/github/"]
	insteadOf = https://github.com/
	insteadOf = git@github.com:
	insteadOf = ssh://git@github.com/
[url "https://github.com/"]
	pushInsteadOf = https://github.com/
[url "git@github.com:"]
	pushInsteadOf = git@github.com:
[url "ssh://git@github.com/"]
	pushInsteadOf = ssh://git@github.com/
[credential "{url}"]
	helper = "!f() { test \\"$1\\" = get && echo username=sandbox && echo password=$(cat /run/sandbox/token); }; f"
"""


def git_config(d):
    path = f"{RUN}/gitconfig"
    if d.get("github"):
        write(path, GIT.replace("{url}", d["endpoint"]["url"]))
        sh("git", "config", "--system", "--replace-all", "include.path", path, f"^{path}$")
    elif os.path.exists(path):
        os.unlink(path)     # git ignores an include that is not there


def restart_opencode(digest):
    def go():
        # Let a running turn finish before the restart, for up to ten minutes.
        auth = open(f"{RUN}/opencode-auth").read()
        for _ in range(300):
            try:
                req = urllib.request.Request("http://127.0.0.1:4096/api/session/active", headers={"Authorization": auth})
                active = json.loads(urllib.request.urlopen(req, timeout=3).read())
                active = active.get("data", active) if isinstance(active, dict) else active
                if not active:
                    break
            except Exception:
                break
            time.sleep(2)
        with lock:
            if state["opencode"] == digest:
                r = sh("systemctl", "restart", "opencode")
                log("opencode restarted", r.returncode, r.stderr.strip())
    threading.Thread(target=go, daemon=True).start()


def apply(force=False):
    with lock:
        d = md()
        inst = d["instance"]
        forked = state["generation"] is not None and state["generation"] != inst["generation"]
        if not force and not forked and state["version"] == d["version"]:
            return
        if state["generation"] != inst["generation"]:
            write("/etc/hostname", inst["name"] + "\n")
            sh("hostname", inst["name"])
            write("/etc/hosts", f"127.0.0.1 localhost\n127.0.1.1 {inst['name']}\n::1 localhost ip6-localhost\n10.0.0.1 panel\n")
            if forked:
                # Same memory, new machine: give it its own identity.
                mid = hashlib.sha256(inst["generation"].encode()).hexdigest()[:32]
                write("/etc/machine-id", mid + "\n", 0o444)
        write(f"{RUN}/metadata.json", json.dumps(d), 0o640, USER)
        # The same inner IPv6 address in every sandbox, and only while the panel gives it a public one.
        if d.get("ipv6"):
            sh("sysctl", "-qw", "net.ipv6.conf.eth0.disable_ipv6=0", "net.ipv6.conf.eth0.accept_ra=0")
            sh("ip", "-6", "addr", "replace", "fd5c::2/64", "dev", "eth0", "nodad")
            sh("ip", "-6", "route", "replace", "default", "via", "fd5c::1", "dev", "eth0")
        else:
            sh("ip", "-6", "addr", "del", "fd5c::2/64", "dev", "eth0")
            sh("ip", "-6", "route", "del", "default", "dev", "eth0")
        write(f"{RUN}/token", d["endpoint"]["token"], 0o640, USER)
        git_config(d)
        write(f"{RUN}/model-key", (d.get("model") or {}).get("api_key", ""), 0o640, USER)
        write(f"{RUN}/env", "".join(f"export {k}={shquote(v)}\n" for k, v in d.get("env", {}).items()), 0o640, USER)
        write(f"{RUN}/opencode-env", f"OPENCODE_PASSWORD={d['opencode']['password']}\n", 0o600)
        import base64
        write(f"{RUN}/opencode-auth", "Basic " + base64.b64encode(f"opencode:{d['opencode']['password']}".encode()).decode(), 0o600)
        write(f"{ETC}/system-prompt.md", d.get("prompt", "") + "\n")
        cfg = json.dumps(opencode_config(d), indent=1)
        write("/etc/opencode/opencode.json", cfg)
        digest = hashlib.sha256(json.dumps([cfg, d.get("prompt"), d.get("model"), d.get("env"), d["endpoint"], d["opencode"]], sort_keys=True).encode()).hexdigest()
        if digest != state["opencode"]:
            state["opencode"] = digest
            restart_opencode(digest)
        state.update(version=d["version"], generation=inst["generation"], error=None)
        # Users can add their own handlers for prompt, key or identity changes.
        for hook in sorted(os.listdir(f"{ETC}/hooks.d")) if os.path.isdir(f"{ETC}/hooks.d") else []:
            subprocess.Popen([f"{ETC}/hooks.d/{hook}", "fork" if forked else "change"], stdin=subprocess.DEVNULL, start_new_session=True)
        log("applied", d["version"], "fork" if forked else "")


def shquote(v):
    return "'" + str(v).replace("'", "'\\''") + "'"


def watch():
    while True:
        try:
            if state["version"] is None or md("/version") != state["version"]:
                apply()
        except Exception as e:
            state["error"] = repr(e)
        time.sleep(2)


def as_user(user):
    p = pwd.getpwnam(user)

    def pre():
        os.initgroups(user, p.pw_gid)
        os.setgid(p.pw_gid)
        os.setuid(p.pw_uid)
    env = {"HOME": p.pw_dir, "USER": user, "LOGNAME": user, "SHELL": "/bin/bash", "TERM": "xterm-256color", "LANG": "C.UTF-8",
           "PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"}
    return pre, env, p.pw_dir


def do_exec(q):
    pre, env, home = as_user(q.get("user", USER))
    p = subprocess.Popen(["bash", "-lc", q["cmd"]], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                         cwd=home, env=env, preexec_fn=pre, start_new_session=True)
    try:
        out, _ = p.communicate(timeout=min(float(q.get("timeout", 60)), 3600))
        code = p.returncode
    except subprocess.TimeoutExpired:
        os.killpg(p.pid, signal.SIGKILL)
        out, code = p.communicate()[0], 124
    return {"code": code, "output": out[-200_000:].decode(errors="replace")}


def do_put(c, f, q):
    """One file from the user, into the work folder. It is written as the normal user, so links cannot lead it to system files."""
    pre, env, home = as_user(USER)
    dst, size = os.path.join(home, "work", q["path"]), int(q["size"])
    stem, ext = os.path.splitext(dst)
    n = 1
    while os.path.lexists(dst):     # never replace a file
        n += 1
        dst = f"{stem}-{n}{ext}"
    part = f"{dst}.{os.urandom(4).hex()}.part"
    p = subprocess.Popen(["sh", "-c", 'mkdir -p -- "$(dirname -- "$1")" && cat > "$1"', "sh", part], stdin=subprocess.PIPE, stderr=subprocess.PIPE, cwd=home, env=env, preexec_fn=pre)
    c.settimeout(60)
    left = size
    try:
        while left:
            b = f.read1(min(left, 1 << 20))
            if not b:
                break
            p.stdin.write(b)
            left -= len(b)
        p.stdin.close()
    except (OSError, ValueError):
        pass
    p.stdin = None
    err = p.communicate()[1].decode(errors="replace").strip()
    if left or p.returncode:
        subprocess.run(["rm", "-f", "--", part], preexec_fn=pre)
        raise OSError(err[-200:] or "the upload was cut off")
    subprocess.run(["mv", "-n", "--", part, dst], check=True, preexec_fn=pre)
    return {"path": dst}


def do_pty(c, f, q):
    pre, env, home = as_user(q.get("user", USER))
    pid, fd = pty.fork()
    if pid == 0:
        try:
            pre()
            os.chdir(home)
            os.execve("/bin/bash", ["-bash"], env)
        finally:
            os._exit(1)

    def size(cols, rows):
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", int(rows), int(cols), 0, 0))
    size(q.get("cols", 80), q.get("rows", 24))

    def pump_out():
        try:
            while True:
                b = os.read(fd, 65536)
                if not b:
                    break
                c.sendall(b)
        except OSError:
            pass
        try:
            c.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
    threading.Thread(target=pump_out, daemon=True).start()
    try:
        # Frames from the host: type (0 input, 1 resize), length, data.
        while True:
            h = f.read(5)
            if len(h) < 5:
                break
            kind, n = struct.unpack("!BI", h)
            b = f.read(n)
            if kind == 0:
                os.write(fd, b)
            else:
                size(*json.loads(b))
    except OSError:
        pass
    finally:
        try:
            os.killpg(pid, signal.SIGHUP)
        except OSError:
            pass
        os.close(fd)
        os.waitpid(pid, 0)


def handle(c):
    with c:
        f = c.makefile("rb")
        try:
            q = json.loads(f.readline(4_000_000))
            op = q["op"]
            if op == "pty":
                return do_pty(c, f, q)
            if op == "ping":
                r = {k: state[k] for k in ("version", "generation", "error")}
            elif op == "refresh":
                if q.get("time"):
                    time.clock_settime(time.CLOCK_REALTIME, q["time"])
                apply(force=True)
                r = {k: state[k] for k in ("version", "generation")}
            elif op == "stats":
                m = {l.split(":")[0]: int(l.split()[1]) << 10 for l in open("/proc/meminfo")}
                d = os.statvfs("/")
                r = {"mem_used": m["MemTotal"] - m["MemAvailable"], "disk_used": (d.f_blocks - d.f_bfree) * d.f_frsize}
            elif op == "sync":
                os.sync()
                r = {}
            elif op == "put":
                r = do_put(c, f, q)
            elif op == "exec":
                r = do_exec(q)
            else:
                raise ValueError("unknown op")
            r["ok"] = True
        except Exception as e:
            r = {"ok": False, "error": repr(e)}
        try:
            c.sendall(json.dumps(r).encode() + b"\n")
        except OSError:
            pass


def tunnel(c):
    try:
        u = socket.create_connection(("127.0.0.1", 4096), 5)
        u.settimeout(None)
    except OSError:
        return c.close()
    peers = {c: u, u: c}
    try:
        while True:
            for s in select.select(list(peers), [], [])[0]:
                b = s.recv(65536)
                if not b:
                    return
                peers[s].sendall(b)
    except OSError:
        pass
    finally:
        c.close()
        u.close()


def serve(port, fn):
    s = socket.socket(socket.AF_VSOCK, socket.SOCK_STREAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind((socket.VMADDR_CID_ANY, port))
    s.listen(64)
    while True:
        try:
            c, _ = s.accept()
        except OSError:
            time.sleep(0.1)
            continue
        threading.Thread(target=fn, args=(c,), daemon=True).start()


if __name__ == "__main__":
    os.makedirs(RUN, exist_ok=True)
    sh("ip", "route", "replace", "169.254.169.254", "dev", "eth0")
    threading.Thread(target=watch, daemon=True).start()
    threading.Thread(target=serve, args=(53, tunnel), daemon=True).start()
    serve(52, handle)
