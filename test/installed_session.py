"""Real local CLI, isolated user directory, deterministic loopback model.
No auth, external model or provider account is used. Opt-in like installed_codex.py.
"""

import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class Loopback(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        if not self.path.endswith("/responses"):
            self.send_error(404)
            return
        self.rfile.read(int(self.headers.get("content-length", 0)))
        self.server.n += 1
        n = self.server.n
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()

        def push(kind, **fields):
            line = json.dumps(dict(type=kind, **fields))
            self.wfile.write(f"event: {kind}\ndata: {line}\n\n".encode("utf-8"))
            self.wfile.flush()

        ref = f"resp{n}"
        push(
            "response.created",
            response={"id": ref, "status": "in_progress", "object": "response"},
        )
        if n == 1:
            item = dict(
                type="tool_search_call",
                execution="client",
                arguments={
                    "query": "cove progress_read progress_report progress_start progress_finish"
                },
                call_id="find_tools",
                id="search",
            )
        elif n <= len(self.server.turns) + 1:
            name, args = self.server.turns[n - 2]
            item = dict(
                type="function_call",
                namespace="mcp__cove",
                name=name,
                arguments=json.dumps(args),
                call_id=f"call{n}",
                id=f"tool{n}",
            )
        else:
            item = dict(
                type="message",
                role="assistant",
                id="msg",
                content=[dict(type="output_text", text="ready", annotations=[])],
            )
        push("response.output_item.added", output_index=0, item=item)
        push("response.output_item.done", output_index=0, item=item)
        push(
            "response.completed",
            response={
                "id": ref,
                "status": "completed",
                "object": "response",
                "output": [item],
                "usage": dict(input_tokens=1, output_tokens=1, total_tokens=2),
            },
        )


def probe():
    binary = Path(sys.argv[1] if len(sys.argv) > 1 else "target/debug/cove").resolve(
        strict=True
    )
    provider = shutil.which("codex")
    if not provider:
        raise RuntimeError("No CLI")
    with (
        tempfile.TemporaryDirectory() as name,
        ThreadingHTTPServer(("127.0.0.1", 0), Loopback) as model,
    ):
        base = Path(name).resolve()
        home = base / "codex"
        home.mkdir()
        state = base / "state"
        state.mkdir(mode=0o700)
        (base / "isolated").touch()
        env = dict(
            PATH=os.environ["PATH"],
            HOME=str(base),
            CODEX_HOME=str(home),
            COVE_CONFIG_DIR=str(base),
            LANG="en_US.UTF-8",
        )
        model.n = 0
        model.turns = [
            ("progress_read", {}),
            ("progress_start", dict(title="local", total=2, steps=["Read", "Check"], minutes=[1, 3])),
            ("progress_report", dict(step=2, note="checked")),
            ("progress_finish", dict(note="ok")),
        ]
        t = threading.Thread(target=model.serve_forever, daemon=True)
        t.start()
        config = {
            "model_provider": "fixture",
            "model_providers.fixture.name": "Loopback",
            "model_providers.fixture.base_url": f"http://127.0.0.1:{model.server_port}/v1",
            "model_providers.fixture.wire_api": "responses",
            "model_providers.fixture.requires_openai_auth": False,
            "model_providers.fixture.supports_websockets": False,
            "model": "gpt-5.5",
            "mcp_servers.cove.command": str(binary),
            "mcp_servers.cove.args": [
                "mcp",
                "--state",
                str(state),
                "--run",
                "chat-probe",
            ],
            **{
                f"mcp_servers.cove.tools.{k}.approval_mode": "approve"
                for k, _ in model.turns
            },
            "analytics.enabled": False,
            "check_for_update_on_startup": False,
        }
        argv = [provider]
        for k, v in config.items():
            argv += ["-c", k + "=" + json.dumps(v)]
        argv += ["app-server"]

        def timeout(*_):
            raise TimeoutError("local CLI probe")

        signal.signal(signal.SIGALRM, timeout)
        signal.alarm(35)
        child = subprocess.Popen(
            argv,
            cwd=base,
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
        )
        try:
            completed = []

            def event():
                line = child.stdout.readline()
                assert line, "app-server exited unexpectedly"
                msg = json.loads(line)
                m = msg.get("method")
                if m and "id" in msg:
                    raise AssertionError(
                        (
                            "unexpected request",
                            m,
                            msg.get("params", {}).get("serverName"),
                        )
                    )
                if m == "error":
                    raise AssertionError(
                        ("error", msg["params"]["error"]["message"][:180])
                    )
                if m == "item/completed":
                    item = msg["params"]["item"]
                    if item["type"] == "mcpToolCall":
                        completed.append(item["tool"])
                        assert item["status"] == "completed", (
                            item["tool"],
                            item.get("error"),
                        )
                return msg

            def call(seq, name, params={}):
                frame = dict(jsonrpc="2.0", method=name, params=params)
                if seq:
                    frame["id"] = seq
                child.stdin.write(json.dumps(frame) + "\n")
                child.stdin.flush()
                if not seq:
                    return
                while True:
                    msg = event()
                    if msg.get("id") == seq:
                        assert "result" in msg, msg.get("error", {}).get(
                            "message", "invalid"
                        )[:140]
                        return msg["result"]

            call(1, "initialize", dict(clientInfo=dict(name="cove", version="0.1.0")))
            call(0, "initialized")
            cfg = call(
                2,
                "thread/start",
                dict(
                    modelProvider="fixture",
                    model="gpt-5.5",
                    approvalPolicy="on-request",
                    sandbox="workspace-write",
                    cwd=str(base),
                ),
            )
            assert cfg["modelProvider"] == "fixture"
            found = call(3, "mcpServerStatus/list", {})
            assert any(
                r["name"] == "cove" and "progress_read" in r["tools"]
                for r in found["data"]
            )
            sid = cfg["thread"]["id"]
            call(
                4,
                "turn/start",
                dict(threadId=sid, input=[dict(type="text", text="probe")]),
            )
            while True:
                msg = event()
                if msg.get("method") == "turn/completed":
                    assert msg["params"]["turn"]["status"] == "completed"
                    break
            assert completed == [k for k, _ in model.turns], (completed, model.n)
            print(
                "PASS local responses only. Real Codex completed "
                + ", ".join(completed)
                + " without prompts in manual mode."
            )
        finally:
            signal.alarm(0)
            child.stdin.close()
            try:
                child.wait(4)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
            child.stdout.close()
            model.shutdown()


if __name__ == "__main__":
    probe()
