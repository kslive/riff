"""Quota pauses on a real encrypted host with offline provider protocols."""
import json
import os
import sys
import time
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory

import network
from network import app, link
from roundtrip import config, rejected, request, until


def test():
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp).resolve()
        config(root)
        file = root / "profiles.json"
        profiles = json.loads(file.read_text())
        profiles.append(dict(id="server", label="Codex", tools="codex", model="demo/codex",
                             argv=[sys.executable, str(Path(__file__).with_name("chat_queue.py").resolve()), "serve"]))
        file.write_text(json.dumps(profiles))
        env = dict(COVE_CONFIG_DIR=str(root), HOME=str(root), LANG="en_US.UTF-8", PATH="/usr/bin:/bin")
        secret = os.urandom(32)
        address = "127.0.0.1:0"

        def start():
            proc = app(stack, ["host", "--state", root, "--project", root, "--bind", address,
                               "--profiles", file, "--clients", "2", "--json", "--control", "--remember"], env)
            proc.stdin.buffer.write(secret)
            proc.stdin.buffer.flush()
            return proc, [json.loads(proc.stdout.readline())["code"] for _ in range(2)]

        if len(sys.argv) > 2:
            # Use the old binary to create a genuine encrypted pause. A
            # receipt, node IDs and a client grant must survive the upgrade.
            new = network.exe
            network.exe = Path(sys.argv[2]).resolve()
            old, old_codes = start()
            address = old_codes[0].split("/")[1]
            network.exe = new
            prior, _ = link(stack, env, old_codes[1])
            request(prior, type="turn", id="chat-legacy", profile="claude", text="quota-cut", nonce="prior")
            until(prior, "chat-legacy", "error")
            assert "limitPause" not in request(prior, type="chat", id="chat-legacy")["session"]
            old.stdin.close()
            assert old.wait(6) == 0
        server, codes = start()
        address = codes[0].split("/")[1]
        a, b = [link(stack, env, code)[0] for code in codes]

        # The local owner grant expires on restart. The paired client stays.
        def body(name, client=b):
            return request(client, type="chat", id="chat-"+name)

        def ask(name, profile="claude", text="quota-cut", expected="error", **options):
            sid = "chat-"+name
            request(a, type="turn", id=sid, profile=profile, text=text, nonce="send-"+name, **options)
            until(a, sid, expected)
            result = body(name)
            assert "private-fixture" not in str(result)
            return result["session"]

        def select(name, enabled):
            before = body(name)["session"]
            op = dict(type="limit_continue", id=before["id"], rev=before["rev"], enabled=enabled)
            res = request(b, **op)
            assert res["limitPause"]["selected"] is enabled
            rejected(a, **{**op, "enabled": not enabled})
            assert body(name)["session"]["rev"] == res["rev"]

        assert request(a, type="snapshot")["limitContinueSince"] == 0
        if len(sys.argv) > 2:
            old_pause = body("legacy", prior)["session"]["limitPause"]
            assert old_pause["selected"] is False
            select("legacy", True)
            select("legacy", False)
            print("PASS existing Claude limit card upgrades without silently resuming the old conversation")
        assert "limitPause" not in ask("auth", text="quota-auth")
        assert "limitPause" not in ask("warning", text="quota-warning", expected="done")
        assert "limitPause" not in ask("word", text="rate_limit error", expected="done")
        print("PASS auth errors, quota warnings and ordinary text do not schedule")
        old = ask("before")
        assert old["limitPause"]["selected"] is None
        while time.time_ns() // 1_000_000 <= old["limitPause"]["at"]:
            time.sleep(.002)
        stamp = request(a, type="limit_default", enabled=True, since=0)["limitContinueSince"]
        assert stamp > old["limitPause"]["at"]
        assert request(b, type="snapshot")["limitContinueSince"] == stamp
        rejected(b, type="limit_default", enabled=False, since=0)
        names = ["claude", "omp", "kimi", "codex", "server"]
        for name in names:
            s = ask(name, name)
            assert 0 < s["limitPause"]["resetAt"] - s["limitPause"]["at"] < 6000, (name, s["limitPause"])
        select("claude", False)
        select("claude", True)
        ask("cancel")
        select("cancel", False)
        ask("stopped")
        request(a, type="stop", id="chat-stopped")
        assert "limitPause" not in body("stopped")["session"]
        obsolete = ask("deleted")
        request(b, type="delete_chat", id=obsolete["id"], rev=obsolete["rev"], progress=0)
        rejected(a, type="limit_continue", id=obsolete["id"], rev=obsolete["rev"], enabled=True)
        ask("twice")
        ask("question", text="progress-pause", expected="done")
        request(a, type="turn", id="chat-question", profile="claude", text="quota-cut", nonce="second")
        until(a, "chat-question", "error")
        ask("manual")
        request(b, type="turn", id="chat-manual", profile="claude", text="manual", nonce="new-turn")
        until(b, "chat-manual", "done")
        assert "limitPause" not in body("manual")["session"]
        assert ask("unknown", text="quota-unknown")["limitPause"]["resetAt"] is None
        print("PASS all five protocol paths, remote override and stale controls")
        server.stdin.close()
        assert server.wait(6) == 0
        server, _ = start()
        assert body("claude", b)["session"]["limitPause"]["selected"]
        assert request(b, type="snapshot")["limitContinueSince"] == stamp
        # The server must make progress without a client poll.
        time.sleep(11)
        for name in names:
            result = body(name)
            assert result["session"]["status"] == "done", (name, result["messages"][-1])
            assert "limitPause" not in result["session"]
            sent = [r for r in result["messages"] if r["role"] == "user"]
            assert len(sent) == 2 and sent[0]["text"] == "quota-cut"
            assert sent[1]["text"].startswith("Лимит обновился.") and sent[1]["nonce"].startswith("limit-")
        print("PASS restart and unattended continuation for Claude, Kimi, OMP and both Codex adapters")
        for name in ("before", "cancel", "stopped", "unknown", "manual", "question"):
            assert not any(m.get("nonce", "").startswith("limit-") for m in body(name)["messages"])
        run = next(r for r in request(b, type="snapshot")["runs"] if r["id"] == "chat-question")
        assert run["questionRev"] and run["events"][-1]["interruption"] == "usageLimit"
        assert body("twice")["session"]["limitPause"]["selected"] is False
        assert all(t["id"] != obsolete["id"] for t in request(b, type="snapshot")["chats"])
        request(b, type="turn", id="chat-global-off", profile="claude", text="quota-cut", nonce="disable")
        until(b, "chat-global-off", "error")
        stamp = request(b, type="limit_default", enabled=False, since=stamp)["limitContinueSince"]
        assert stamp == 0
        time.sleep(10)
        assert len([m for m in body("twice")["messages"] if m["role"] == "user"]) == 2
        assert not any(m.get("nonce", "").startswith("limit-") for m in body("global-off")["messages"])
        print("PASS old pauses, stop, delete, manual replacement, open question, unknown reset, cancellation and repeated 429")


if __name__ == "__main__":
    test()
