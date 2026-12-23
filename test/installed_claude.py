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
        calls = []
        if any(t.get("name") == "mcp__cove__progress_read" for t in body.get("tools", [])):
            # Use Claude Code's real tool dispatcher and resume path. The model
            # itself is a deterministic loopback fixture, with no login.
            if "sonnet" in model and not self.server.started_plan:
                self.server.started_plan = True
                calls = [("mcp__cove__progress_start", dict(
                    title="Long plan", total=64, steps=[f"Check {i}" for i in range(64)],
                    minutes=list(range(3, 67)),
                ))]
            if "opus" in model:
                self.server.resume_seen |= "unfinished Riff plan (64 steps" in json.dumps(body["messages"])
                self.server.reminder_seen |= "Riff Progress checkpoint" in json.dumps(body["messages"])
                phase = self.server.phase
                self.server.phase += 1
                if phase == 0:
                    calls = [("Read", {"file_path": str(self.server.project / f"example-{i}.txt")}) for i in range(12)]
                elif phase == 1:
                    calls = [("mcp__cove__progress_read", {}),
                             ("mcp__cove__skill_read", {"name":"verify-change"})]
                elif phase == 2:
                    calls = [("mcp__cove__progress_report", dict(
                        note="Checked", add=[dict(title="Review", minutes=7)],
                        updates=[dict(id="T01", status="done"), dict(id="T65", status="working")],
                    ))]
        if calls:
            for index, (name, data) in enumerate(calls):
                push("content_block_start", index=index, content_block=dict(
                    type="tool_use", id=f"toolu_{name}_{index}", name=name, input={}))
                push("content_block_delta", index=index, delta=dict(
                    type="input_json_delta", partial_json=json.dumps(data)))
                push("content_block_stop", index=index)
            push("message_delta", delta=dict(stop_reason="tool_use", stop_sequence=None),
                 usage=dict(output_tokens=50))
            push("message_stop")
            return
        if body.get("thinking", {}).get("display") == "summarized":
            self.server.summaries.add(model)
        push("content_block_start", index=0, content_block=dict(type="thinking", thinking=""))
        for part in ["Checked ", "two screens."]:
            push("content_block_delta", index=0, delta=dict(type="thinking_delta", thinking=part))
        push("content_block_delta", index=0, delta=dict(type="signature_delta", signature="fixture-hidden"))
        push("content_block_stop", index=0)
        push("content_block_start", index=1, content_block=dict(type="text", text=""))
        push("content_block_delta", index=1, delta=dict(type="text_delta", text=text))
        push("content_block_stop", index=1)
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
        model.project = project
        for i in range(12):
            (project / f"example-{i}.txt").write_text("Sample")
        (root / "isolated").touch()
        config = root / "cli"
        config.mkdir()
        model.summaries = set()
        model.receipts = []
        model.phase = 0
        model.started_plan = model.resume_seen = model.reminder_seen = False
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
        # Allow only the local Messages fixture and this disposable chat's
        # private Unix socket for the Riff clock and progress checkpoint.
        policy = (
            '(version 1)(allow default)(deny network-outbound)'
            f'(allow network-outbound (remote ip "localhost:{model.server_port}"))'
            '(allow network-outbound (remote unix-socket (literal (param "RIFF_SOCKET"))))'
        )
        profile.write_text(
            json.dumps(
                [
                    dict(
                        id="claude",
                        tools="claude",
                        label="Claude",
                        argv=[
                            "/bin/sh", "-c",
                            'dir=$(cd "$(dirname "$COVE_CONTROL")" && pwd -P) || exit 1\n'
                            'exec /usr/bin/sandbox-exec -D "RIFF_SOCKET=$dir/control" "$@"',
                            "fixture",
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
            assert any(name in m for m in model.summaries), "CLI did not request display summaries"
            assert replies[-1].get("thinking", {}).get("summary") == "Checked two screens."
            assert "fixture-hidden" not in json.dumps(data)
            assert not data.get("thinkingPreview")
            assert "Checked two screens." not in json.dumps(data["session"])
            print(
                "PASS Claude Code → loopback",
                name,
                effort,
                "Riff tools present, reply displayed",
                flush=True,
            )
        snapshot = send(dict(type="snapshot"))
        session = next(s for s in snapshot["chats"] if s["id"]=="chat-local-test")
        assert "verify-change" in session["skills"]["reads"]
        runs = snapshot["runs"]
        run = next(r for r in runs if r["id"] == "chat-local-test")
        assert run["total"] == 65 and run["note"] == "Checked"
        # Provider-emitted Read starts and results now advance the same revision.
        ops = run["hostProgress"]["recent"]
        assert run["rev"] >= 26 and len(ops)==12
        assert all(op["status"]=="returned" and op["kind"]=="tool" for op in ops)
        assert model.resume_seen, "missing plan context on resume"
        assert model.reminder_seen, "no checkpoint delivered for a long tool sequence"
        print("PASS Claude Code resumed a 64-step plan, received a checkpoint and updated step 65")


if __name__ == "__main__":
    main()
