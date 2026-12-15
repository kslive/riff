"""Run the real local host and encrypted client twice. No network model calls."""

import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

exe = Path(sys.argv[1] if len(sys.argv) > 1 else "target/debug/cove").resolve()
fixture = Path(__file__).with_name("provider_fixture.py").resolve()
adapters = ["codex", "claude", "omp", "kimi"]


def config(base):
    base.mkdir(exist_ok=True)
    (base / "mcp.json").write_text(
        json.dumps(
            {
                "mcpServers": {
                    "fixture": {
                        "command": "/usr/bin/false",
                        "env": {"HEADER": "secret_marker"},
                    }
                }
            }
        )
    )
    (base / "isolated").touch()
    profiles = [
        {
            "id": a,
            "label": a.capitalize(),
            "argv": [sys.executable, str(fixture), a],
            "tools": a,
            "model": "demo/" + a,
        }
        for a in adapters
    ]
    profiles += [{"id": "shell", "label": "zsh", "argv": ["/bin/sh", "-i"]}]
    (base / "profiles.json").write_text(json.dumps(profiles))


def request(client, **body):
    client.stdin.write(json.dumps(body) + "\n")
    client.stdin.flush()
    reply = json.loads(client.stdout.readline())
    if isinstance(reply, dict):
        assert "error" not in reply, reply.get("error")
    return reply


def until(client, sid, expected):
    end = time.monotonic() + 9
    while time.monotonic() < end:
        reply = request(client, type="chat", id=sid)
        if reply["session"]["status"] == expected:
            return reply["messages"]
        if reply["session"]["status"] == "error":
            raise RuntimeError("fixture failed: " + sid)
        time.sleep(0.04)
    raise RuntimeError("timeout: " + sid)


def main():
    with TemporaryDirectory() as tmp:
        base = Path(tmp).resolve()
        config(base)
        env = {
            "COVE_CONFIG_DIR": str(base),
            "HOME": str(base),
            "LANG": "en_US.UTF-8",
            "PATH": "/usr/bin:/bin",
        }
        host = subprocess.Popen(
            [
                exe,
                "host",
                "--state",
                base,
                "--project",
                base,
                "--bind",
                "127.0.0.1:0",
                "--profiles",
                base / "profiles.json",
                "--clients",
                "2",
                "--json",
            ],
            env=env,
            stdout=subprocess.PIPE,
            text=True,
        )
        clients = []
        try:
            for i in range(2):
                invitation = json.loads(host.stdout.readline())["code"]
                client = subprocess.Popen(
                    [exe, "client"],
                    env=env,
                    stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE,
                    text=True,
                )
                clients.append(client)
                client.stdin.write(invitation + "\n")
                client.stdin.flush()
                meta = json.loads(client.stdout.readline())
                assert "access" not in meta and "argv" not in json.dumps(meta)
            left, right = clients
            for adapter in adapters:
                sid = "chat-" + adapter
                first = dict(
                    type="turn", id=sid, profile=adapter, nonce="abc", text="one"
                )
                request(left, **first)
                assert request(right, **first)["duplicate"]
                request(
                    left, type="turn", id=sid, profile=adapter, nonce="def", text="two"
                )
                messages = until(right, sid, "done")
                assert [v["text"] for v in messages] == [
                    "one",
                    "ok-one",
                    "two",
                    "ok-two",
                ], messages
                journal = request(right, type="snapshot")["runs"]
                active = next(t for t in journal if t["id"] == sid)
                assert active["step"] == 2 and active["status"] == "working"
                assert (
                    len([e for e in active["events"] if e["type"] == "ticket.add"]) == 3
                )
                assert not any(e["type"] == "run.finish" for e in active["events"])
                print(
                    "PASS",
                    adapter,
                    "queued, resumed, deduplicated and paired with Progress",
                )
            request(
                left,
                type="turn",
                id="chat-codex",
                profile="codex",
                nonce="result",
                text="attach",
            )
            until(right, "chat-codex", "done")
            (base / "result.md").write_text("replaced locally")
            doc = request(right, type="preview", id="chat-codex", ref="D1")
            assert doc["markdown"] and "клиента" in doc["text"]
            for index in (1, 2):
                request(
                    left,
                    type="turn",
                    id="chat-claude",
                    profile="claude",
                    nonce="question" + str(index),
                    text="question",
                )
                until(left, "chat-claude", "done")
                active = next(
                    r
                    for r in request(right, type="snapshot")["runs"]
                    if r["id"] == "chat-claude"
                )
                assert active["status"] == "waiting" and active["qid"] == index
                request(
                    right,
                    type="answer",
                    id="chat-claude",
                    rev=active["rev"],
                    answer="Планшет",
                )
                active = next(
                    r
                    for r in request(left, type="snapshot")["runs"]
                    if r["id"] == "chat-claude"
                )
                last = active["events"][-1]
                assert (
                    last["type"] == "question.answer"
                    and last["id"] == "Q" + str(index)
                    and last["choice"] == "B"
                )
            print(
                "PASS independent chat and Progress, immutable snapshot and two questions"
            )
            request(
                left,
                type="turn",
                id="chat-kimi",
                profile="kimi",
                nonce="stop",
                text="slow",
            )
            time.sleep(0.1)
            request(right, type="stop", id="chat-kimi")
            assert until(left, "chat-kimi", "error")[-1]["text"] == "Остановлено"
            print("PASS stop from a second client")
        finally:
            for p in clients:
                p.stdin.close()
                p.wait(timeout=5)
            host.terminate()
            host.wait(timeout=5)


if __name__ == "__main__":
    main()
