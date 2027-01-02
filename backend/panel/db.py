import contextvars, json, os, sqlite3, threading, time
from . import config, seal

SCHEMA = """
create table if not exists sandboxes(
  id text primary key, n integer unique, name text not null, role text not null default 'sandbox', status text not null,
  parent_id text, parent_snapshot text, fork_kind text, generation text not null, token text not null, oc_password text not null,
  vcpus integer not null, mem_mib integer not null, disk_gib integer not null, tags text not null default '[]',
  policy text not null, knowledge_scope text not null default 'tree', session_id text, task text, task_state text,
  template text, expires_at real, error text, created_at real not null, started_at real, created_by text not null default 'user');
create table if not exists snapshots(
  id text primary key, sandbox_id text not null, name text not null, has_memory integer not null, vcpus integer, mem_mib integer,
  disk_gib integer, session_id text, is_template integer not null default 0, hidden integer not null default 0, created_at real not null);
create table if not exists scopes(scope text primary key, prompt text not null default '', env text not null default '{}', model text not null default '{}', updated_at real);
create table if not exists prompt_history(id integer primary key, scope text, prompt text, created_at real);
create table if not exists knowledge(
  id integer primary key, sandbox_id text, sandbox_name text, root_id text, kind text, key text, value text, created_at real, updated_at real, unique(sandbox_id,kind,key));
create virtual table if not exists knowledge_fts using fts5(key, value, content='knowledge', content_rowid='id');
create trigger if not exists k_ai after insert on knowledge begin insert into knowledge_fts(rowid,key,value) values(new.id,new.key,new.value); end;
create trigger if not exists k_ad after delete on knowledge begin insert into knowledge_fts(knowledge_fts,rowid,key,value) values('delete',old.id,old.key,old.value); end;
create trigger if not exists k_au after update on knowledge begin
  insert into knowledge_fts(knowledge_fts,rowid,key,value) values('delete',old.id,old.key,old.value); insert into knowledge_fts(rowid,key,value) values(new.id,new.key,new.value); end;
create table if not exists events(id integer primary key, at real, actor text, sandbox_id text, action text, detail text);
create index if not exists events_sb on events(sandbox_id, id);
create table if not exists approvals(id integer primary key, created_at real, action text, args text, reason text, status text not null default 'pending', result text, decided_at real);
create table if not exists ips(addr text primary key, note text not null default '');
create table if not exists exposures(id integer primary key, sandbox_id text not null, ip text not null, proto text not null, public_port integer, guest_port integer, sources text not null default '[]', created_at real);
create table if not exists net_seen(sandbox_id text, host text, port integer, verdict text, hits integer, last real, primary key(sandbox_id,host,port,verdict));
create table if not exists dnsmap(sandbox_id text, domain text, ip text, expires real, primary key(sandbox_id,domain,ip));
create table if not exists boxes(id integer primary key, name text not null unique collate nocase, about text not null default '', created_at real);
create table if not exists alerts(sandbox_id text primary key, on_ integer not null default 0, chat text not null default '', chat_name text not null default '', every integer not null default 30,
  about text not null default '', quiet integer not null default 1, session_id text, sent integer not null default 0, next_at real, last_at real, last_text text not null default '', error text);
create table if not exists tasks(sandbox_id text primary key, name text not null, by_id text not null, session text, at real not null, told text);
create table if not exists inbox(id integer primary key, to_id text not null, session text, from_id text, text text not null, created_at real not null, sent_at real);
create table if not exists views(id integer primary key, title text, question text, body text, updated_at real);
create table if not exists settings(key text primary key, value text);
create table if not exists users(id integer primary key autoincrement, name text not null unique, role text not null check(role in ('admin','user')), pw text not null, must_change integer not null default 0,
  disabled integer not null default 0, shared_model integer not null default 1, max_sandboxes integer not null default 5, max_mem_gb integer not null default 8, max_disk_gb integer not null default 100,
  ssh_keys text not null default '[]', epoch text not null, created_at real, seen_at real);
create table if not exists logins(id text primary key, user_id integer not null, created_at real not null, seen_at real not null, expires_at real not null, agent text not null default '');
"""
SEALED = {"classifier", "telegram", "front_key", "providers", "github"}      # settings that hold a key or token. Those of one user are called name:user
sealed = lambda key: key.partition(":")[0] in SEALED
_local = threading.local()
me = contextvars.ContextVar("me", default=None)     # who made the web request that is being answered


def conn():
    c = getattr(_local, "c", None)
    if c is None:
        c = _local.c = sqlite3.connect(config.DB, timeout=20, isolation_level=None)
        c.row_factory = sqlite3.Row
        c.execute("pragma journal_mode=wal")
        c.execute("pragma synchronous=normal")
        c.execute("pragma secure_delete=on")      # nothing of a replaced secret stays in the file
    return c


def init():
    os.makedirs(config.DATA, mode=0o711, exist_ok=True)
    old = os.umask(0o077)
    conn().executescript(SCHEMA)
    # owner: the orchestrator a sandbox belongs to. task_by, by_id: the orchestrator that asked.
    for t, c in (("sandboxes", "owner"), ("sandboxes", "task_by"), ("approvals", "by_id"), ("knowledge", "box"), ("views", "box"), ("knowledge", "tags"), ("alerts", "pending")):
        if c not in [r[1] for r in conn().execute(f"pragma table_info({t})")]:
            conn().execute(f"alter table {t} add column {c} {'integer' if c == 'box' else 'text'}")
    if "as_user" not in [r[1] for r in conn().execute("pragma table_info(logins)")]:      # the user that an admin looks at the panel as
        conn().execute("alter table logins add column as_user integer")
    for t in ("sandboxes", "snapshots", "knowledge", "views", "events"):      # whose it is. For boxes, see users.setup
        if "user_id" not in [r[1] for r in conn().execute(f"pragma table_info({t})")]:
            conn().execute(f"alter table {t} add column user_id integer")
    os.umask(old)
    os.chmod(config.DB, 0o600)


def uid():
    """Limits a search to whoever is asking, admins too: they look at the things of somebody else as that user. None outside of a web request."""
    u = me.get()
    return u and u["id"]


def admin():
    u = me.get()
    return bool(u and u["role"] == "admin")


def q(sql, *a):
    return [dict(r) for r in conn().execute(sql, a).fetchall()]


def one(sql, *a):
    r = conn().execute(sql, a).fetchone()
    return dict(r) if r else None


def ex(sql, *a):
    return conn().execute(sql, a)


def insert(table, **kw):
    return ex(f"insert into {table}({','.join(kw)}) values({','.join('?' * len(kw))})", *kw.values()).lastrowid


def update(table, key, val, **kw):
    ex(f"update {table} set {','.join(k + '=?' for k in kw)} where {key}=?", *kw.values(), val)


def event(actor, action, sandbox_id=None, /, **detail):
    u, s = me.get(), one("select user_id from sandboxes where id=?", sandbox_id) if sandbox_id else None
    insert("events", at=time.time(), actor=(f"{u['admin']['name']} as {u['name']}" if u.get("admin") else u["name"]) if u and actor == "user" else actor, sandbox_id=sandbox_id, action=action, detail=json.dumps(detail), user_id=s["user_id"] if s else u and u["id"])


def setting(key, default=None):
    r = one("select value from settings where key=?", key)
    return json.loads(seal.open_(r["value"], "setting " + key) if sealed(key) else r["value"]) if r else default


def set_setting(key, value):
    ex("insert into settings values(?,?) on conflict(key) do update set value=excluded.value", key, seal.close(json.dumps(value), "setting " + key) if sealed(key) else json.dumps(value))
