"""A scripted stand-in for an OpenAI-compatible model. The last user message says what to do:
SHELL <command> | TOOL <name> <json> | TOOLS | PROMPT. Runs inside the sandbox under test."""
import json, re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def txt(c): return c if isinstance(c, str) else "".join(p.get("text", "") for p in c or [])


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass

    def do_POST(self):
        b = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        ms, call, out = b["messages"], None, "ok"
        user = next((txt(m["content"]) for m in reversed(ms) if m["role"] == "user"), "")
        names = [t["function"]["name"] for t in b.get("tools") or []]
        m = re.search(r"(SHELL|TOOL|TOOLS|PROMPT|KEY)\b ?(.*)", user, re.S)
        if ms[-1]["role"] == "tool": out = "RESULT " + txt(ms[-1]["content"])[:3000]
        elif m and names:
            if m[1] == "TOOLS": out = "TOOLS=" + ",".join(names)
            elif m[1] == "PROMPT": out = "SYSTEM=" + " ".join(txt(x["content"]) for x in ms if x["role"] == "system")[-6000:]
            elif m[1] == "KEY": out = "AUTH=" + self.headers.get("Authorization", "")
            elif m[1] == "SHELL": call = ("shell" if "shell" in names else "bash", {"command": m[2].strip(), "description": "test"})
            else: n, _, a = m[2].partition(" "); call = (n, json.loads(a or "{}"))
        d = {"role": "assistant", "content": out} if not call else {"role": "assistant", "tool_calls": [{"index": 0, "id": f"call_{len(ms)}", "type": "function", "function": {"name": call[0], "arguments": json.dumps(call[1])}}]}
        ch = lambda d, f: {"id": "x", "object": "chat.completion.chunk", "created": 1, "model": b["model"], "choices": [{"index": 0, "delta": d, "finish_reason": f}]}
        s = "".join(f"data: {json.dumps(x)}\n\n" for x in (ch(d, None), ch({}, "tool_calls" if call else "stop"))) + "data: [DONE]\n\n"
        self.send_response(200); self.send_header("Content-Type", "text/event-stream"); self.send_header("Content-Length", str(len(s))); self.end_headers(); self.wfile.write(s.encode())


if __name__ == "__main__": ThreadingHTTPServer(("127.0.0.1", 9999), H).serve_forever()
