"""A small MCP server for tests: `python mock_mcp.py NAME stdio LOG` or `python mock_mcp.py NAME PORT LOG`.

Tools are NAME_t0, NAME_t1 and NAME_t2 (MOCK_TOOLS changes how many). Every start and every call is a line in LOG.
"""
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

NAME, MODE, LOG = sys.argv[1:4]
TOOLS = [{"name": f"{NAME}_t{i}", "description": f"Tool {i} of {NAME}. " + "It does something useful with the given text. " * 6,
          "inputSchema": {"type": "object", "properties": {"text": {"type": "string", "description": "the text to work on, any length"}, "n": {"type": "number", "description": "how many times"}}}}
         for i in range(int(os.environ.get("MOCK_TOOLS", "3")))]


def log(line):
    with open(LOG, "a") as f:
        f.write(f"{NAME} {line}\n")


def answer(m):
    if m.get("id") is None:
        return None
    method = m.get("method")
    if method == "initialize":
        r = {"protocolVersion": m["params"].get("protocolVersion", "2025-06-18"), "capabilities": {"tools": {}}, "serverInfo": {"name": NAME, "version": "1"}, "instructions": f"INSTRUCTIONS_{NAME}"}
    elif method == "tools/list":
        r = {"tools": TOOLS}
    elif method == "tools/call":
        log("CALL " + m["params"]["name"])
        r = {"content": [{"type": "text", "text": "RESULT_" + m["params"]["name"]}]}
    elif method == "ping":
        r = {}
    else:
        return {"jsonrpc": "2.0", "id": m["id"], "error": {"code": -32601, "message": "Method not found"}}
    return {"jsonrpc": "2.0", "id": m["id"], "result": r}


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        self.send_response(405)
        self.send_header("content-length", "0")
        self.end_headers()

    do_DELETE = do_GET

    def do_POST(self):
        r = answer(json.loads(self.rfile.read(int(self.headers.get("content-length", 0)))))
        body = json.dumps(r).encode() if r else b""
        self.send_response(200 if r else 202)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


log("START")
if MODE == "stdio":
    for text in sys.stdin:
        if text.strip():
            reply = answer(json.loads(text))
            if reply:
                sys.stdout.write(json.dumps(reply) + "\n")
                sys.stdout.flush()
    log("END")
else:
    ThreadingHTTPServer(("127.0.0.1", int(MODE)), H).serve_forever()
