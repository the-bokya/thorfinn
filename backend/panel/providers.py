"""Model providers, any number of them. Their keys stay on the server: sandboxes call them through the panel.

A model is written provider/model, such as acme/large-2. The part before the first slash is the provider's id.
A provider belongs to the user who added it. Users with "shared_model" can also use those of the admins, without seeing their keys."""
import ipaddress, re, socket, time, urllib.parse
import httpx
from . import db, users

KEEP = 600
_lists = {}     # id -> (time, sealed state of the provider, models, error)


def problem(text):
    from .vms import Problem
    return Problem(text)


def every():
    return db.setting("providers") or []


def of(uid):
    return [p for p in every() if p["user_id"] == uid]


def usable(uid):
    """The providers that this user's agents may call: their own first, then what admins share with them."""
    u = users.get(uid)
    if not u or u["disabled"]:
        return []
    mine = [p for p in of(uid) if u["role"] == "admin" or p["base_url"].startswith("https://")]      # a model on the server itself is for admins
    return mine + ([p for p in every() if p["user_id"] != uid and users.is_admin(p["user_id"])] if u["shared_model"] else [])


def get(pid):
    return next((p for p in every() if p["id"] == pid), None)


def need(pid, uid):
    p = get(pid)
    if not p or p["user_id"] != uid:
        raise problem("No such provider")
    return p


def resolve(ref, uid):
    """Address, key and the provider's own name for a model. Empty if there is none."""
    pid, _, name = (ref or "").partition("/")
    ps = usable(uid)
    p = next((x for x in ps if x["id"] == pid), None)
    if not p and get(pid):
        return {}               # somebody else's
    if not p or not name:       # typed without a provider: the first one is meant
        p, name = next(iter(ps), None), ref
    return {"ref": f"{p['id']}/{name}", "name": name, "provider": p["name"], "base_url": p["base_url"], "api_key": p["api_key"]} if p and name else {}


def shared(uid, ref=None, orchestrator=False):
    """The model that this user chose in Settings, or another one they may use. Without a choice of theirs, what the admin who shares models chose."""
    from . import vms
    chosen = lambda who: (orchestrator and vms.scope(f"orchestrator:{who}")["model"].get("name")) or vms.scope(f"global:{who}")["model"].get("name")
    if ref := ref or chosen(uid):
        return resolve(ref, uid)
    return next((m for p in usable(uid) if p["user_id"] != uid and (m := resolve(chosen(p["user_id"]), uid))), {})


def head(p):
    return {"Authorization": "Bearer " + p["api_key"]} if p.get("api_key") else {}


def fetch(base_url, api_key):
    r = httpx.get(base_url.rstrip("/") + "/models", headers=head({"api_key": api_key}), timeout=15)
    r.raise_for_status()
    num = lambda x: x if isinstance(x, (int, float)) and not isinstance(x, bool) else None
    price = lambda x, k: num((x.get("pricing") if isinstance(x.get("pricing"), dict) else {}).get(k))
    return sorted(({"id": str(x["id"])[:200], "input": price(x, "input_per_m"), "output": price(x, "output_per_m"),
                    "context": num(x.get("context_length")), "max_output": num(x.get("max_output_tokens"))} for x in r.json()["data"][:2000]), key=lambda x: x["id"])


def models(p):
    """What a provider offers, asked at most every ten minutes, and the ones typed by hand. With the reason if the list did not come."""
    hit = _lists.get(p["id"])
    if not hit or hit[0] < time.time() - (KEEP if not hit[3] else 60) or hit[1] != (p["base_url"], p["api_key"]):
        try:
            got, err = fetch(p["base_url"], p["api_key"]), None
        except httpx.HTTPStatusError as e:
            got, err = hit[2] if hit else [], f"It answered {e.response.status_code}"
        except Exception as e:
            got, err = hit[2] if hit else [], f"It cannot be reached ({type(e).__name__})"
        hit = _lists[p["id"]] = (time.time(), (p["base_url"], p["api_key"]), got, err)
    known = {m["id"] for m in hit[2]}
    return hit[2] + [{"id": n, "input": None, "output": None, "context": None, "max_output": None} for n in p["models"] if n not in known], hit[3]


def offer(uid):
    """Every model this user can choose, as provider/model."""
    from concurrent.futures import ThreadPoolExecutor
    from . import vms
    ps, out, failed, limits = usable(uid), [], {}, {}
    if ps:
        with ThreadPoolExecutor(8) as ex:
            for p, (ms, err) in zip(ps, ex.map(models, ps)):
                if err and not p["models"]:
                    failed[p["id"]] = err
                for m in ms:
                    ref = f"{p['id']}/{m['id']}"
                    out.append({"id": ref, "name": m["id"], "provider": p["name"], "input": m["input"], "output": m["output"]})
                    limits[ref] = [m["context"], m["max_output"]] if m["context"] and m["max_output"] else None
    old = db.setting("model_limits") or {}
    asked = {p["id"] for p in ps} - set(failed)
    new = {**{k: v for k, v in old.items() if k.partition("/")[0] not in asked}, **limits}        # what a silent provider had stays known
    if new != old:
        db.set_setting("model_limits", new)
        import threading
        threading.Thread(target=vms.push_metadata, daemon=True).start()
    return out, failed


def limits(uid):
    ids = {p["id"] for p in usable(uid)}
    return {k: v for k, v in (db.setting("model_limits") or {}).items() if k.partition("/")[0] in ids}


def outside(url):
    """Users may not make the server call itself or its own network."""
    try:
        u = urllib.parse.urlsplit(url)
        found = {ipaddress.ip_address(a[4][0]) for a in socket.getaddrinfo(u.hostname, u.port or 443, type=socket.SOCK_STREAM)}
    except (OSError, ValueError):
        raise problem("That address cannot be found") from None
    if u.scheme != "https" or not found or not all(a.is_global for a in found):
        raise problem("The address must start with https:// and be on the internet")


def _check(name, base_url, api_key, names, uid):
    name, base_url = name.strip(), base_url.strip().rstrip("/")
    if not name:
        raise problem("Give the provider a name")
    if not re.fullmatch(r"https://[^\s/@?#]+(/[^\s@?#]*)?|http://127\.0\.0\.1:\d+(/[^\s@?#]*)?", base_url):
        raise problem("The address must start with https:// (or http://127.0.0.1: for a model on this server)")
    if not users.is_admin(uid):
        outside(base_url)
    if not api_key.isascii() or any(c.isspace() for c in api_key):
        raise problem("That does not look like an API key")
    try:
        fetch(base_url, api_key)
    except httpx.HTTPStatusError as e:
        if e.response.status_code in (401, 403):
            raise problem("The provider does not accept this key") from None
    except Exception:
        pass        # some have no list of models. Their models can be typed in
    return {"name": name, "base_url": base_url, "api_key": api_key, "models": list(dict.fromkeys(n.strip() for n in names if n.strip()))}


def add(uid, name, base_url, api_key, names):
    if len(of(uid)) >= 20:
        raise problem("You can have up to 20 providers")
    d = _check(name, base_url, api_key, names, uid)
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:24] or "provider"
    ps, pid, n = every(), slug, 1
    while any(p["id"] == pid for p in ps):
        n += 1
        pid = f"{slug}-{n}"
    db.set_setting("providers", ps + [{"id": pid, "user_id": uid, **d}])
    db.event("user", "add model provider", None, name=d["name"])
    return pid


def change(uid, pid, name, base_url, api_key, names):
    """A key goes only to the address it was given for, so a new address needs the key again."""
    p = need(pid, uid)
    if api_key is None:
        if base_url.strip().rstrip("/") != p["base_url"] and p["api_key"]:
            raise problem("Enter the key again to use another address")
        api_key = p["api_key"]
    d = _check(name, base_url, api_key, names, uid)
    db.set_setting("providers", [{"id": pid, "user_id": uid, **d} if x["id"] == pid else x for x in every()])
    db.event("user", "change model provider", None, name=d["name"])


def remove(pid, uid):
    """Whoever used one of its models falls back to the default, and the default has to be chosen again."""
    from . import vms
    p = need(pid, uid)
    db.set_setting("providers", [x for x in every() if x["id"] != pid])
    _lists.pop(pid, None)
    for r in db.q("select scope from scopes"):
        m = vms.scope(r["scope"])["model"]
        if m.get("name", "").startswith(pid + "/") and not m.get("base_url"):
            vms.set_scope(r["scope"], model={k: v for k, v in m.items() if k != "name"}, push=False)
    for r in db.q("select key from settings where key like 'classifier:%'"):
        c = db.setting(r["key"]) or {}
        if c.get("model", "").startswith(pid + "/"):
            db.set_setting(r["key"], {**c, "model": ""})
    db.set_setting("model_limits", {k: v for k, v in (db.setting("model_limits") or {}).items() if not k.startswith(pid + "/")})
    db.event("user", "remove model provider", None, name=p["name"])


def setup():
    """Once: the single provider from before becomes the first of the list."""
    from . import vms
    first = db.one("select id from users where role='admin' order by id limit 1")["id"]
    if (ps := db.setting("providers")) is not None:
        if any("user_id" not in p for p in ps):
            db.set_setting("providers", [{"user_id": first, **p} for p in ps])
        return
    g = vms.scope(f"global:{first}")["model"]
    if not g.get("base_url"):
        return db.set_setting("providers", [])
    name = g.get("provider") or g["base_url"].split("//")[-1].split("/")[0]
    pid = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:24] or "provider"
    full = lambda n: f"{pid}/{n}" if n else ""
    db.set_setting("providers", [{"id": pid, "user_id": first, "name": name, "base_url": g["base_url"].rstrip("/"), "api_key": g.get("api_key", ""), "models": []}])
    for r in db.q("select scope from scopes"):
        m = vms.scope(r["scope"])["model"]
        if r["scope"].partition(":")[0] in ("global", "orchestrator"):
            vms.set_scope(r["scope"], model={"name": full(m.get("name"))}, push=False)
        elif m.get("name") and not m.get("base_url") and not m.get("api_key"):
            vms.set_scope(r["scope"], model={"name": full(m["name"])}, push=False)
    c = db.setting(f"classifier:{first}")
    if c and c.get("model"):
        db.set_setting(f"classifier:{first}", {**c, "model": full(c["model"])})
    db.set_setting("model_limits", {full(k): v for k, v in (db.setting("model_limits") or {}).items()})
