"""Riff with a disposable Kimi ACP transport. No provider, account or real chat."""
import json
import sys
import time
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory


def fixture():
    def send(**msg):
        print(json.dumps({"jsonrpc": "2.0", **msg}), flush=True)

    def update(event, **fields):
        send(method="session/update", params={
            "sessionId": "fixture",
            "update": {"sessionUpdate": event, **fields},
        })

    def chunk(body):
        update("agent_message_chunk", content={"type": "text", "text": body})

    def observed(text):
        with Path("events").open("a") as out:
            print(text, file=out)

    observed("start")
    previous = None
    ids = set()
    attempts = 0
    busy = {"code": -32600, "data": {"code": "turn.agent_busy"},
            "message": "Invalid request: another turn is already in progress"}
    for line in sys.stdin:
        req = json.loads(line)
        seq = req["id"]
        assert seq not in ids
        ids.add(seq)
        if req["method"] == "initialize":
            capabilities = req["params"]["clientCapabilities"]
            if sys.argv[1] == "kimi":
                assert capabilities["session"]["notices"] == {}
            else:
                assert "session" not in capabilities
            send(id=seq, result={"protocolVersion": 1,
                                 "agentInfo": {"name": "Kimi Code CLI", "version": "2.11.0"}})
            continue
        if req["method"] == "session/new":
            send(id=seq, result={"sessionId": "fixture"})
            continue
        assert req["method"] == "session/prompt"
        p = req["params"]
        assert p["sessionId"] == "fixture"
        name = p["prompt"][0]["text"].splitlines()[-1]
        observed("request " + name)
        if name in ("race", "occupied"):
            attempts += 1
            if attempts == 1:
                # Between the write and the refusal a previous notification may update its tool.
                if name == "race":
                    update("tool_call_update", toolCallId="late", status="completed")
                    update("agent_thought_chunk", content={"type":"text","text":"..."})
                    send(id=seq, error=busy)
                else:
                    send(id=seq, error=dict(busy, data={"code":"session.occupied"}))
                continue
            assert attempts == 2
        if name in ("provider.api_error", "compaction.failed", "records.write_failed",
                    "model.not_configured", "unsafe", "unknown", "broken", "refusal",
                    "cancelled", "max_tokens", "max_turn_requests", "provider.filtered"):
            if name in ("refusal", "cancelled", "max_tokens", "max_turn_requests"):
                send(id=seq, result={"stopReason":name})
            elif name == "broken":
                send(id=seq, result={})
            else:
                code = "private-fixture" if name == "unknown" else name
                if name == "unsafe":
                    update("tool_call", toolCallId="new", title="Bash", kind="execute")
                    code = "turn.agent_busy"
                send(id=seq, error={"code":-32603, "message":"private-fixture","data":{"code":code}})
            continue
        if name == "native-retry":
            update("notice", severity="warning", title="Model request failed; retrying (attempt 2)",
                   description="private-fixture")
        if name in ("after-text", "silent"):
            attempts += 1
            if attempts == 1:
                send(id=seq, error=busy)
                chunk("background ")
                chunk("complete")
                continue
            assert attempts == 2
            if name != "silent":
                chunk("actual ")
                chunk("answer")
            send(id=seq, result={"stopReason": "end_turn"})
            continue
        if name == "background":
            update("tool_call", toolCallId="task", title="TaskOutput", kind="other")
            update("tool_call_update", toolCallId="task", status="completed")
        if name in ("next", "after-buffer"):
            attempts += 1
            if previous is not None:
                assert p == previous
            previous = p
            if attempts <= 2:
                send(id=seq, error=busy)
                update("usage_update", used=64, size=8192)
                if name == "after-buffer":
                    update("tool_call_update", toolCallId="late", status="completed")
                continue
            assert attempts == 3
            # A late duplicate response must not trigger a fourth request.
            send(id=seq - 1, error=busy)
            chunk("Compacting conversation context…")
            chunk("Compaction completed.\n- Messages compacted: 120\n"
                  "- Tokens before: 124,000\n- Tokens after: 5,500")
        if name == "after-wait":
            attempts += 1
            if attempts == 1:
                send(id=seq, error=busy)
                continue
            assert attempts == 2
            chunk("action observed")
            send(id=seq, error=busy)
            continue
        if name in ("stop", "omp", "auth", "text", "late", "partial", "stale", "both", "context", "network", "missing"):

            if name == "partial":
                update("tool_call", toolCallId="executed", title="TaskOutput", kind="other")
            err = dict(busy)
            if name == "auth":
                err = {"code": -32000, "message": "Authentication required: private-fixture"}
            if name == "text":
                err = {"code": -32600, "message": "turn.agent_busy private-fixture"}
            if name == "late":
                err["code"] = -32603
            if name == "stale":
                err["data"] = {"code": "session.stale"}
            if name == "missing":
                del err["message"]
            if name in ("context", "network"):
                err["code"] = -32603
                code = "context.overflow" if name == "context" else "provider.connection_error"
                err["data"] = {"code": code}
            send(id=seq, error=err, **({"result": {}} if name == "both" else {}))
            continue
        if name == "disconnect":
            return
        if name == "literal":
            chunk("Compacting conversation context… is a status, not a command.")
        else:
            chunk("answer " + name)
        observed("accepted " + name)
        send(id=seq, result={"stopReason": "end_turn"})
        if name == "buffer":
            # The agent can emit a background event between user turns,
            # after it has already answered the previous prompt.
            update("tool_call", toolCallId="late", title="TaskOutput", kind="other")
            Path("queued_background").touch()


if __name__ == "__main__" and sys.argv[-1] == "acp":
    fixture()
    sys.exit(0)

from network import machine, link
from roundtrip import request, until


def run():
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp) / "host"
        profiles = [{"id": a, "label": a, "tools": a,
                     "argv": [sys.executable, str(Path(__file__).resolve()), a]}
                    for a in ("kimi", "omp")]
        _, env, codes = machine(stack, root, profiles=profiles)
        a, b = [link(stack, env, x)[0] for x in codes]

        def send(sid, name):
            return request(a, type="turn", id=sid, profile="omp" if name == "omp" else "kimi",
                           text=name, nonce="n-" + name)

        def events():
            return (root / "events").read_text().splitlines()

        def wait_notice(sid):
            deadline = time.monotonic() + 6
            while time.monotonic() < deadline:
                view = request(b, type="chat", id=sid)
                if view["session"]["status"] == "error":
                    raise AssertionError("busy became a failed turn: " + view["messages"][-1]["text"])
                if any(m["role"] == "notice" and "Kimi" in m["text"] for m in view["messages"]):
                    return
                time.sleep(.025)
            raise AssertionError("missing waiting notice")

        sid = "chat-background"
        send(sid, "background")
        until(b, sid, "done")
        send(sid, "next")
        wait_notice(sid)
        assert send(sid, "next")["duplicate"]
        send(sid, "tail")
        messages = until(b, sid, "done")
        assert [m["text"] for m in messages if m["role"] == "user"] == ["background", "next", "tail"]
        assert [m["text"] for m in messages if m["role"] == "assistant"] == [
            "answer background", "answer next", "answer tail"]
        notices = [m["text"] for m in messages if m["role"] == "notice"]
        assert len([n for n in notices if "ждёт" in n]) == 1
        assert "Контекст сокращён" in notices
        assert events() == ["start", "request background", "accepted background",
                            "request next", "request next", "request next", "accepted next",
                            "request tail", "accepted tail"]
        send(sid, "literal")
        assert until(b, sid, "done")[-1]["text"].startswith("Compacting conversation context… is")
        print("PASS background, two refusals before acceptance, same process, queue and compaction")

        sid = "chat-buffer"
        send(sid, "buffer")
        until(b, sid, "done")
        deadline = time.monotonic() + 3
        while not (root / "queued_background").exists():
            assert time.monotonic() < deadline
            time.sleep(.025)
        # Allow the host's pipe reader to buffer the already flushed frame.
        time.sleep(.15)
        send(sid, "after-buffer")
        wait_notice(sid)
        rows = until(b, sid, "done")
        assert [m["text"] for m in rows if m["role"] == "assistant"] == [
            "answer buffer", "answer after-buffer"]
        assert any(m["role"] == "tool" and m["text"] == "TaskOutput" for m in rows)
        assert events().count("request after-buffer") == 3
        assert events().count("accepted after-buffer") == 1
        print("PASS buffered background before send and tool updates during backoff")

        for name in ("after-text", "silent"):
            sid = "chat-" + name
            send(sid, name)
            rows = until(b, sid, "done")
            expected = [] if name == "silent" else ["actual answer"]
            assert [m["text"] for m in rows if m["role"] == "assistant"] == [
                "background complete", *expected]
            view = request(b, type="chat", id=sid)
            assert view["session"]["lastPublic"] == "".join(expected)
            assert events().count("request " + name) == 2
        print("PASS background text is separate and never becomes the next turn's result")

        for name in ("auth", "text", "late", "partial", "stale", "disconnect", "both", "omp",
                     "context", "network", "missing"):
            sid = "chat-" + name
            send(sid, name)
            rows = until(b, sid, "error")
            assert "private-fixture" not in str(rows)
            assert events().count("request " + name) == 1
            if name == "auth":
                assert "авторизац" in rows[-1]["text"]
            if name == "context":
                assert "контекст" in rows[-1]["text"]
            if name == "network":
                assert "связь" in rows[-1]["text"]
        send("chat-after-wait", "after-wait")
        rows = until(b, "chat-after-wait", "error")
        assert any(row["text"] == "action observed" for row in rows)
        assert events().count("request after-wait") == 2
        print("PASS no replay on auth, text, failure, tool activity, stale, EOF, ambiguous or OMP")

        for name in ("race", "occupied", "native-retry"):
            sid = "chat-" + name
            send(sid, name)
            rows = until(b, sid, "done")
            assert rows[-1]["text"] == "answer " + name
            assert "private-fixture" not in str(rows)
            assert any(r["role"] == "notice" and "Kimi" in r["text"] for r in rows)
            assert events().count("accepted " + name) == 1
            assert events().count("request " + name) == (1 if name == "native-retry" else 2)
        print("PASS late tool completion during rejection, short occupancy, native retry, once each")

        for name, marker in {
            "provider.api_error": "provider.api_error", "compaction.failed": "compaction.failed",
            "records.write_failed": "records.write_failed", "model.not_configured": "model.not_configured",
            "unknown": "-32603", "broken": "stopReason", "unsafe": "turn.agent_busy",
            "refusal": "refusal", "provider.filtered": "provider.filtered",
            "cancelled": "cancelled", "max_tokens": "max_tokens", "max_turn_requests": "max_turn_requests",
        }.items():
            sid = "chat-" + name
            send(sid, name)
            rows = until(b, sid, "error")
            assert marker in rows[-1]["text"] and "private-fixture" not in str(rows)
            assert events().count("request " + name) == 1
        print("PASS specific safe reasons and no replay after provider, storage or protocol errors")

        sid = "chat-stop"
        send(sid, "stop")
        wait_notice(sid)
        request(b, type="stop", id=sid)
        rows = until(b, sid, "error")
        assert rows[-1]["text"] == "Остановлено"
        assert events().count("request stop") == 1
        print("PASS cancellation during backoff")


if __name__ == "__main__":
    run()
