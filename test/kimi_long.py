"""First sends to Kimi across a paired Mac, using only two disposable Riff hosts."""
import hashlib
import json
import sys
import time
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def fixture():
    def reply(**data):
        print(json.dumps({"jsonrpc": "2.0", **data}), flush=True)

    for line in sys.stdin:
        req = json.loads(line)
        if req["method"] == "initialize":
            reply(id=req["id"], result={"protocolVersion": 1})
        elif req["method"] == "session/new":
            reply(id=req["id"], result={"sessionId": "fixture"})
        else:
            assert req["method"] == "session/prompt"
            text = req["params"]["prompt"][0]["text"].split("BEGIN_TEST\n")[-1]
            with Path("accepted").open("a") as out:
                print(digest(text), file=out)
            if text == "hold":
                deadline = time.monotonic() + 15
                while not Path("release").exists():
                    assert time.monotonic() < deadline
                    time.sleep(.025)
            reply(method="session/update", params={
                "sessionId": "fixture", "update": {"sessionUpdate": "agent_message_chunk",
                                                   "content": {"type": "text", "text": digest(text)}}})
            reply(id=req["id"], result={"stopReason": "end_turn"})


if __name__ == "__main__" and sys.argv[-1] == "acp":
    fixture()
    sys.exit(0)

from network import machine, link, line, route
from roundtrip import until


def run():
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp).resolve()
        primary, env, codes = machine(stack, root / "Primary", True)
        remote = link(stack, env, codes[0])[0]
        profiles = [{"id": "kimi", "label": "Kimi", "tools": "kimi",
                     "argv": [sys.executable, str(Path(__file__).resolve())]}]
        leaf = root / "Leaf"
        _, other, invites = machine(stack, leaf, profiles=profiles)
        host = line(primary, "link " + invites[0])["host"]
        local = link(stack, other, invites[1])[0]
        sid = "chat-1234567890abcdefabcdef12"

        def send(nonce, text):
            return route(remote, host, type="turn", id=sid, profile="kimi", nonce=nonce, text=text)

        def chat():
            return route(remote, host, type="chat", id=sid)

        def edit(old, new):
            return route(remote, host, type="queue", id=sid, action="edit", nonce="tail",
                         expectedText=old, text=new)

        def reject(fn, reason):
            try:
                fn()
            except AssertionError as exc:
                assert reason in str(exc), str(exc)[:96]
                return
            raise AssertionError("request should have failed")

        prefix = "BEGIN_TEST\n"
        first = prefix + "я" * 8187
        assert len(first.encode()) == 16385
        send("abcdefabcdef123456789012", first)
        assert send("abcdefabcdef123456789012", first)["duplicate"]
        rows = until(local, sid, "done")
        assert [m["text"] for m in rows if m["role"] == "user"] == [first]
        assert rows[-1]["text"] == digest(first[len(prefix):])
        print("PASS first Kimi send over 16384 bytes, duplicate suppressed", flush=True)

        limit = 128 * 1024
        long = prefix + "🧪\n" + "я" * ((limit - len(prefix) - 5) // 2)
        assert len(long.encode()) == limit
        reject(lambda: send("bad nonce", first), "invalid turn")
        reject(lambda: send("max", long + "x"), ".txt")
        reject(lambda: send("controls", "a" + "\x01" * (limit // 2)), "управляющих")
        send("max", long)
        rows = until(local, sid, "done")
        assert [m["text"] for m in rows if m["role"] == "user"] == [first, long]
        assert rows[-1]["text"] == digest(long[len(prefix):])
        print("PASS UTF-8 limit, single history row, oversized draft retry, nonce validation", flush=True)

        send("hold", prefix + "hold")
        until(local, sid, "working")
        send("tail", "old")
        edit("old", long)
        reject(lambda: edit(long, long + "x"), ".txt")
        assert chat()["queue"][0]["text"] == long
        # A full queue must still fit a chat reply over the routed connection.
        for i in range(5):
            send("extra-" + str(i), '"' * limit)
        assert len(chat()["queue"]) == 6
        for i in range(5):
            route(remote, host, type="queue", id=sid, action="remove", nonce="extra-" + str(i),
                  expectedText='"' * limit)
        (leaf / "release").touch()
        until(local, sid, "done")
        send("last", prefix + "ok")
        assert until(local, sid, "done")[-1]["text"] == digest("ok")
        expected = [digest(t) for t in (first[len(prefix):], long[len(prefix):], "hold", long[len(prefix):], "ok")]
        assert (leaf / "accepted").read_text().splitlines() == expected
        print("PASS queue edit, preservation after rejection, short follow-up and exact delivery", flush=True)


if __name__ == "__main__":
    run()
