"""End-to-end test on the server: sudo python3 tests/e2e.py. Creates its own sandboxes (e2e-*) and deletes them."""
import http.client, json, os, sys, threading, time, traceback
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, "/opt/sandbox-panel/backend")
from panel.config import MAIN_IP as MAIN
from admin import ID, NAME, PW
cookie, results, made = "", [], []
OUT = threading.Lock()


def call(m, p, b=None, ok=True, headers=None):
    c = http.client.HTTPConnection("127.0.0.1", 8700, timeout=120)
    c.request(m, p, json.dumps(b) if b is not None else None, {"Content-Type": "application/json", "Host": "localhost:8700", "Cookie": cookie, **(headers or {})})
    r = c.getresponse(); t = r.read().decode()
    if ok and r.status >= 300: raise AssertionError(f"{m} {p}: {r.status} {t[:600]}")
    try: d = json.loads(t)
    except ValueError: d = t
    return d if ok else (r.status, d, r)


def check(name, good, info=""):
    with OUT:
        results.append(bool(good)); print("PASS" if good else "FAIL", name, "" if good and not info else f"[{info}]", flush=True)


def new(name, **kw):
    s = call("POST", "/api/sandboxes", {"name": "e2e-" + name, "mem_mib": 1024, "disk_gib": 10, **kw}); made.append(s["id"]); return s["id"]


def run(sid, cmd, root=False):
    st, r, _ = call("POST", f"/api/exec/{sid}", {"cmd": cmd, "root": root}, ok=False)
    if st != 200:
        _, why, _ = call("POST", f"/api/exec/{sid}", {"cmd": "uptime; journalctl --no-pager -o short-precise -n 25", "root": True}, ok=False)
        raise AssertionError(f"exec: {st} {r}; guest log: {why}")
    return r["code"], r["output"].strip()


def get(sid): return next(s for s in call("GET", "/api/state")["sandboxes"] if s["id"] == sid)
def web(sid, url, extra=""): return run(sid, f"curl -s -m8 -o /dev/null -w '%{{http_code}}' {extra} {url}")[1][-3:]


def t_auth():
    check("wrong host refused", call("GET", "/api/state", ok=False, headers={"Host": "evil.com"})[0] == 403)
    check("other website refused", call("GET", "/api/state", ok=False, headers={"Origin": "http://evil.com"})[0] == 403)
    check("no cookie refused", call("GET", "/api/state", ok=False, headers={"Cookie": ""})[0] == 401)


def t_life():
    t = time.time(); a = new("life"); check("create and boot", get(a)["status"] == "running", f"{time.time()-t:.1f}s")
    run(a, "echo keep > ~/f; (setsid python3 -c \"import time,os\nn=0;k=os.urandom(4).hex()\nwhile 1:\n n+=1;open('/tmp/c','w').write(f'{os.getpid()} {k} {n}');time.sleep(.1)\" >/dev/null 2>&1 </dev/null &)"); time.sleep(1)
    before = run(a, "cat /tmp/c")[1].split()
    t = time.time(); f = call("POST", f"/api/fork/{a}", {"count": 2}); made.extend(x["id"] for x in f); dt = time.time() - t
    ids = [x["id"] for x in f]; now = [run(i, "cat /tmp/c")[1].split() for i in ids]
    check("two memory forks keep the running program", len(before) == 3 and all(n[:2] == before[:2] and int(n[2]) > int(before[2]) for n in now), f"{dt:.1f}s {before} {now}")
    check("tree parent", all(get(i)["parent_id"] == a for i in ids))
    check("fork has own identity", len({run(i, "hostname; cat /etc/machine-id; kb meta instance/id")[1] for i in [a] + ids}) == 3)
    check("fork has network at once", all(web(i, "https://example.com") == "200" for i in ids))
    check("fork clock right", all(abs(int(run(i, "date +%s")[1]) - time.time()) < 2 for i in ids))
    run(ids[0], "echo changed > ~/f"); check("fork disks separate", run(a, "cat ~/f")[1] == "keep" and run(ids[1], "cat ~/f")[1] == "keep")
    call("POST", f"/api/sandboxes/{a}/pause"); check("pause", get(a)["status"] == "paused"); call("POST", f"/api/sandboxes/{a}/resume")
    s = call("POST", f"/api/snapshots/{a}", {"name": "s1"}); saved = run(a, "cat /tmp/c")[1].split(); run(a, "rm ~/f; pkill -f urandom")
    call("POST", f"/api/restore/{a}/{s['id']}"); check("restore brings back disk and program", run(a, "cat ~/f")[1] == "keep" and run(a, "cat /tmp/c")[1].split()[1] == saved[1])
    c1 = int(run(a, "cat /tmp/c")[1].split()[2]); call("POST", f"/api/sandboxes/{a}/hibernate"); check("hibernate", get(a)["status"] == "hibernated")
    t = time.time(); call("POST", f"/api/sandboxes/{a}/start"); c2 = run(a, "cat /tmp/c")[1].split(); check("wake keeps program", c2[1] == saved[1] and int(c2[2]) >= c1, f"{time.time()-t:.1f}s")
    call("POST", f"/api/sandboxes/{a}/stop"); d = call("POST", f"/api/fork/{a}", {"name": "e2e-cold"})[0]; made.append(d["id"])
    check("disk fork of stopped", d["fork_kind"] == "disk" and run(d["id"], "cat ~/f; cat /tmp/c")[1].startswith("keep"))
    call("DELETE", f"/api/sandboxes/{a}"); check("children survive delete", get(ids[0])["parent_id"] is None and run(ids[0], "echo ok")[1] == "ok")


def t_full():
    a = new("full"); run(a, "(setsid python3 -c \"b=bytearray(__import__('os').urandom(1<<20))*700;import time\nwhile 1:\n open('/tmp/full','w').write(str(len(b)));time.sleep(.2)\" >/dev/null 2>&1 </dev/null &)"); time.sleep(4)
    used = int(run(a, "free -m | awk 'NR==2{print $3}'")[1]); pid = run(a, "pgrep -f bytearray | head -1")[1]
    f = call("POST", f"/api/fork/{a}", {"name": "e2e-fullfork"})[0]["id"]; made.append(f); call("POST", f"/api/snapshots/{a}", {"name": "x"})
    check("fork and snapshot with nearly full memory", used > 700 and all(run(i, "pgrep -f bytearray | head -1")[1] == pid and pid for i in (a, f)), f"{used} MB used")


def put(sid, path, body, size=None):
    from urllib.parse import urlencode
    c = http.client.HTTPConnection("127.0.0.1", 8700, timeout=60); c.request("PUT", f"/api/files/{sid}?" + urlencode({"path": path}), body, {"Content-Length": str(size if size is not None else len(body)), "Host": "localhost:8700", "Cookie": cookie})
    r = c.getresponse(); return r.status, json.loads(r.read())


def t_files():
    import hashlib, os, socket
    a = new("files"); big = os.urandom(1 << 20) * 200
    for _ in range(20):
        if run(a, "grep -c do_put /usr/local/lib/sandbox-agent.py")[1] != "0": break
        time.sleep(1)
    time.sleep(2); t = time.time(); st, r = put(a, "big.bin", big); check("200 MB upload", st == 200 and run(a, "sha256sum ~/work/big.bin")[1].split()[0] == hashlib.sha256(big).hexdigest(), f"{time.time()-t:.1f}s")
    odd = "a folder/it's $(id) \u00fc.txt"; put(a, odd, b"one"); st, r = put(a, odd, b"two")
    check("odd names, and nothing is replaced", run(a, "cat ~/work/a*/*id*.txt; stat -c %U ~/work/a*/*")[1] == "twoone" + "\nagent" * 2 or sorted(run(a, "cat ~/work/a*/*.txt")[1]) == sorted("onetwo"), r)
    check("empty file", put(a, "empty", b"")[0] == 200 and run(a, "stat -c %s ~/work/empty")[1] == "0")
    check("cannot leave the work folder", all(put(a, p, b"x")[0] == 400 for p in ("../x", "/etc/x", "a/../../x", "", "a//b", "a\nb")))
    run(a, "ln -s /etc ~/work/etc"); check("links do not reach system files", put(a, "etc/evil", b"x")[0] == 400 and run(a, "ls /etc/evil")[0] != 0)
    k = socket.create_connection(("127.0.0.1", 8700)); k.sendall(f"PUT /api/files/{a}?path=cut HTTP/1.1\r\nHost: localhost:8700\r\nCookie: {cookie}\r\nContent-Length: 1000000\r\n\r\n".encode() + b"x" * 5000); time.sleep(.5); k.close(); time.sleep(1.5)
    check("a cut-off upload leaves nothing", run(a, "ls ~/work | grep -c cut")[1] == "0")
    o = call("POST", "/api/orchestrator", {"name": "e2e-hand"})["id"]; made.append(o)
    call("PUT", f"/api/sandboxes/{a}/owner", {"owner": o}); had = get(a)["owner"]; call("PUT", f"/api/sandboxes/{a}/owner", {"owner": None}); check("hand over and back", had == o and get(a)["owner"] is None)
    check("only to an orchestrator", call("PUT", f"/api/sandboxes/{a}/owner", {"owner": a}, ok=False)[0] == 400 and put(o, "x", b"x")[0] == 400)


def mcp(sid, tool=None, **a):
    b = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call" if tool else "tools/list", "params": {"name": tool, "arguments": a} if tool else {}}).replace("'", "")
    r = json.loads(run(sid, f"curl -s -m 20 -H \"Authorization: Bearer $(cat /run/sandbox/token)\" -d '{b}' http://10.0.0.1:8800/mcp")[1])
    return [t["name"] for t in r["result"]["tools"]] if not tool else (r.get("result") or {}).get("content", [{}])[0].get("text", str(r.get("error")))


def t_know():
    a = new("know1", mem_mib=1024); b = new("know2", mem_mib=1024); own = new("know3", mem_mib=1024, knowledge_scope="own"); c = f"e2e-{a}"
    names = mcp(a); check("agents get knowledge tools only", "add_chain_link" in names and "search_knowledge" in names and not {"create_sandbox", "run_command", "expose_port"} & set(names), str(names))
    check("sandbox tools are refused for agents", "Unknown tool" in mcp(a, "run_command", sandbox_id=b, command="id"))
    mcp(a, "add_knowledge", kind="fact", key=f"port {c}", value="5432, read from the config"); check("one agent finds another's fact", "5432" in mcp(b, "search_knowledge", query=f"port {c}"), "")
    check("a sandbox limited to its own entries does not", "5432" not in mcp(own, "search_knowledge", query=f"port {c}"))
    mcp(a, "add_chain_step", chain=c, id="in", title="Way in", time="2026-03-04T10:00:00Z", lane="Web", entry=True); run(b, f"kb step {c} db 'Database read' time=2026-03-04T10:09:00Z lane=DB certainty=probable")
    run(b, f"kb link {c} in db how='Password in the config' certainty=probable"); d = call("GET", f"/api/chains/{c}")
    check("two agents build one chain", [s["id"] for s in d["steps"]] == ["in", "db"] and d["links"][0]["how"] == "Password in the config" and d["steps"][0]["entry"] is True, str(d)[:500])
    check("bad chain entries are refused", "certainty" in mcp(a, "add_chain_step", chain=c, id="x", title="x", certainty="sure").lower() and "two different" in mcp(a, "add_chain_link", chain=c, from_step="in", to_step="in"))
    n = f"E2E {a}"; bx = call("POST", "/api/boxes", {"name": n, "about": "test"})["id"]
    mcp(a, "add_knowledge", kind="fact", key="boxed", value="one", box=n.lower()); run(b, f"kb --box '{n}' fact boxed2 two"); ks = lambda: {i["key"] for i in call("GET", f"/api/knowledge?box={bx}")}
    check("agents add to a box", ks() == {"boxed", "boxed2"} and n in mcp(a, "list_boxes") and n in run(b, "kb boxes")[1], str(ks())); check("an unknown box is refused by name", "no box called" in mcp(a, "add_knowledge", kind="fact", key="x", value="x", box="nope").lower())
    check("search in one box", "boxed2" in mcp(b, "search_knowledge", box=n) and f"port {c}" not in mcp(b, "search_knowledge", box=n))
    mcp(a, "add_knowledge", kind="fact", key="boxed", value="three"); check("an update keeps the box", "boxed" in ks())
    ids = [i["id"] for i in call("GET", f"/api/knowledge?sandbox_id={a}") if i["kind"] == "step"]; call("POST", "/api/knowledge/move", {"ids": ids, "box": bx}); mcp(a, "add_chain_step", chain=c, id="next", title="Next"); check("a chain stays in its box", f"{c}/next" in ks())
    check("agents cannot add boxes", "Unknown tool" in mcp(a, "add_box", name="x")); call("DELETE", f"/api/boxes/{bx}"); check("deleting a box keeps its entries", "boxed" in {i["key"] for i in call("GET", f"/api/knowledge?sandbox_id={a}&box=0")})
    for _ in range(40):     # the panel brings kb up to date in a new sandbox
        if "--since" in run(a, "kb")[1] and "--since" in run(b, "kb")[1]: break
        time.sleep(1)
    T = f"t-{a}"; found = lambda s, q: {i["key"] for i in json.loads(run(s, f"kb search --json {q}")[1])}
    mcp(a, "add_knowledge", kind="fact", key="tag1", value="alpha", tags=[f"#{T}", "Red Hot"]); run(b, f"kb fact tag2 beta --tag {T},blue"); run(b, f"kb --tag {T} note tag3 'a --kind of text'")
    check("tags from the tool and from kb", found(a, f"--tag {T}") == {"tag1", "tag2", "tag3"} and found(a, f"--tag {T} --tag red-hot") == {"tag1"}, str(found(a, f"--tag {T}")))
    check("kb combines filters", found(a, f"--tag {T} --from e2e-know2 --kind fact --since 1h") == {"tag2"} and found(a, f"--tag {T} --from me") == {"tag1"} and found(a, f"--tag {T} --since 2099-01-01") == set() and found(a, f"alph --tag {T} --box unsorted") == {"tag1"})
    check("the tool combines filters", "tag2" in (r := mcp(a, "search_knowledge", tags=[T], sandbox="e2e-know2", kind="fact", since="1h")) and "tag1" not in r and "tag3" not in r)
    run(b, "kb fact tag2 gamma"); check("an update keeps the tags", "tag2" in found(b, f"gamma --tag {T}")); ids = {i["key"]: i["id"] for i in call("GET", f"/api/knowledge?tag={T}")}
    check("kb changes tags", "changed 1" in run(b, f"kb tag {ids['tag2']} +green -blue")[1] and found(b, f"--tag {T} --tag green") == {"tag2"} and found(b, f"--tag {T} --tag blue") == set())
    check("an agent cannot tag another's entry", "own entries" in mcp(a, "tag_knowledge", ids=[ids["tag2"]], add=["x"]) and "tag2" not in found(b, "--tag x"))
    check("bad tags and options are refused", "not a tag" in mcp(a, "add_knowledge", kind="fact", key="x", value="x", tags=["a;b"]) and run(a, "kb search --nope")[0] != 0 and "Give a time" in run(a, "kb search --since soon")[1])
    check("tags are listed", T in run(a, "kb tags")[1] and T in mcp(a, "list_tags") and T not in mcp(own, "list_tags"))
    call("POST", "/api/knowledge/tag", {"ids": list(ids.values()), "add": ["panel"], "remove": [T]}); F = call("GET", "/api/knowledge/filters")
    check("the panel tags many", {i["key"] for i in call("GET", "/api/knowledge?tag=panel")} >= {"tag1", "tag2", "tag3"} and T not in {t["name"] for t in F["tags"]} and a in {x["id"] for x in F["sandboxes"]})
    mcp(b, "add_chain_step", chain=c + "t", id="one", title="One", tags=[T]); run(b, f"kb step {c}t two Two"); run(b, f"kb link {c}t one two"); L = [x for x in call("GET", f"/api/chains?tag={T}")]
    check("chains keep and filter by tags", [(x["name"], x["steps"], x["links"]) for x in L] == [(c + "t", 2, 1)] and len(call("GET", f"/api/knowledge?tag={T}")) == 3 and c + "t" in run(a, f"kb chains --tag {T}")[1], str(L))
    p = run(a, "cat /etc/sandbox/system-prompt.md")[1]; check("the prompt has the help of kb and every tool", run(a, "kb")[1].strip() in p and not (miss := [x for x in mcp(a) if f"`panel_{x}`" not in p]), "")
    p = run(a, "cat /etc/sandbox/system-prompt.md")[1]; check("agent is told its environment", not (miss := [x for x in (a, "1024 MB", "Outbound", "panel_search_knowledge") if x not in p]), str(miss))
    call("PUT", f"/api/network/policy/{a}", {"default": "deny", "rules": [{"action": "allow", "type": "domain", "value": "example.com", "ports": "443"}]}); time.sleep(5)
    p = run(a, "cat /etc/sandbox/system-prompt.md")[1]; check("new network rules reach the prompt", "blocked except example.com port 443" in p, "")
    for i in call("GET", "/api/knowledge?limit=500"):
        if i["sandbox_id"] in (a, b, own): call("DELETE", f"/api/knowledge/{i['id']}")


def t_orch():
    x, y = (call("POST", "/api/orchestrator", {"name": "e2e-orch"})["id"] for _ in range(2)); made.extend([x, y])
    check("two orchestrators, each with its own name", {get(x)["name"], get(y)["name"]} == {"e2e-orch", "e2e-orch-2"})
    s = json.loads(mcp(x, "create_sandbox", name="e2e-owned", mem_mib=1024))["id"]; made.append(s); u = new("byuser")
    check("an orchestrator owns what it makes", get(s)["owner"] == x); check("it can run commands there", "hi" in mcp(x, "run_command", sandbox_id=s, command="echo hi"))
    check("another cannot control it", all("another orchestrator" in mcp(y, t, sandbox_id=s, **a) for t, a in (("run_command", {"command": "id"}), ("send_task", {"text": "x"}), ("delete_sandbox", {"reason": "x"}), ("expose_port", {"ip": "1.2.3.4", "public_port": 81, "guest_port": 81, "reason": "x"}), ("fork_sandbox", {}))))
    check("both can use the user's sandboxes", all("hi" in mcp(o, "run_command", sandbox_id=u, command="echo hi") for o in (x, y))); check("one cannot control the other", "not a sandbox for work" in mcp(x, "run_command", sandbox_id=y, command="id"))
    mcp(x, "delete_sandbox", sandbox_id=s, reason="test"); p = [a for a in call("GET", "/api/state")["approvals"] if a["status"] == "pending" and a["args"].get("sandbox_id") == s]
    check("a request belongs to the one that asked", len(p) == 1 and p[0]["by_id"] == x)
    for a in p: call("POST", f"/api/approvals/{a['id']}", {"approve": False})
    call("DELETE", f"/api/sandboxes/{x}"); check("its sandboxes stay when it is deleted, open to others", get(s)["owner"] is None and "hi" in mcp(y, "run_command", sandbox_id=s, command="echo hi"))


def t_net():
    A = new("net", policy={"default": "deny", "rules": [{"action": "allow", "type": "domain", "value": "example.com", "ports": "443"}, {"action": "allow", "type": "domain", "value": "*.ubuntu.com", "ports": "80,443"},
                                                        {"action": "allow", "type": "domain", "value": "github.com", "ports": "22"}, {"action": "allow", "type": "ip", "value": "1.1.1.1", "ports": "443"}]})
    check("allowed domain", web(A, "https://example.com") == "200"); check("blocked domain", web(A, "https://example.org") == "000")
    check("allowed site, wrong port", web(A, "http://example.com") == "000"); check("wildcard", web(A, "http://archive.ubuntu.com/ubuntu/") != "000")
    check("allowed IP", web(A, "https://1.1.1.1/", "-k") in ("200", "301", "302"))
    check("blocked IP", web(A, "https://9.9.9.9/", "-k") == "000" and run(A, "timeout 4 bash -c '</dev/tcp/9.9.9.9/853'")[0] != 0)
    check("fake site name to other IP blocked", web(A, "https://example.org", "-k --resolve example.org:443:9.9.9.9") == "000")
    check("domain rule on a non-web port", run(A, "timeout 6 bash -c 'exec 3<>/dev/tcp/github.com/22; head -c3 <&3'")[1].endswith("SSH"))
    check("DNS leak blocked", "REFUSED" in run(A, "dig +time=2 +tries=1 x.evil.net @8.8.8.8")[1])
    B = new("open"); pb = run(B, "ip -4 -o addr show eth0")[1]
    check("open sandbox reaches internet", web(B, "https://example.org") == "200")
    host = run(B, f"for p in 22 8700; do timeout 2 bash -c \"</dev/tcp/{MAIN}/$p\" 2>/dev/null && echo open$p; done; for a in 10.98.0.1 10.0.0.1; do for p in 22 8700 111; do timeout 2 bash -c \"</dev/tcp/$a/$p\" 2>/dev/null && echo open$a$p; done; done; for i in 0 1 2 3 4 5 6 7; do timeout 1 bash -c \"</dev/tcp/10.99.0.$((i*4+2))/22\" 2>/dev/null && echo peer; ping -c1 -W1 10.99.0.$((i*4+2)) >/dev/null && echo ping$i; done; echo end")[1]
    check("host and other sandboxes unreachable", host == "end", host)
    call("PUT", f"/api/network/policy/{B}", {"default": "allow", "rules": [{"action": "deny", "type": "domain", "value": "example.org"}, {"action": "deny", "type": "ip", "value": "1.0.0.1/32"}]})
    time.sleep(1.2); check("deny rule applied live", web(B, "https://example.org") == "000" and web(B, "https://example.com") == "200" and web(B, "https://1.0.0.1", "-k") == "000")
    check("blocked list recorded", any(x["host"] == "example.org" and x["verdict"] == "blocked" for x in call("GET", f"/api/network/{A}/seen")))


def t_meta():
    a = new("meta", prompt="PROMPT-ONE", env={"API_TOKEN": "secret-one"}); check("prompt and key at start", "PROMPT-ONE" in run(a, "cat /etc/sandbox/system-prompt.md")[1] and run(a, "echo $API_TOKEN")[1] == "secret-one")
    call("PUT", f"/api/scopes/sandbox:{a}", {"prompt": "PROMPT-TWO", "env": {"API_TOKEN": "secret-two"}}); time.sleep(3.5)
    check("live prompt and key change", "PROMPT-TWO" in run(a, "cat /etc/sandbox/system-prompt.md")[1] and run(a, "echo $API_TOKEN")[1] == "secret-two")
    imds = "T=$(curl -s -X PUT http://169.254.169.254/latest/api/token -H 'X-metadata-token-ttl-seconds: 60'); curl -s -H \"X-metadata-token: $T\" http://169.254.169.254/"
    check("plain IMDS works", "PROMPT-TWO" in run(a, imds + "prompt")[1]); check("IMDS needs a session token", "PROMPT" not in run(a, "curl -s http://169.254.169.254/prompt")[1])
    check("keys masked in the panel", "secret-two" not in json.dumps(call("GET", f"/api/scopes/sandbox:{a}")))
    run(a, "kb fact color blue; kb state phase testing; echo long text | kb note report"); k = call("GET", f"/api/knowledge?sandbox_id={a}"); check("sandbox pushes knowledge", len(k) == 3 and any(x["value"] == "blue" for x in k))
    check("kb replaces sbx", run(a, "command -v sbx")[0] != 0 and run(a, "kb meta instance/name")[1] == "e2e-" + "meta" and run(a, "kb meta nope")[0] == 1, run(a, "kb meta instance/name")[1])
    b = new("other", knowledge_scope="tree"); tok = run(a, "kb meta endpoint/token")[1]
    check("scope: other tree cannot read", "blue" not in run(b, "kb search color")[1])
    check("stolen token refused", run(b, f"curl -s -o /dev/null -w '%{{http_code}}' -H 'Authorization: Bearer {tok}' http://10.0.0.1:8800/v1/knowledge")[1] == "401")
    check("tools closed without the token", run(a, "curl -s -o /dev/null -w '%{http_code}' -X POST -d '{}' -H 'Authorization: Bearer wrong' http://10.0.0.1:8800/mcp")[1] == "401")
    f = call("POST", f"/api/fork/{a}", {"prompt": "PROMPT-FORK"})[0]["id"]; made.append(f)
    check("fork prompt", "PROMPT-FORK" in run(f, "cat /etc/sandbox/system-prompt.md")[1]); check("fork has own token and reads its family", run(f, "kb meta endpoint/token")[1] != tok and "blue" in run(f, "kb search color")[1])
    for _ in range(30):
        c, o = run(a, "systemctl is-active opencode", True)
        if o == "active": break
        time.sleep(1)
    check("opencode server running", o == "active", o if o == "active" else run(a, "journalctl -u opencode -n 5 --no-pager -o cat", True)[1])


def t_github():
    """Against the real GitHub, with a token that it refuses: then public repos come without it. tests/github.py has the rest."""
    from panel import db, vms
    tok = "github_pat_" + "e2e0" * 15; clone = "cd ~/work && rm -rf r && GIT_TERMINAL_PROMPT=0 timeout 60 git clone -q --depth 1 https://github.com/%s r 2>&1"
    code = "curl -s -m20 -o /dev/null -w '%{http_code}' -u x:$(cat /run/sandbox/token) 'http://10.0.0.1:8800/github/octocat/Hello-World/info/refs?service=git-upload-pack'"
    a = new("github"); check("no token: git goes to GitHub itself", run(a, "test -e /run/sandbox/gitconfig")[0] and run(a, clone % "octocat/Hello-World")[0] == 0 and run(a, code)[1] == "403")
    db.set_setting(f"github:{ID}", {"token": tok, "login": "e2e", "expires": ""}); vms.push_metadata(uid=ID); time.sleep(4)
    check("git is set up while it runs", "10.0.0.1:8800/github" in run(a, "git config --get-regexp insteadof")[1])
    r = run(a, clone % "octocat/Hello-World" + " && ls r"); check("clone through the panel", r[0] == 0 and "README" in r[1], r[1] if r[0] else ""); check("it really went that way", run(a, code)[1] == "200")
    r = run(a, clone % "octocat/no-such-repo-e2e"); check("a refusal says why", r[0] and "may have expired" in r[1], r[1]); check("seen in Settings too", call("GET", "/api/github")["refused"])
    r = run(a, "cd ~/work/ && rm -rf r && git clone -q https://github.com/octocat/Hello-World r && cd r && git remote get-url --push origin"); check("a push goes to GitHub itself", r[1].endswith("https://github.com/octocat/Hello-World"), r[1])
    check("the token is nowhere in the sandbox", run(a, f"grep -rlsI {tok[:20]} /run /etc /home /tmp | grep -v '^/proc'", True)[1] == "" and tok not in run(a, "kb meta ''; cat /run/sandbox/metadata.json")[1])
    f = call("POST", f"/api/fork/{a}", {})[0]["id"]; made.append(f); r = run(f, clone % "octocat/Hello-World"); check("a fork uses its own identity", r[0] == 0, r[1])
    call("PUT", f"/api/network/policy/{a}", {"default": "allow", "rules": [{"action": "deny", "type": "domain", "value": "github.com"}]}); time.sleep(1.5)
    r = run(a, clone % "octocat/Hello-World"); check("network rules hold", r[0] and "network rules" in r[1], r[1])
    call("PUT", "/api/github", {"token": ""}); time.sleep(4); check("removed: the sandbox is as before", run(f, "git config --get-regexp insteadof")[1] == "" and run(f, clone % "octocat/Hello-World")[0] == 0 and run(f, code)[1] == "403")


if __name__ == "__main__":
    st, _, r = call("POST", "/api/login", {"name": NAME, "password": PW}, ok=False); cookie = r.getheader("Set-Cookie").split(";")[0]
    only = sys.argv[1:]; groups = [g for g in (t_auth, t_life, t_full, t_net, t_meta, t_know, t_files, t_orch, t_github) if not only or g.__name__[2:] in only]
    def go(g):
        try: g()
        except Exception as e: check(g.__name__ + " crashed", False, traceback.format_exc(limit=3)[-900:])
    try:
        with ThreadPoolExecutor(7) as p: list(p.map(go, groups))
    finally:
        for s in call("GET", "/api/state")["sandboxes"]:
            if s["id"] in made: call("DELETE", f"/api/sandboxes/{s['id']}", ok=False)
        for i in call("GET", "/api/knowledge?limit=500"):
            if i["sandbox_id"] in made: call("DELETE", f"/api/knowledge/{i['id']}")
    print(f"{sum(results)}/{len(results)} passed"); sys.exit(not all(results))
