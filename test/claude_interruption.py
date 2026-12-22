"""Verify graceful cancellation, native session identity and private error notices."""
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
import time
from network import link, machine
from roundtrip import request, until


def test():
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp).resolve()
        _, env, codes = machine(stack, root)
        client, _ = link(stack, env, codes[0])
        sid = "chat-interrupt-claude"

        def send(key, **params):
            return request(client, type="turn", id=sid, profile="claude", nonce=key,
                           text="claude-check-" + key, **params)

        send("hold")
        end = time.monotonic() + 6
        while request(client, type="chat", id=sid)["messages"][-1]["text"] != "working":
            assert time.monotonic() < end
            time.sleep(0.03)
        send("error", interrupt=True, now="hold")
        messages = until(client, sid, "error")
        assert any("прерван новым сообщением" in m["text"] for m in messages)
        assert "ограничении запросов" in messages[-1]["text"]
        assert "private-fixture" not in str(messages)
        assert request(client, type="chat", id=sid, sessionId=True)["id"] == "local-1234567"
        assert send("error")["duplicate"]
        send("lost")
        assert "закрыл поток" in until(client, sid, "error")[-1]["text"]
        send("resume")
        assert until(client, sid, "done")[-1]["text"] == "ok-claude-check-resume"
        run = next(r for r in request(client, type="snapshot")["runs"] if r["id"] == sid)
        assert run["total"] == 3
        print("PASS Claude interrupt, failed resume without leaking diagnostics, original session restored with a plan")
        send("background")
        messages = until(client, sid, "done")
        assert messages[-1]["text"] == "ok-claude-check-background"
        assert sum(m["text"] == "claude-check-background" for m in messages) == 1
        assert send("background")["duplicate"]
        send("background-limit")
        assert "ограничении запросов" in until(client, sid, "error")[-1]["text"]
        send("background-only")
        messages = until(client, sid, "error")
        assert "закрыл поток" in messages[-1]["text"]
        assert "private-fixture" not in str(messages)
        assert request(client, type="chat", id=sid, sessionId=True)["id"] == "local-1234567"
        print("PASS background and child results keep stdin open, actual failure and missing final result stay visible")
        for case in ("slow", "fast", "quiet", "idle"):
            send("watch-" + case)
            messages = until(client, sid, "done")
            assert sum(m["text"] == "observing-" + case for m in messages) == 1
            last = "observing-" if case in ("idle", "quiet") else "finished-"
            assert messages[-1]["text"] == last + case
            assert send("watch-" + case)["duplicate"]
        print("PASS Claude keeps one stream through long and fast jobs, silent notifications and idle exit")
        for case, reason in (("limit", "ограничении запросов"), ("exit", "завершился с ошибкой"),
                             ("missing", "без результата"), ("lost", "во время фоновой работы")):
            send("watch-" + case)
            messages = until(client, sid, "error")
            assert reason in messages[-1]["text"]
            assert "private-fixture" not in str(messages)
        print("PASS follow-up errors, nonzero exit, missing result and lost background work remain visible")
        send("watch-interrupt")
        end = time.monotonic() + 6
        while request(client, type="chat", id=sid)["messages"][-1]["text"] != "observing-interrupt":
            assert time.monotonic() < end
            time.sleep(0.03)
        send("after-watch", interrupt=True, now="watch-interrupt")
        messages = until(client, sid, "done")
        assert messages[-1]["text"] == "ok-claude-check-after-watch"
        assert sum(m["text"] == "claude-check-after-watch" for m in messages) == 1
        assert request(client, type="chat", id=sid, sessionId=True)["id"] == "local-1234567"
        print("PASS interruption after first result stops the watcher and resumes the same session once")


if __name__ == "__main__":
    test()
