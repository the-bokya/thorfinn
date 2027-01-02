"""People who use the panel: accounts, sign-in, limits and SSH keys.

Everybody has their own sandboxes, orchestrators, knowledge, model providers and settings, and never sees those of others. An admin also manages
the users and the server, and can look at the panel as another user. What they do there is recorded with both names.
Agents act for the user their sandbox belongs to, so an orchestrator is held to the same limits.

    sudo venv/bin/python -m panel.users reset NAME     from the backend folder: a new password for somebody who is locked out"""
import base64, contextlib, hashlib, hmac, json, os, re, secrets, struct, sys, threading, time
from . import config, db, seal

NAME = re.compile(r"[a-z][a-z0-9._-]{1,31}")
RESERVED = {"user", "agent", "panel", "orchestrator", "classifier", "alerts", "auto-approve", "claude", "system", "root", "you", "deleted"}
OWN = ("auto_approve", "classifier", "telegram", "default_policy", "orchestrator_max", "laya_last", "github", "alert_choice", "chat", "chat_tail", "chat_side", "chat_rooms", "chat_seen")      # settings that each user has
LONG, IDLE = 7 * 86400, 2 * 86400       # a sign-in ends after a week, or after two days without use
COOKIE = "thorfinn"
SSH_USER, SSH_KEYS = "thorfinn", "/var/lib/thorfinn/.ssh/authorized_keys"
UP = ("running", "paused", "starting", "creating")
_hashing = threading.BoundedSemaphore(3)     # each takes 64 MB
_lock = threading.RLock()
cut = lambda uid: None                       # set by the panel: ends open terminals and chats of somebody


class Refused(Exception):
    def __init__(self, status, text):
        super().__init__(text)
        self.status = status


def problem(text):
    from .vms import Problem
    return Problem(text)


# ---- passwords ------------------------------------------------------------------------------------------------

def _scrypt(pw, salt):
    with _hashing:
        return hashlib.scrypt(pw.encode(), salt=salt, n=1 << 16, r=8, p=1, maxmem=1 << 27, dklen=32)


def hash_pw(pw):
    salt = secrets.token_bytes(16)
    return seal.close(f"scrypt16${salt.hex()}${_scrypt(pw, salt).hex()}", "password")


def right(pw, stored):
    _, salt, h = seal.open_(stored, "password").split("$")
    return hmac.compare_digest(_scrypt(pw, bytes.fromhex(salt)).hex(), h)


_NOBODY = f"scrypt16${'00' * 16}${'00' * 32}"


def good(pw, name):
    if not 12 <= len(pw) <= 200:
        raise problem("Use 12 to 200 characters")
    if name in pw.lower() or "thorfinn" in pw.lower() or len(set(pw)) < 6:
        raise problem("That password is too easy to guess")
    return pw


def fresh():
    """A first password, easy to read out."""
    a = "abcdefghjkmnpqrstuvwxyz23456789"
    return "-".join("".join(secrets.choice(a) for _ in range(5)) for _ in range(4))


# ---- accounts -------------------------------------------------------------------------------------------------

def get(uid):
    return db.one("select * from users where id=?", uid)


def need(uid):
    u = get(uid)
    if not u:
        raise problem("No such user")
    return u


def is_admin(uid):
    u = get(uid) if uid else None
    return bool(u and u["role"] == "admin")


def view(u):
    n = db.one(f"select count(*) c, coalesce(sum(case when status in {UP} then mem_mib end), 0) m, coalesce(sum(disk_gib), 0) d from sandboxes where user_id=?", u["id"])
    last = db.one("select max(seen_at) t from logins where user_id=?", u["id"])["t"]
    return {**{k: u[k] for k in ("id", "name", "role", "created_at", "max_sandboxes", "max_mem_gb", "max_disk_gb")}, "disabled": bool(u["disabled"]), "must_change": bool(u["must_change"]),
            "shared_model": bool(u["shared_model"]), "seen_at": max(u["seen_at"] or 0, last or 0) or None, "sandboxes": n["c"], "mem_gb": round(n["m"] / 1024, 1), "disk_gb": n["d"],
            "keys": [finger(k) for k in json.loads(u["ssh_keys"])]}


def everyone():
    return [view(u) for u in db.q("select * from users order by role, name")]


def add(name, role):
    name = name.strip().lower()
    if not NAME.fullmatch(name) or name in RESERVED:
        raise problem("A name starts with a letter, and has 2 to 32 small letters, digits or . _ -")
    pw = fresh()
    h = hash_pw(pw)
    with _lock:
        if db.one("select 1 from users where name=?", name):
            raise problem("That name is taken")
        uid = db.insert("users", name=name, role=role, pw=h, must_change=1, shared_model=0, epoch=secrets.token_hex(16), created_at=time.time())
    db.event("user", "add user", None, name=name, role=role)
    return {"user": view(get(uid)), "password": pw}


def _last_admin(u):
    if u["role"] == "admin" and not u["disabled"] and not db.one("select 1 from users where role='admin' and disabled=0 and id!=?", u["id"]):
        raise problem("This is the last admin. Make somebody else an admin first")


def change(uid, **kw):
    """Role, limits, or shut out. Returns whether the settings of their sandboxes have to be sent again."""
    with _lock:
        u = need(uid)
        if (kw.get("role") or "admin") != "admin" or kw.get("disabled"):
            _last_admin(u)
        kw = {k: v for k, v in kw.items() if v is not None and v != u[k]}
        if not kw:
            return False
        db.update("users", "id", uid, **kw)
        if {"role", "disabled"} & set(kw):
            sign_out(uid)
    write_keys()
    db.event("user", "change user", None, name=u["name"], **kw)
    return bool({"role", "shared_model", "disabled"} & set(kw))


def set_password(uid, pw, temporary, keep=None):
    u = need(uid)
    h = hash_pw(pw)
    db.update("users", "id", uid, pw=h, must_change=int(temporary))
    forget_first(u["pw"])
    sign_out(uid, keep)
    db.event("user", "reset password" if temporary else "change password", None, name=u["name"])


def first_password():
    try:
        with open(config.SECRET) as f:
            return f.read().strip()
    except FileNotFoundError:
        return ""


def forget_first(old):
    """Deletes the file with the first password as soon as that password is replaced."""
    pw = first_password()
    if pw and right(pw, old):
        os.unlink(config.SECRET)


def reset(uid):
    pw = fresh()
    set_password(uid, pw, True)
    return pw


def remove(uid):
    """The sandboxes must be gone already. What they learned goes to the admin who removes the user."""
    with _lock:
        u, me = need(uid), db.me.get()
        _last_admin(u)
        if u["id"] == me["id"]:
            raise problem("You cannot remove yourself")
        if db.one("select 1 from sandboxes where user_id=?", uid) or db.one("select 1 from snapshots where user_id=?", uid):
            raise problem("This user still has sandboxes or templates")
        for b in db.q("select * from boxes where user_id=?", uid):
            mine = db.one("select id from boxes where user_id=? and name=?", me["id"], b["name"])
            if mine:
                for t in ("knowledge", "views"):
                    db.ex(f"update {t} set box=? where box=?", mine["id"], b["id"])
                db.ex("delete from boxes where id=?", b["id"])
            else:
                db.ex("update boxes set user_id=? where id=?", me["id"], b["id"])
        for t in ("knowledge", "events"):
            db.ex(f"update {t} set user_id=? where user_id=?", me["id"], uid)
        db.ex("delete from views where user_id=?", uid)
        sign_out(uid)
        from . import providers
        for p in providers.of(uid):
            providers.remove(p["id"], uid)
        for r in db.q("select key from settings where key like ?", f"%:{uid}"):
            if r["key"].partition(":")[0] in OWN:
                db.ex("delete from settings where key=?", r["key"])
        for k in ("global", "orchestrator"):
            db.ex("delete from scopes where scope=?", f"{k}:{uid}")
            db.ex("delete from prompt_history where scope=?", f"{k}:{uid}")
        db.ex("update logins set as_user=null where as_user=?", uid)
        db.ex("delete from users where id=?", uid)
    write_keys()
    db.event("user", "remove user", None, name=u["name"])


# ---- sign-in --------------------------------------------------------------------------------------------------

_fails = []      # (time, name)


def _digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def sign_in(name, pw, agent):
    name, now = name.strip().lower()[:64], time.time()
    with _lock:
        _fails[:] = [f for f in _fails if f[0] > now - 300]
        if sum(n == name for _, n in _fails) >= 8 or len(_fails) >= 60:
            raise Refused(429, "Too many tries. Wait five minutes")
        _fails.append((now, name))           # counted before the check, so that many at once do not slip through
    u = db.one("select * from users where name=?", name)
    ok = right(pw[:200], u["pw"] if u else _NOBODY)      # as slow for a name that does not exist
    if not ok or not u or u["disabled"]:
        if len([1 for _, n in _fails if n == name]) == 8:
            db.event("panel", "sign-in blocked", None, name=name, minutes=5)
        raise Refused(401, "Wrong name or password")
    with _lock:
        _fails[:] = [f for f in _fails if f[1] != name]
    token = secrets.token_urlsafe(32)
    db.ex("delete from logins where expires_at<? or seen_at<?", now, now - IDLE)
    db.insert("logins", id=_digest(token), user_id=u["id"], created_at=now, seen_at=now, expires_at=now + LONG, agent=re.sub(r"[^\x20-\x7e]", "", agent)[:200])
    db.update("users", "id", u["id"], seen_at=now)
    db.insert("events", at=now, actor=u["name"], sandbox_id=None, action="sign in", detail="{}", user_id=u["id"])
    return token


def check_again(u, pw):
    """Asks for the password of somebody who is signed in, with the same limit on tries."""
    with _lock:
        now, name = time.time(), "again:" + u["name"]
        if sum(n == name for t, n in _fails if t > now - 300) >= 8:
            raise Refused(429, "Too many tries. Wait five minutes")
        _fails.append((now, name))
    if not right(pw[:200], u["pw"]):
        raise problem("The current password is wrong")
    with _lock:
        _fails[:] = [f for f in _fails if f[1] != name]


def signed_in(token):
    """The user behind a cookie, with the id of this sign-in. None if it is not good any more.
    An admin who looks at the panel as somebody else is that user in every way, with their own account under "admin"."""
    if not token or len(token) > 100:
        return None
    now, h = time.time(), _digest(token)
    r = db.one("select u.*, l.id login, l.seen_at login_seen, l.as_user from logins l join users u on u.id=l.user_id where l.id=? and l.expires_at>? and l.seen_at>? and u.disabled=0", h, now, now - IDLE)
    if r and r["login_seen"] < now - 60:
        db.ex("update logins set seen_at=? where id=?", now, h)
    if r and r["as_user"] and r["role"] == "admin" and not r["must_change"] and (t := get(r["as_user"])):
        return {**t, "must_change": 0, "login": r["login"], "admin": {"id": r["id"], "name": r["name"]}}
    return r


def real(u):
    """The id of the person who is signed in, also while they look at the panel as somebody else."""
    return u["admin"]["id"] if u.get("admin") else u["id"]


def look_as(uid):
    """uid: whom to look as, or None to be yourself again."""
    me = db.me.get()
    who, t = real(me), need(uid) if uid else None
    if uid and (me.get("admin") or uid == who):
        raise problem("Go back to your own account first" if me.get("admin") else "That is you")
    db.ex("update logins set as_user=? where id=?", uid, me["login"])
    if t:       # both can see it in their Activity
        for x in (who, uid):
            db.insert("events", at=time.time(), actor=me["name"], sandbox_id=None, action="view as user", detail=json.dumps({"name": t["name"]}), user_id=x)


def here(uid):
    """True while somebody is signed in anywhere."""
    now = time.time()
    return bool(db.one("select 1 from logins where user_id=? and expires_at>? and seen_at>?", uid, now, now - IDLE))


def logins(uid):
    now = time.time()
    return [{"current": l["id"] == db.me.get()["login"], **{k: l[k] for k in ("created_at", "seen_at", "agent")}} for l in db.q(
        "select * from logins where user_id=? and expires_at>? and seen_at>? order by seen_at desc", uid, now, now - IDLE)]


def sign_out(uid, keep=None):
    """Everywhere, except for one sign-in to keep. The addresses of their chats stop working too."""
    db.ex("delete from logins where user_id=? and id!=?", uid, keep or "")
    db.update("users", "id", uid, epoch=secrets.token_hex(16))
    cut(uid)


def leave(login, uid):
    db.ex("delete from logins where id=?", login)
    if not here(uid):
        sign_out(uid)


# ---- limits ---------------------------------------------------------------------------------------------------

def room(uid, mem=0, new=False, disk=0, skip=None):
    """May this user have one more sandbox, or start one? Admins are only limited by the server."""
    u = get(uid)
    if not u:
        raise problem("That user no longer exists")
    if u["role"] == "admin":
        return
    if u["disabled"]:
        raise problem("This user is turned off")
    all_ = [s for s in db.q("select id, status, mem_mib, disk_gib from sandboxes where user_id=?", uid) if s["id"] != skip]
    if new and len(all_) + 1 > u["max_sandboxes"]:
        raise problem(f"You can have {u['max_sandboxes']} sandboxes. Delete one, or ask an admin for more")
    if new and sum(s["disk_gib"] for s in all_) + disk > u["max_disk_gb"]:
        raise problem(f"Your sandboxes can have {u['max_disk_gb']} GB of disk together")
    if mem and sum(s["mem_mib"] for s in all_ if s["status"] in UP) + mem > u["max_mem_gb"] * 1024:
        raise problem(f"Your running sandboxes can have {u['max_mem_gb']} GB of memory together. Stop or hibernate one first")


def room_for_snapshot(uid):
    u = get(uid)
    if u and u["role"] != "admin" and db.one("select count(*) c from snapshots where user_id=? and hidden=0", uid)["c"] >= 4 * u["max_sandboxes"]:
        raise problem(f"You can keep {4 * u['max_sandboxes']} snapshots and templates. Delete one first")


# ---- SSH keys: a login that can only reach the panel ----------------------------------------------------------

KINDS = ("ssh-ed25519", "ecdsa-sha2-nistp256", "ecdsa-sha2-nistp384", "ecdsa-sha2-nistp521", "ssh-rsa", "sk-ssh-ed25519@openssh.com", "sk-ecdsa-sha2-nistp256@openssh.com")
ONLY = 'restrict,port-forwarding,permitopen="127.0.0.1:8700",permitlisten="127.0.0.1:1",command="/usr/sbin/nologin"'


def clean_key(line):
    """The kind and the key, without the comment: it often names a person and a computer."""
    p = line.split()
    try:
        raw = base64.b64decode(p[1], validate=True)
        n = struct.unpack(">I", raw[:4])[0]
        if p[0] not in KINDS or raw[4:4 + n].decode() != p[0] or not 40 < len(raw) < 2200 or (p[0] == "ssh-rsa" and len(raw) < 270):
            raise ValueError
    except (IndexError, ValueError, struct.error):
        raise problem("That is not a public SSH key. Paste the line from a file such as id_ed25519.pub") from None
    return f"{p[0]} {p[1]}"


def finger(key):
    return "SHA256:" + base64.b64encode(hashlib.sha256(base64.b64decode(key.split()[1])).digest()).decode().rstrip("=")


def set_keys(uid, lines):
    keys = list(dict.fromkeys(clean_key(l) for l in lines))
    if len(keys) > 5:
        raise problem("A user can have up to 5 keys")
    db.update("users", "id", uid, ssh_keys=json.dumps(keys))
    write_keys()
    db.event("user", "change SSH keys", None, name=need(uid)["name"], keys=len(keys))


def write_keys():
    if not os.path.isdir(os.path.dirname(SSH_KEYS)):
        return
    with _lock:
        lines = {f"{ONLY} {k}\n" for u in db.q("select ssh_keys from users where disabled=0") for k in json.loads(u["ssh_keys"])}
        new = f"{SSH_KEYS}.{os.getpid()}"        # a script on the server may write them at the same time
        with open(new, "w") as f:
            f.write("# Written by Thorfinn. Changes made here are lost.\n" + "".join(sorted(lines)))
        os.chmod(new, 0o644)       # sshd reads it as the user; only root can change it
        os.replace(new, SSH_KEYS)


# ---- start ----------------------------------------------------------------------------------------------------

def seal_all():
    """Seals what was saved before there was a key, and leaves no trace of it in the database file."""
    todo = [("users", "id", r["id"], {"pw": seal.close(r["pw"], "password")}) for r in db.q("select id, pw from users") if not r["pw"].startswith(seal.MARK)]
    for r in db.q("select scope, env, model from scopes"):
        new = {k: seal.close(r[k], f"{k} {r['scope']}") for k in ("env", "model") if not r[k].startswith(seal.MARK)}
        todo += [("scopes", "scope", r["scope"], new)] if new else []
    todo += [("settings", "key", r["key"], {"value": seal.close(r["value"], "setting " + r["key"])}) for r in db.q("select * from settings") if db.sealed(r["key"]) and not r["value"].startswith(seal.MARK)]
    if todo:
        with contextlib.closing(db.conn().cursor()) as c:
            c.execute("begin immediate")
            for t, k, x, new in todo:
                db.update(t, k, x, **new)
            c.execute("commit")
        db.ex("vacuum")
        db.ex("pragma wal_checkpoint(truncate)").fetchall()


def setup():
    """Once: the first admin, who also gets everything made before there were users."""
    if "user_id" not in [r["name"] for r in db.q("select name from pragma_table_info('boxes')")]:      # names were unique for all, now for each user
        with contextlib.closing(db.conn().cursor()) as c:
            c.executescript("""begin; alter table boxes rename to boxes_old;
                create table boxes(id integer primary key, user_id integer, name text not null collate nocase, about text not null default '', created_at real, unique(user_id, name));
                insert into boxes(id,name,about,created_at) select id,name,about,created_at from boxes_old; drop table boxes_old; commit;""")
    seal_all()
    if not db.one("select 1 from users"):
        if not first_password():
            raise SystemExit(f"There is no user yet, and no first password in {config.SECRET}")
        db.insert("users", name="admin", role="admin", pw=hash_pw(first_password()), must_change=1, epoch=secrets.token_hex(16), created_at=time.time())
    first = db.one("select * from users where role='admin' order by id limit 1")
    for t in ("sandboxes", "snapshots", "boxes", "knowledge", "views"):
        db.ex(f"update {t} set user_id=? where user_id is null", first["id"])
    db.ex("update events set actor=? where actor='user'", first["name"])
    if first_password() and not first["must_change"] and right(first_password(), first["pw"]):       # it is readable in a file, so ask for a new one
        db.update("users", "id", first["id"], must_change=1)
    old = db.setting("auto_approve")
    if old is not None:
        db.set_setting(f"auto_approve:{first['id']}", old)
        db.ex("delete from settings where key='auto_approve'")
    # Settings were for everybody once. They were made by the first admin, who keeps them.
    for k in OWN[1:]:
        if (v := db.setting(k)) is not None:
            db.set_setting(f"{k}:{first['id']}", v)
            db.ex("delete from settings where key=?", k)
    from . import vms
    for k in ("global", "orchestrator"):
        if db.one("select 1 from scopes where scope=?", k):
            s = vms.scope(k)
            new = f"{k}:{first['id']}"
            db.ex("insert or replace into scopes select ?, prompt, ?, ?, updated_at from scopes where scope=?", new, seal.close(json.dumps(s["env"]), "env " + new), seal.close(json.dumps(s["model"]), "model " + new), k)
            db.ex("delete from scopes where scope=?", k)
            db.ex("update prompt_history set scope=? where scope=?", new, k)
    if not db.setting("front_key"):
        db.set_setting("front_key", secrets.token_hex(32))
    write_keys()


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] != "reset":
        sys.exit(__doc__)
    who = db.one("select * from users where name=?", sys.argv[2])
    if not who:
        sys.exit("No such user. There are: " + ", ".join(u["name"] for u in db.q("select name from users")))
    db.update("users", "id", who["id"], disabled=0)
    print("New password, to be changed at the next sign-in:", reset(who["id"]))
