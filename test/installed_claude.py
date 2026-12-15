"""Opt-in Mac smoke test. Installed Claude Code, actual Riff host and encrypted client.
A throwaway account directory and a loopback-only Messages fixture. No external
model or login. Only the test process and its descendants are restricted.
"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json, os, shutil, signal, subprocess, sys, tempfile, threading, time
from pathlib import Path
from contextlib import ExitStack


class Local(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        if self.path.split("?")[0] != "/v1/messages":
            self.send_error(404)
            return
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        model = body.get("model", "")
        if "sonnet" in model or "opus" in model:
            self.server.receipts.append(
                (
                    model,
                    body.get("output_config", {}).get("effort"),
                    any(
                        t.get("name", "").endswith("__progress_read")
                        for t in body.get("tools", [])
                    ),
                )
            )
        message = dict(
            id="msg_test",
            type="message",
            role="assistant",
            content=[],
            model=model,
            stop_reason=None,
            stop_sequence=None,
            usage=dict(input_tokens=5, output_tokens=1),
        )
        text = "Local fixture confirmed"
        self.send_response(200)
        if not body.get("stream"):
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            message.update(
                content=[dict(type="text", text=text)], stop_reason="end_turn"
            )
            self.wfile.write(json.dumps(message).encode())
            return
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()

        def push(kind, **extra):
            data = json.dumps(dict(type=kind, **extra))
            self.wfile.write(f"event: {kind}\ndata: {data}\n\n".encode())

        push("message_start", message=message)
        push("content_block_start", index=0, content_block=dict(type="text", text=""))
        push("content_block_delta", index=0, delta=dict(type="text_delta", text=text))
        push("content_block_stop", index=0)
        push(
            "message_delta",
            delta=dict(stop_reason="end_turn", stop_sequence=None),
            usage=dict(output_tokens=3),
        )
        push("message_stop")


def main():
    binary = Path(sys.argv[1] if len(sys.argv) > 1 else "target/debug/cove").resolve(
        strict=True
    )
    provider = shutil.which("claude")
    assert provider, "Claude Code not installed"
    with (
        tempfile.TemporaryDirectory() as tmp,
        ThreadingHTTPServer(("127.0.0.1", 0), Local) as model,
        ExitStack() as stack,
    ):
        root = Path(tmp).resolve()
        state = root / "state"
        project = root / "project"
        project.mkdir()
        (root / "isolated").touch()
        config = root / "cli"
        config.mkdir()
        model.receipts = []
        threading.Thread(target=model.serve_forever, daemon=True).start()
        stack.callback(model.shutdown)
        env = dict(
            HOME=str(root),
            TMPDIR=str(root),
            LANG="en_US.UTF-8",
            PATH="/usr/bin:/bin:/usr/sbin:/sbin",
            COVE_CONFIG_DIR=str(root),
            CLAUDE_CONFIG_DIR=str(config),
            CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC="1",
            ENABLE_TOOL_SEARCH="false",
            DISABLE_AUTOUPDATER="1",
            CI="1",
            ANTHROPIC_BASE_URL=f"http://127.0.0.1:{model.server_port}",
            ANTHROPIC_AUTH_TOKEN="fixture",
        )
        profile = root / "profiles.json"
        policy = f'(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip "localhost:{model.server_port}"))'
        profile.write_text(
            json.dumps(
                [
                    dict(
                        id="claude",
                        tools="claude",
                        label="Claude",
                        argv=[
                            "/usr/bin/sandbox-exec",
                            "-p",
                            policy,
                            provider,
                            "--strict-mcp-config",
                        ],
                    )
                ]
            )
        )

        def launch(*args):
            p = subprocess.Popen(
                [binary, *args],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                env=env,
                cwd=project,
                text=True,
                start_new_session=True,
            )

            def stop():
                p.stdin.close()
                try:
                    p.wait(2)
                except subprocess.TimeoutExpired:
                    os.killpg(p.pid, signal.SIGTERM)
                    p.wait(4)
                p.stdout.close()

            stack.callback(stop)
            return p

        host = launch(
            "host",
            "--bind",
            "127.0.0.1:0",
            "--state",
            state,
            "--project",
            project,
            "--profiles",
            profile,
            "--control",
            "--json",
        )
        code = json.loads(host.stdout.readline())["code"]
        client = launch("client")

        def send(q):
            client.stdin.write((q if isinstance(q, str) else json.dumps(q)) + "\n")
            client.stdin.flush()
            v = json.loads(client.stdout.readline())
            if isinstance(v, dict) and "error" in v:
                raise RuntimeError(v["error"][:82])
            return v

        assert send(code)["host"]
        for i, (name, effort) in enumerate([("sonnet", "medium"), ("opus", "high")]):
            send(
                dict(
                    type="turn",
                    id="chat-local-test",
                    profile="claude",
                    text="Fixture",
                    model=name,
                    effort=effort,
                    nonce=f"attempt{i}",
                )
            )
            until = time.monotonic() + 26
            while time.monotonic() < until:
                data = send(dict(type="chat", id="chat-local-test"))
                status = data["session"]["status"]
                if status == "error":
                    print("Failure after", len(model.receipts), "mock requests")
                    raise RuntimeError("local CLI did not complete")
                replies = [
                    m
                    for m in data["messages"]
                    if m.get("role") == "assistant"
                    and "Local fixture confirmed" in m["text"]
                ]
                if status == "done" and len(replies) == i + 1:
                    break
                time.sleep(0.08)
            else:
                raise TimeoutError("local Claude")
            assert any(
                name in m and e == effort and tools for m, e, tools in model.receipts
            ), model.receipts
            print(
                "PASS Claude Code → loopback",
                name,
                effort,
                "Riff tools present, reply displayed",
                flush=True,
            )


if __name__ == "__main__":
    main()
