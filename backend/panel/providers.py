"""Model providers, any number of them. Their keys stay on the server: sandboxes call them through the panel.

A shared model is written provider/model, such as acme/large-2. The part before the first slash is the provider's id."""
import re, time
import httpx
from . import db

KEEP = 600
_lists = {}     # id -> (time, sealed state of the provider, models, error)


def problem(text):
    from .vms import Problem
    return Problem(text)


def every():
    return db.setting("providers") or []


def get(pid):
    return next((p for p in every() if p["id"] == pid), None)


def need(pid):
    p = get(pid)
    if not p:
        raise problem("No such provider")
    return p


def resolve(ref):
    """Address, key and the provider's own name for a model. Empty if there is none."""
    pid, _, name = (ref or "").partition("/")
    p = get(pid)
    if not p or not name:       # typed without a provider: the first one is meant
        p, name = next(iter(every()), None), ref
    return {"ref": f"{p['id']}/{name}", "name": name, "provider": p["name"], "base_url": p["base_url"], "api_key": p["api_key"]} if p and name else {}


def shared(ref=None, orchestrator=False):
    """The model set for everybody, or another one of the shared ones."""
    from . import vms
    return resolve(ref or (orchestrator and vms.scope("orchestrator")["model"].get("name")) or vms.scope("global")["model"].get("name"))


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


def offer():
    """Every shared model, as provider/model."""
    from concurrent.futures import ThreadPoolExecutor
    from . import vms
    ps, out, failed, limits = every(), [], {}, {}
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
    new = {**{k: v for k, v in old.items() if k.partition("/")[0] in failed}, **limits}        # what a silent provider had stays known
    if new != old:
        db.set_setting("model_limits", new)
        import threading
        threading.Thread(target=vms.push_metadata, daemon=True).start()
    return out, failed


def _check(name, base_url, api_key, names):
    name, base_url = name.strip(), base_url.strip().rstrip("/")
    if not name:
        raise problem("Give the provider a name")
    if not re.fullmatch(r"https://[^\s/@?#]+(/[^\s@?#]*)?|http://127\.0\.0\.1:\d+(/[^\s@?#]*)?", base_url):
        raise problem("The address must start with https:// (or http://127.0.0.1: for a model on this server)")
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


def add(name, base_url, api_key, names):
    d = _check(name, base_url, api_key, names)
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:24] or "provider"
    ps, pid, n = every(), slug, 1
    while any(p["id"] == pid for p in ps):
        n += 1
        pid = f"{slug}-{n}"
    db.set_setting("providers", ps + [{"id": pid, **d}])
    db.event("user", "add model provider", None, name=d["name"])
    return pid


def change(pid, name, base_url, api_key, names):
    """A key goes only to the address it was given for, so a new address needs the key again."""
    p = need(pid)
    if api_key is None:
        if base_url.strip().rstrip("/") != p["base_url"] and p["api_key"]:
            raise problem("Enter the key again to use another address")
        api_key = p["api_key"]
    d = _check(name, base_url, api_key, names)
    db.set_setting("providers", [{"id": pid, **d} if x["id"] == pid else x for x in every()])
    db.event("user", "change model provider", None, name=d["name"])


def remove(pid):
    """Whoever used one of its models falls back to the default, and the default has to be chosen again."""
    from . import vms
    p = need(pid)
    db.set_setting("providers", [x for x in every() if x["id"] != pid])
    _lists.pop(pid, None)
    for r in db.q("select scope from scopes"):
        m = vms.scope(r["scope"])["model"]
        if m.get("name", "").startswith(pid + "/") and not m.get("base_url"):
            vms.set_scope(r["scope"], model={k: v for k, v in m.items() if k != "name"}, push=False)
    c = db.setting("classifier") or {}
    if c.get("model", "").startswith(pid + "/"):
        db.set_setting("classifier", {**c, "model": ""})
    db.set_setting("model_limits", {k: v for k, v in (db.setting("model_limits") or {}).items() if not k.startswith(pid + "/")})
    db.event("user", "remove model provider", None, name=p["name"])


def setup():
    """Once: the single provider from before becomes the first of the list."""
    from . import vms
    if db.setting("providers") is not None:
        return
    g = vms.scope("global")["model"]
    if not g.get("base_url"):
        return db.set_setting("providers", [])
    name = g.get("provider") or g["base_url"].split("//")[-1].split("/")[0]
    pid = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:24] or "provider"
    full = lambda n: f"{pid}/{n}" if n else ""
    db.set_setting("providers", [{"id": pid, "name": name, "base_url": g["base_url"].rstrip("/"), "api_key": g.get("api_key", ""), "models": []}])
    for r in db.q("select scope from scopes"):
        m = vms.scope(r["scope"])["model"]
        if r["scope"] in ("global", "orchestrator"):
            vms.set_scope(r["scope"], model={"name": full(m.get("name"))}, push=False)
        elif m.get("name") and not m.get("base_url") and not m.get("api_key"):
            vms.set_scope(r["scope"], model={"name": full(m["name"])}, push=False)
    c = db.setting("classifier")
    if c and c.get("model"):
        db.set_setting("classifier", {**c, "model": full(c["model"])})
    db.set_setting("model_limits", {full(k): v for k, v in (db.setting("model_limits") or {}).items()})
