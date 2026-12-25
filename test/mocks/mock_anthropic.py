"""Fake Anthropic Messages API (streaming) for testing Claude Code through Jolty.

Scenario: when the prompt contains "RUN_TOOL" and no tool_result was sent yet, the model
asks to run Bash `echo jolty-tool-ok`; otherwise it answers with plain text.
"""
import json
import os
import re
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LOG = sys.argv[2] if len(sys.argv) > 2 else None


def out_of_usage(handler, tail):
    """LIMIT_FILE: {"sk-a": "all" | "tool"} names the keys that are out of usage: at once, or after the first tool of a turn."""
    try:
        with open(os.environ["LIMIT_FILE"], encoding="utf8") as f:
            limited = json.load(f)
    except (KeyError, OSError, ValueError):
        return False
    auth = (handler.headers.get("authorization") or "") + (handler.headers.get("x-api-key") or "")
    how = next((v for k, v in limited.items() if auth.endswith(k)), None)
    if how != "all" and not (how == "tool" and "TOOL_RESULT:" in tail):
        return False
    body = json.dumps({"type": "error", "error": {"type": "rate_limit_error", "message": "You've hit your usage limit"}}).encode()
    handler.send_response(429)
    handler.send_header("content-type", "application/json")
    handler.send_header("x-should-retry", "false")
    handler.send_header("content-length", str(len(body)))
    handler.end_headers()
    handler.wfile.write(body)
    return True


def sse(handler, event, data):
    handler.wfile.write(f"event: {event}\ndata: {json.dumps(data)}\n\n".encode())
    handler.wfile.flush()


def flatten(content):
    if isinstance(content, str):
        return content
    out = []
    for c in content or []:
        if c.get("type") == "text":
            out.append(c.get("text", ""))
        elif c.get("type") == "image":
            out.append("IMAGE_BLOCK")
        elif c.get("type") == "tool_result":
            out.append("TOOL_RESULT:" + json.dumps(c.get("content")))
    return "\n".join(out)


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        n = int(self.headers.get("content-length", 0))
        req = json.loads(self.rfile.read(n) or b"{}")
        path = self.path.split("?")[0]
        msgs = req.get("messages", [])
        last = flatten(msgs[-1]["content"]) if msgs else ""
        all_text = "\n".join(flatten(m.get("content")) for m in msgs)
        if LOG:
            with open(LOG, "a") as f:
                f.write(json.dumps({"msg_chars": len(json.dumps(msgs)), "compact": "Your task is to create a detailed summary" in last, "added": "Additional Instructions:" in last, "n_msgs": len(msgs), "from_summary": "This session is being continued from a previous" in all_text, "all_text": all_text if os.environ.get("LOG_ALL") else None, "path": path, "model": req.get("model"), "auth": (self.headers.get("authorization") or self.headers.get("x-api-key") or "")[:14],
                                    "stream": req.get("stream"), "thinking": req.get("thinking"), "output_config": req.get("output_config"), "n_tools": len(req.get("tools") or []), "mcp_defs": [t["name"] for t in req.get("tools") or [] if str(t.get("name")).startswith("mcp__")], "last": last[:200], "has_image": "IMAGE_BLOCK" in all_text, "desc_in_prompt": "Attached image" in all_text, "handoff": "You are taking over a conversation" in all_text,
                                    "dash_rule": "U+2014" in json.dumps(req.get("system")),
                                    "browser_tools": "jolty-browser__browser_navigate" in json.dumps(req), "unsafe_tool": "browser_run_code_unsafe" in json.dumps(req),
                                    "browser_rule": "jolty-browser tools" in json.dumps(req.get("system"))}) + "\n")
        if path.endswith("/count_tokens"):
            body = json.dumps({"input_tokens": 42}).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        # Claude Code asks for the summary of a compaction: written slowly, COMPACT_SECONDS long, so what happens meanwhile can be looked at
        if "Your task is to create a detailed summary" in last:
            self.send_response(200)
            self.send_header("content-type", "text/event-stream")
            self.end_headers()
            sse(self, "message_start", {"type": "message_start", "message": {"id": "msg_compact", "type": "message", "role": "assistant", "model": req.get("model"), "content": [],
                "stop_reason": None, "stop_sequence": None, "usage": {"input_tokens": 100, "output_tokens": 1}}})
            sse(self, "content_block_start", {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}})
            parts = ["<summary>", *["Some words of the summary. " * 8] * 10, "</summary>"]
            for piece in parts:
                sse(self, "content_block_delta", {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": piece}})
                time.sleep(float(os.environ.get("COMPACT_SECONDS", "3")) / len(parts))
            sse(self, "content_block_stop", {"type": "content_block_stop", "index": 0})
            sse(self, "message_delta", {"type": "message_delta", "delta": {"stop_reason": "end_turn", "stop_sequence": None}, "usage": {"output_tokens": 600}})
            sse(self, "message_stop", {"type": "message_stop"})
            return
        # the user's turn = every message after the last assistant message
        idx = max([i for i, m in enumerate(msgs) if m.get("role") == "assistant"], default=-1)
        tail = "\n".join(flatten(m.get("content")) for m in msgs[idx + 1:])
        if out_of_usage(self, tail):
            return
        # WAIT_FIRST: three seconds of silence before the first word, like a model that thinks
        if "WAIT_FIRST" in tail and "TOOL_RESULT:" not in tail:
            time.sleep(3)
        # RUN_MCP=<tool name> MCP_ARGS=<json>: call any tool (an MCP tool of the app) once
        want_mcp = re.search(r"RUN_MCP=(\S+)", tail) if "TOOL_RESULT:" not in tail and req.get("tools") else None
        # a model that is told what was already done does not do it again
        told = "Actions the stopped turn already took" in tail
        want_tool = "RUN_TOOL" in tail and "TOOL_RESULT:" not in tail and not told and req.get("tools")
        want_write = "RUN_WRITE" in tail and "TOOL_RESULT:" not in tail and req.get("tools")
        want_todo = "RUN_TODO" in tail and "TOOL_RESULT:" not in tail and req.get("tools")
        want_stream = re.search(r"RUN_STREAM=(\d+)", tail) if "TOOL_RESULT:" not in tail else None
        model = req.get("model")
        if not req.get("stream"):
            content = [{"type": "text", "text": "Titlu test"}]
            body = json.dumps({"id": "msg_nostream", "type": "message", "role": "assistant", "model": model, "content": content,
                               "stop_reason": "end_turn", "stop_sequence": None, "usage": {"input_tokens": 5, "output_tokens": 2}}).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.end_headers()
        mid = "msg_mock_%d" % (abs(hash(all_text)) % 10**8)
        # BIG_CONTEXT: this answer says the context is nearly full
        size = 72000 if "BIG_CONTEXT" in tail else 100
        # CACHED=n: this answer wrote n tokens to the one hour cache
        cached = re.search(r"CACHED=(\d+)", tail)
        cached = int(cached.group(1)) if cached else 0
        sse(self, "message_start", {"type": "message_start", "message": {"id": mid, "type": "message", "role": "assistant", "model": model, "content": [],
            "stop_reason": None, "stop_sequence": None, "usage": {"input_tokens": size, "output_tokens": 1, "cache_read_input_tokens": 0, "cache_creation_input_tokens": cached,
                      **({"cache_creation": {"ephemeral_1h_input_tokens": cached, "ephemeral_5m_input_tokens": 0}} if cached else {})}}})
        # BUSY=["cmd", ...] in the first message (an agent's prompt): one Bash call after another, then an answer
        busy = re.search(r"^BUSY=(\[.*\])$", flatten(msgs[0]["content"]), re.M) if msgs and "RUN_MCP=" not in all_text and req.get("tools") else None
        busy = json.loads(busy.group(1)) if busy else []
        nth = all_text.count("TOOL_RESULT:")
        if nth < len(busy):
            time.sleep(0.6)
            sse(self, "content_block_start", {"type": "content_block_start", "index": 0, "content_block": {"type": "tool_use", "id": "toolu_b%d%s" % (nth, mid), "name": "Bash", "input": {}}})
            sse(self, "content_block_delta", {"type": "content_block_delta", "index": 0, "delta": {"type": "input_json_delta", "partial_json": json.dumps({"command": busy[nth], "description": "step %d" % (nth + 1)})}})
            sse(self, "content_block_stop", {"type": "content_block_stop", "index": 0})
            sse(self, "message_delta", {"type": "message_delta", "delta": {"stop_reason": "tool_use", "stop_sequence": None}, "usage": {"output_tokens": 30}})
        elif want_mcp:
            args = re.search(r"MCP_ARGS=(\{.*\})", tail)
            sse(self, "content_block_start", {"type": "content_block_start", "index": 0, "content_block": {"type": "tool_use", "id": "toolu_m" + mid, "name": want_mcp.group(1), "input": {}}})
            whole = args.group(1) if args else "{}"
            # SLOW_ARGS=n: the call is written over n seconds, like a long prompt for an agent
            slow = re.search(r"SLOW_ARGS=(\d+)", tail)
            for k in range(0, len(whole), max(1, len(whole) // 20) if slow else len(whole)):
                sse(self, "content_block_delta", {"type": "content_block_delta", "index": 0, "delta": {"type": "input_json_delta", "partial_json": whole[k:k + (max(1, len(whole) // 20) if slow else len(whole))]}})
                if slow:
                    time.sleep(int(slow.group(1)) / 20)
            sse(self, "content_block_stop", {"type": "content_block_stop", "index": 0})
            sse(self, "message_delta", {"type": "message_delta", "delta": {"stop_reason": "tool_use", "stop_sequence": None}, "usage": {"output_tokens": 30}})
        elif want_stream:
            # RUN_STREAM=n: n chunks of markdown text, 25 ms apart, like a model typing a long answer
            sse(self, "content_block_start", {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}})
            for k in range(int(want_stream.group(1))):
                piece = f"\n\n## Part {k}\n\nSome words with `inline code`, `<project>` and **bold** text. " if k % 12 == 0 else "word " * 6
                sse(self, "content_block_delta", {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": piece}})
                time.sleep(0.025)
            sse(self, "content_block_stop", {"type": "content_block_stop", "index": 0})
            sse(self, "message_delta", {"type": "message_delta", "delta": {"stop_reason": "end_turn", "stop_sequence": None}, "usage": {"output_tokens": 200}})
        elif want_todo:
            todos = [{"content": c, "activeForm": c, "status": st} for c, st in [("Citesc structura proiectului", "completed"), ("Mut clasa jucatorului in TypeScript", "completed"),
                     ("Adaug tipurile pentru inventar", "in_progress"), ("Scriu testele pentru miscare", "pending"), ("Rulez build-ul si testele", "pending")]]
            sse(self, "content_block_start", {"type": "content_block_start", "index": 0, "content_block": {"type": "tool_use", "id": "toolu_t" + mid, "name": "TodoWrite", "input": {}}})
            sse(self, "content_block_delta", {"type": "content_block_delta", "index": 0, "delta": {"type": "input_json_delta", "partial_json": json.dumps({"todos": todos})}})
            sse(self, "content_block_stop", {"type": "content_block_stop", "index": 0})
            sse(self, "message_delta", {"type": "message_delta", "delta": {"stop_reason": "tool_use", "stop_sequence": None}, "usage": {"output_tokens": 30}})
        elif want_write:
            # WRITE_LINES=n / WRITE_NAME=page.html: a big file, streamed in small pieces like a real model
            lines = re.search(r"WRITE_LINES=(\d+)", tail)
            lines = int(lines.group(1)) if lines else 40
            name = re.search(r"WRITE_NAME=(\S+)", tail)
            name = name.group(1) if name else "live_demo.txt"
            if name.endswith(".html"):
                content = "<!doctype html>\n<html><body>\n" + "\n".join(f'  <div class="card"><h2>Card {i}</h2><p>Un paragraf de text pentru pagina.</p></div>' for i in range(1, lines + 1)) + "\n</body></html>"
            else:
                content = "\n".join(f"line {i}: jolty live code" for i in range(1, lines + 1))
            # real models write absolute paths (Claude Code's file checkpoints track those)
            sys_text = flatten(req.get("system")) if isinstance(req.get("system"), list) else str(req.get("system") or "")
            wd = re.search(r"[Ww]orking directory: *([^\r\n]+)", sys_text)
            target = os.path.join(wd.group(1).strip(), name) if wd else name
            forced = re.search(r"WRITE_TO=(\S+)", tail)
            if forced:
                target = forced.group(1)
            payload = json.dumps({"file_path": target, "content": content})
            sse(self, "content_block_start", {"type": "content_block_start", "index": 0, "content_block": {"type": "tool_use", "id": "toolu_w" + mid, "name": "Write", "input": {}}})
            big = len(payload) > 20000
            step = 600 if big else max(1, len(payload) // 12)
            for k in range(0, len(payload), step):
                sse(self, "content_block_delta", {"type": "content_block_delta", "index": 0, "delta": {"type": "input_json_delta", "partial_json": payload[k:k + step]}})
                time.sleep(0.02 if big else 0.08)
            sse(self, "content_block_stop", {"type": "content_block_stop", "index": 0})
            sse(self, "message_delta", {"type": "message_delta", "delta": {"stop_reason": "tool_use", "stop_sequence": None}, "usage": {"output_tokens": 50}})
        elif want_tool:
            sse(self, "content_block_start", {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}})
            sse(self, "content_block_delta", {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "Rulez comanda."}})
            sse(self, "content_block_stop", {"type": "content_block_stop", "index": 0})
            sse(self, "content_block_start", {"type": "content_block_start", "index": 1, "content_block": {"type": "tool_use", "id": "toolu_" + mid, "name": "Bash", "input": {}}})
            sse(self, "content_block_delta", {"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": json.dumps({"command": (re.search(r"BASH_CMD=(.+)", tail).group(1).strip() if "BASH_CMD=" in tail else "echo jolty-tool-ok > jolty-proof.txt && cat jolty-proof.txt"), "description": "test"})}})
            sse(self, "content_block_stop", {"type": "content_block_stop", "index": 1})
            sse(self, "message_delta", {"type": "message_delta", "delta": {"stop_reason": "tool_use", "stop_sequence": None}, "usage": {"output_tokens": 20}})
        else:
            reply = "Gata: " + ("am vazut rezultatul " + tail.split("TOOL_RESULT:")[1][:60] if "TOOL_RESULT:" in tail else "salut din mock") + (" [steered]" if "STEER_ME" in tail else "")
            sse(self, "content_block_start", {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}})
            for chunk in [reply[: len(reply) // 2], reply[len(reply) // 2:]]:
                sse(self, "content_block_delta", {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": chunk}})
            sse(self, "content_block_stop", {"type": "content_block_stop", "index": 0})
            sse(self, "message_delta", {"type": "message_delta", "delta": {"stop_reason": "end_turn", "stop_sequence": None}, "usage": {"output_tokens": 12}})
        sse(self, "message_stop", {"type": "message_stop"})


ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
