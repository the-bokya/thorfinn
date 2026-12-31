"""The one port the SSH tunnel reaches. Sends each connection to the panel, or to one sandbox's opencode.

opencode's web interface comes from inside the sandbox, so it is untrusted. It gets its own origin per sandbox,
http://<id>-<secret>.localhost:8700, and so cannot read or call the panel. The secret stands in for a login: the page
is shown in a frame, where browsers drop cookies. It is made for one person, and ends when they sign out everywhere, change their
password, or lose access to the sandbox. The panel adds opencode's password, so the browser never holds it.
"""
import asyncio, base64, contextlib, hashlib, hmac, re
from collections import defaultdict
from . import db, fc, users

HOST = re.compile(r"([0-9a-f]{8})-([0-9a-f]{40})\.localhost(?::\d+)?")
KEY = b""


_open = defaultdict(set)       # user: tasks that serve them, so that they can be ended
_loop = None


def host(sid, u):
    # Stable while the epoch is, because opencode keeps its interface settings per address.
    return f"{sid}-{hmac.new(KEY, f'opencode {sid} {u['id']} {u['epoch']}'.encode(), hashlib.sha256).hexdigest()[:40]}.localhost"


def _whose(name, sid):
    """The user that this address was made for, if they may still open the sandbox. Admins get one of their own when they look as another user."""
    sb = db.one("select user_id from sandboxes where id=?", sid)
    for u in db.q("select id, epoch from users where disabled=0 and (role='admin' or id=?)", sb["user_id"]) if sb else []:
        if hmac.compare_digest(host(sid, u), name) and users.here(u["id"]):
            return u["id"]


@contextlib.contextmanager
def serving(uid):
    t = asyncio.current_task()
    _open[uid].add(t)
    try:
        yield
    finally:
        _open[uid].discard(t)


def cut(uid):
    """End everything that is open for somebody: chats and terminals."""
    if _loop:
        _loop.call_soon_threadsafe(lambda: [t.cancel() for t in list(_open.pop(uid, ()))])


def _head(raw):
    first, *rest = raw[:-4].decode("latin-1").split("\r\n")
    hs = [(k.strip(), v.strip()) for k, _, v in (l.partition(":") for l in rest)]
    return first, hs


def _raw(first, hs):
    return ("\r\n".join([first] + [f"{k}: {v}" for k, v in hs]) + "\r\n\r\n").encode("latin-1")


def _get(hs, name):
    return next((v for k, v in hs if k.lower() == name), "")


async def _pipe(r, w):
    try:
        while b := await r.read(65536):
            w.write(b)
            await w.drain()
    except OSError:
        pass


async def _both(r, w, ur, uw):
    ts = [asyncio.create_task(_pipe(r, uw)), asyncio.create_task(_pipe(ur, w))]
    try:
        await asyncio.wait(ts, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for t in ts:
            t.cancel()


def _refuse(w, status, text):
    b = text.encode()
    w.write(f"HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {len(b)}\r\nConnection: close\r\n\r\n".encode() + b)


def _keep(first):
    """How long the browser may keep a file of opencode's interface, or None."""
    path, _, query = first.split(" ")[1].partition("?")
    if path.startswith("/api/"):
        return None
    if re.search(r"\.(js|wasm|css|psbcpack)$", path) and re.fullmatch(r"v=[0-9a-f]{8,64}", query):
        return "private, max-age=31536000, immutable"
    return "private, max-age=86400" if re.fullmatch(r"/(fonts|icons)/[\w.-]+", path) else None


async def _opencode(sid, first, hs, r, w):
    sb = await asyncio.to_thread(db.one, "select * from sandboxes where id=?", sid)
    if not sb or sb["status"] != "running":
        return _refuse(w, "503 Unavailable", "This sandbox is not running.")
    own = "http://" + _get(hs, "host")
    if (o := _get(hs, "origin")) and o != own:
        return _refuse(w, "403 Forbidden", "Wrong origin.")
    up = "upgrade" in _get(hs, "connection").lower()
    drop = {"host", "origin", "authorization", "cookie", "referer"} | (set() if up else {"connection", "keep-alive"})
    out = [("Host", "127.0.0.1:4096")] + [(k, v) for k, v in hs if k.lower() not in drop]
    out.append(("Authorization", "Basic " + base64.b64encode(f"opencode:{sb['oc_password']}".encode()).decode()))
    if o:
        out.append(("Origin", "http://127.0.0.1:4096"))
    if not up:
        out.append(("Connection", "close"))      # one request per connection, so each one is checked
    # opencode restarts when its model or keys change. A plain read can safely wait for it and try again.
    again = first.startswith("GET ") and not up
    end = asyncio.get_running_loop().time() + 15
    uw = body = None
    try:
        while True:
            try:
                s = await asyncio.to_thread(fc.vsock, sid, 53, 10)
                s.setblocking(False)
                ur, uw = await asyncio.open_unix_connection(sock=s, limit=1 << 17)
                uw.write(_raw(first, out))
                if not again:
                    body = asyncio.create_task(_pipe(r, uw))
                rf, rh = _head(await ur.readuntil(b"\r\n\r\n"))
                break
            except (OSError, asyncio.IncompleteReadError):
                if uw:
                    uw.close()
                if not again or asyncio.get_running_loop().time() > end:
                    return _refuse(w, "503 Unavailable", "opencode is not ready yet. Reload in a moment.")
                await asyncio.sleep(0.4)
        body = body or asyncio.create_task(_pipe(r, uw))
        port = own.rpartition(":")[2] if own.count(":") == 2 else "80"
        rh = [(k, v) for k, v in rh if k.lower() not in ("set-cookie", "clear-site-data")]
        # opencode asks the browser to check every file each time, which takes seconds through a tunnel. The address of
        # its files has their version in it, so the browser can keep them. Each sandbox has its own address, and so its own files.
        if again and (keep := _keep(first)) and rf.split(" ")[1:2] in (["200"], ["304"]):
            rh = [(k, v) for k, v in rh if k.lower() != "cache-control"] + [("Cache-Control", keep)]
        rh.append(("Content-Security-Policy", f"frame-ancestors 'self' http://localhost:{port} http://127.0.0.1:{port}"))
        w.write(_raw(rf, rh))
        down = asyncio.create_task(_pipe(ur, w))
        # A finished upload does not end the reply, but a closed browser tab does.
        await asyncio.wait([down, body], return_when=asyncio.FIRST_COMPLETED)
        down.cancel()
    finally:
        if body:
            body.cancel()
        if uw:
            uw.close()


async def _serve(r, w, sock):
    try:
        raw = await asyncio.wait_for(r.readuntil(b"\r\n\r\n"), 60)
        first, hs = _head(raw)
        if sum(k.lower() == "host" for k, _ in hs) != 1:
            return _refuse(w, "400 Bad Request", "Bad request.")
        m = HOST.fullmatch(_get(hs, "host"))
        if m:
            uid = await asyncio.to_thread(_whose, f"{m[1]}-{m[2]}.localhost", m[1])
            if not uid:
                return _refuse(w, "403 Forbidden", "This address is no longer valid. Open the sandbox in the panel again.")
            with serving(uid):
                await _opencode(m[1], first, hs, r, w)
            return
        ur, uw = await asyncio.open_unix_connection(sock)     # the panel refuses any host but localhost
        try:
            uw.write(raw)
            await _both(r, w, ur, uw)
        finally:
            uw.close()
    except (OSError, ValueError, asyncio.IncompleteReadError, asyncio.LimitOverrunError, asyncio.TimeoutError):
        pass
    finally:
        try:
            await asyncio.wait_for(w.drain(), 5)
        except (OSError, asyncio.TimeoutError):
            pass
        w.close()


async def start(port, sock, key):
    global KEY, _loop
    KEY, _loop = key, asyncio.get_running_loop()
    return await asyncio.start_server(lambda r, w: _serve(r, w, sock), "127.0.0.1", port, limit=1 << 17)
