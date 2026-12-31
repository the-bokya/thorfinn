"""Talking to Firecracker and, over vsock, to the guest."""
import http.client, json, os, socket, stat, struct, time
from . import config


def root(sid):
    return f"{config.JAIL}/firecracker/{sid}/root"


def _connect(path, timeout):
    # The jail directory belongs to the VM's own user, so never follow a link out of it.
    if not stat.S_ISSOCK(os.lstat(path).st_mode):
        raise OSError("not a socket")
    s = socket.socket(socket.AF_UNIX)
    s.settimeout(timeout)
    s.connect(path)
    return s


class _Unix(http.client.HTTPConnection):
    def __init__(self, opener, timeout):
        super().__init__("localhost", timeout=timeout)
        self.opener = opener

    def connect(self):
        self.sock = self.opener()


def api(sid, method, path, body=None, timeout=60):
    c = _Unix(lambda: _connect(f"{root(sid)}/api.sock", timeout), timeout)
    try:
        c.request(method, path, json.dumps(body) if body is not None else None, {"Content-Type": "application/json"})
        r = c.getresponse()
        t = r.read().decode()
    finally:
        c.close()
    if r.status >= 300:
        raise RuntimeError(f"Firecracker {method} {path}: {t[:500]}")
    return json.loads(t) if t else None


def vsock(sid, port, timeout=30):
    s = _connect(f"{root(sid)}/v.sock", timeout)
    s.sendall(f"CONNECT {port}\n".encode())
    line = b""
    while not line.endswith(b"\n"):
        b = s.recv(1)
        if not b:
            s.close()
            raise OSError("guest is not listening")
        line += b
    return s


def guest(sid, op, timeout=30, **kw):
    s = vsock(sid, 52, timeout)
    with s, s.makefile("rb") as f:
        s.sendall(json.dumps({"op": op, **kw}).encode() + b"\n")
        line = f.readline(2_000_000)
    r = json.loads(line or b'{"ok":false,"error":"guest closed the connection"}')
    if not r.get("ok"):
        raise RuntimeError(f"Guest agent: {r.get('error')}")
    return r


def wait_guest(sid, timeout=40):
    end = time.time() + timeout
    while True:
        try:
            r = guest(sid, "ping", timeout=5)
            if r["version"]:     # prompt and keys are in place
                return r
            if time.time() > end:
                raise RuntimeError(f"The guest could not read its metadata: {r['error']}")
            time.sleep(0.05)
        except (OSError, ValueError):
            if time.time() > end:
                raise RuntimeError("The guest agent did not answer in time")
            time.sleep(0.05)


def opencode(sid, password, method, path, body=None, timeout=30):
    import base64
    c = _Unix(lambda: vsock(sid, 53, timeout), timeout)
    try:
        c.request(method, path, json.dumps(body) if body is not None else None, {
            "Content-Type": "application/json", "Authorization": "Basic " + base64.b64encode(f"opencode:{password}".encode()).decode()})
        r = c.getresponse()
        t = r.read(20_000_000)
    finally:
        c.close()
    if r.status >= 300:
        raise RuntimeError(f"opencode {method} {path}: {r.status} {t[:400].decode(errors='replace')}")
    return json.loads(t) if t else None
