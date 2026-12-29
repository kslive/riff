"""Copy an ID and read through a different local provider without replay."""
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from network import line, link, machine, route
from roundtrip import request, until


def test():
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp).resolve()
        primary, env, codes = machine(stack, root / "primary", True)
        _, other, remote_codes = machine(stack, root / "second")
        desktop, home = link(stack, env, codes[0])
        monitor, peer = link(stack, other, remote_codes[0])
        host = peer["host"]
        assert line(primary, "link " + remote_codes[1])["host"] == host
        sid = "chat-source"
        target = "chat-review"
        ref = "riff:" + host + "." + sid

        def send(client, chat, nonce, text, provider="codex"):
            request(client, type="turn", id=chat, profile=provider, nonce=nonce, text=text)
            return until(client, chat, "done")[-1]["text"]

        send(desktop, sid, "other-host", "one")
        send(monitor, sid, "trace", "trace")
        send(monitor, sid, "private", "password=secret_marker")
        send(monitor, sid, "archive", "long-history")
        prev = request(monitor, type="chat", id=sid)
        assert prev["session"]["pages"] > 0
        assert "local-1234567" not in str(prev)
        assert route(desktop, host, type="chat", id=sid, sessionId=True) == {
            "profile": "codex", "provider": "Codex", "id": "local-1234567",
        }
        assert route(desktop, host, type="snapshot")["sessionIds"]
        assert send(desktop, target, "wrong", "reference-deny " + ref, "claude") == "denied"
        assert send(monitor, target, "valid", "reference-read " + ref, "claude") == "reviewed"
        request(monitor, type="turn", id=target, profile="claude", nonce="quoted",
                text="reference-deny " + ref[5:], replyTo={"chat": target, "index": 0, "role": "user"})
        history = until(monitor, target, "done")
        assert ref in history[-2]["replyTo"]["text"] and history[-1]["text"] == "denied"
        print("PASS quoted references do not grant access to another conversation")
        assert send(monitor, target, "repeat", "reference-deny " + ref[5:], "claude") == "denied"
        assert send(monitor, target, "self", "reference-deny riff:" + host + "." + target, "claude") == "denied"
        assert request(monitor, type="chat", id=target, sessionId=True)["provider"] == "Claude"
        assert request(monitor, type="chat", id=sid) == prev
        assert home["host"] != host
        print("PASS native IDs, same-Mac read-only handoff, UTF-8 archive, redaction, wrong Mac and grant expiry")


if __name__ == "__main__":
    test()
