"""Fake OpenAI chat completions API (streaming) for testing OpenCode through Jolty: `python mock_chat.py PORT`.

EXEC<<code>> in the last message of the user: the model runs that code with OpenCode's `execute` tool once; otherwise it answers "ok".
"""
import json
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        body = b'{"data":[]}'
        self.send_response(200)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))))
        msgs = req.get("messages", [])
        at = max([i for i, m in enumerate(msgs) if m["role"] == "user"], default=0)
        code = re.search(r"EXEC<<(.+?)>>", json.dumps(msgs[at].get("content"))) if msgs else None
        delta, end = {"content": "ok"}, "stop"
        if code and req.get("tools") and not any(m["role"] == "tool" for m in msgs[at:]):
            delta = {"tool_calls": [{"index": 0, "id": f"call_{len(msgs)}", "type": "function", "function": {"name": "execute", "arguments": json.dumps({"code": code.group(1)})}}]}
            end = "tool_calls"
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.end_headers()
        for choice in ({"delta": {"role": "assistant", **delta}, "finish_reason": None}, {"delta": {}, "finish_reason": end}):
            chunk = {"id": "x", "object": "chat.completion.chunk", "created": 1, "model": "m", "choices": [{"index": 0, **choice}], "usage": {"prompt_tokens": 5, "completion_tokens": 1, "total_tokens": 6}}
            self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
        self.wfile.write(b"data: [DONE]\n\n")


ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
