"""Terminal app-server errors are private, reversible panel state, never a retry."""

import json
import secrets
import subprocess
import sys
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory

from network import app, link
from roundtrip import config, exe, request, until


def check():
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp).resolve()
        config(root)
        state = root / "state"
        env = {"HOME": str(root), "COVE_CONFIG_DIR": str(root), "PATH": "/usr/bin:/bin",
               "LANG": "en_US.UTF-8", "COVE_PROJECT": str(root)}
        fixture = Path(__file__).with_name("app_server.py").resolve()
        profiles = root / "profiles.json"
        profiles.write_text(json.dumps([{
            "id": "codex", "tools": "codex", "label": "Codex", "model": "demo/codex",
            "argv": [sys.executable, str(fixture), "serve"],
        }]))
        key = secrets.token_bytes(32)
        sid = "chat-interruption"

        def start():
            server = app(stack, [
                "host", "--state", state, "--project", root, "--bind", "127.0.0.1:0",
                "--profiles", profiles, "--clients", "2", "--json", "--control", "--remember",
            ], env)
            server.stdin.buffer.write(key)
            server.stdin.buffer.flush()
            codes = [json.loads(server.stdout.readline())["code"] for _ in range(2)]
            return server, *(link(stack, env, code)[0] for code in codes)

        def report(tool, **params):
            subprocess.run([exe, "report", "--state", state, "--run", sid,
                            tool, json.dumps(params)], cwd=root, env=env,
                           stdout=subprocess.DEVNULL, check=True, timeout=6)

        def send(text):
            return request(a, type="turn", profile="codex", id=sid, text=text, nonce=text)

        server, a, b = start()
        report("progress_start", title="Review", total=4, steps=list("ABCD"), minutes=[1, 4, 2, 9])
        report("progress_report", step=3, note="Screens ready")
        (root / "review.md").write_text("Saved comparison")
        report("progress_attach", path="review.md", title="Review")
        journal = state / "runs.json"
        before = journal.read_bytes()
        original = request(b, type="snapshot")
        rev = original["runsRevision"]
        for text in ("policy", "policy-frame", "routing", "routing-frame", "other-error"):
            send(text)
            lines = until(b, sid, "error")
            assert [m["text"] for m in lines[-3:-1]] == ["Контекст сокращён", "partial work"]
            assert lines[-1]["role"] == "notice"
            policy = text.startswith("policy")
            routing = text.startswith("routing")
            assert ("кибербезопасности" in lines[-1]["text"]) == policy
            assert ("рабочему пространству" in lines[-1]["text"]) == routing
            assert send(text)["duplicate"]
            snap = request(b, type="snapshot", runsRevision=rev)
            assert "raw-private-diagnostic" not in json.dumps([snap, lines])
            reason = "cyberPolicy" if policy else "workspaceRouting" if routing else "failed"
            assert snap["chats"][0]["interruption"] == reason
            assert snap["runsRevision"] != rev
            run = snap["runs"][0]
            assert run["status"] == "paused" and run["step"] == 3
            assert run["rev"] == original["runs"][0]["rev"]
            assert run["events"][:-2] == original["runs"][0]["events"]
            step, ticker = run["events"][-2:]
            assert step["status"] == "blocked" and step["id"] == "T04"
            assert ticker["type"] == "ticker.set" and step["note"] == ticker["text"]
            assert ("безопасности" in step["note"]) == policy
            assert ("рабочим пространством" in step["note"]) == routing
            assert ticker["interruption"] == step["interruption"] == snap["chats"][0]["interruption"]
            paused = snap["runsRevision"]
            assert request(a, type="snapshot", runsRevision=paused)["runsSame"]
            assert journal.read_bytes() == before
            if text == "policy":
                server.stdin.close()
                assert server.wait(6) == 0
                server, a, b = start()
                saved = request(b, type="snapshot")
                assert saved["runs"] == snap["runs"] and saved["runsRevision"] == paused
                assert request(a, type="chat", id=sid)["messages"] == lines
                assert send(text)["duplicate"]
                print("PASS encrypted restart, same history and interrupted step, replay rejected")
        send("transient")
        assert until(b, sid, "done")[-1]["text"] == "hello world!"
        fresh = request(b, type="snapshot", runsRevision=paused)
        assert fresh["runs"] == original["runs"] and fresh["runsRevision"] == rev
        assert "interruption" not in fresh["chats"][0]
        assert journal.read_bytes() == before
        print("PASS redaction, split error, unrelated turn, retry, explicit next turn, intact results")


if __name__ == "__main__":
    check()
