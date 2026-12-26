"""Kimi ACP interruption, cold resume and pre-prompt failures. Test accounts are never used."""
import json
import sys
import time
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory


def serve():
    def record(text):
        with Path("trace").open("a") as out:
            print(text, file=out)

    def send(**frame):
        print(json.dumps({"jsonrpc": "2.0", **frame}), flush=True)

    def chunk(body):
        send(method="session/update", params={"sessionId": "fixture", "update": {
            "sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": body},
        }})

    case = Path("case").read_text()
    record("start")
    mode = "default"
    for line in sys.stdin:
        req = json.loads(line)
        method = req["method"]
        n = req.get("id")
        p = req["params"]
        if method == "initialize":
            if case in ("slow", "stop-init"):
                time.sleep(31)
            caps = {"promptCapabilities": {"image": True}, "loadSession": True}
            if case != "legacy":
                caps["sessionCapabilities"] = {"resume": {}}
            send(id=n, result={"protocolVersion": 1, "agentCapabilities": caps})
        elif method in ("session/new", "session/load", "session/resume", "session/set_config_option"):
            if method == "session/set_config_option":
                mode = p["value"]
                record("mode " + mode)
                if mode == "auto" and case.startswith("setup-"):
                    if case == "setup-denied":
                        send(id=n, error={"code": -32602, "message": "private-fixture"})
                        continue
                    if case == "setup-always" or not Path("dropped").exists():
                        Path("dropped").touch()
                        return
                if mode == "default" and case.startswith("reset-"):
                    if case == "reset-denied":
                        send(id=n, error={"code": -32602, "message": "private-fixture"})
                        continue
                    return
            else:
                record(method)
            if method != "session/new":
                assert p["sessionId"] == "fixture"
            if method == "session/load":
                # Old replay can contain a frame too large for the host.
                chunk("history" if case == "legacy" else "x" * (4 * 1024 * 1024))
            if case in ("resume-error", "reopen-error") and method == "session/resume":
                send(id=n, error={"code": -32602, "message": "private-fixture"})
                continue
            if case == "wrong-session" and method == "session/resume":
                send(id=n, result={"sessionId":"unrelated"})
                continue
            send(id=n, result={"sessionId": "fixture", "configOptions": [{
                "id": "mode", "category": "mode", "currentValue": mode,
                "options": [{"value": i} for i in ("default", "yolo", "auto")],
            }]})
        elif method == "session/prompt":
            assert p["sessionId"] == "fixture"
            name = p["prompt"][0]["text"].splitlines()[-1]
            record(name + " " + mode)
            if name == "recover":
                assert mode == "auto" and p["prompt"][1]["data"] == "YWJj"
                if case == "lost-receipt":
                    record("executed")
                    return
                if not Path("refused").exists() or case == "stale-again":
                    Path("refused").touch()
                    if case == "stale-after-action":
                        chunk("started")
                    code = "turn.agent_busy" if case == "lost-wait" else "session.stale"
                    send(id=n, error={"code": -32600, "message": "private-fixture", "data":{"code":code}})
                    if case == "lost-wait":
                        return
                    continue
                record("executed")
            if name == "running":
                chunk("first")
                line = sys.stdin.readline()
                if not line:
                    return
                cancel = json.loads(line)
                assert cancel == {"jsonrpc": "2.0", "method": "session/cancel",
                                  "params": {"sessionId": "fixture"}}
                record("cancel")
                if case == "stop-running":
                    time.sleep(8)
                if case != "warm":
                    return
                chunk("late reply")
                send(id=n, result={"stopReason": "cancelled"})
                continue
            if name == "image":
                assert p["prompt"][1]["data"] == "YWJj"
                if case.startswith("reset-"):
                    while not Path("unblock").exists():
                        time.sleep(.02)
            chunk("accepted " + name)
            send(id=n, result={"stopReason": "end_turn"})
            if name == "exit":
                return
        else:
            raise AssertionError(method)


if __name__ == "__main__" and sys.argv[-1] == "acp":
    serve()
    sys.exit(0)

from network import machine, link
from roundtrip import request, until


def run(case):
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp) / "host"
        profiles = [{"id": "kimi", "tools": "kimi", "label": "Kimi",
                     "argv": [sys.executable, str(Path(__file__).resolve())]}]
        _, env, codes = machine(stack, root, profiles=profiles, extra=["--terminal"])
        (root / "case").write_text(case)
        a, b = [link(stack, env, x)[0] for x in codes]
        sid = "chat-interrupt"

        def send(name, **options):
            return request(a, type="turn", id=sid, profile="kimi", text=name, nonce=name, **options)

        def trace():
            file = root / "trace"
            return file.read_text().splitlines() if file.exists() else []

        def wait_for(pred, seconds=6):
            end = time.monotonic() + seconds
            while time.monotonic() < end:
                view = request(b, type="chat", id=sid)
                if pred(view):
                    return view
                time.sleep(.04)
            raise AssertionError((case, trace()))

        if case in ("slow", "stop-init"):
            send("slow")
            wait_for(lambda v: "start" in trace())
            if case == "stop-init":
                request(b, type="stop", id=sid)
                view = wait_for(lambda v: v["session"]["status"] == "error", 3)
                assert view["messages"][-1]["text"] == "Остановлено"
                assert trace() == ["start"]
            else:
                view = wait_for(lambda v: v["session"]["status"] != "working", 45)
                assert view["session"]["status"] == "done", view["messages"][-1]["text"]
                assert trace().count("slow default") == 1
        elif case == "stop-running":
            send("running")
            wait_for(lambda v: v["messages"][-1]["text"] == "first")
            request(b, type="stop", id=sid)
            view = wait_for(lambda v: v["session"]["status"] == "error", 1.8)
            assert view["messages"][-1]["text"] == "Остановлено"
            assert trace().count("cancel") == 1
        elif case in ("stale", "stale-again", "lost-wait", "lost-receipt",
                      "wrong-session", "reopen-error", "stale-after-action"):
            send("seed")
            until(b, sid, "done")
            send("recover", permissionMode="full-access", files=[{"name":"a.jpg","body":"YWJj"}])
            success = case in ("stale", "lost-wait")
            rows = until(b, sid, "done" if success else "error")
            assert "private-fixture" not in str(rows)
            assert trace().count("session/new") == 1
            assert trace().count("session/resume") == int(case not in ("lost-receipt", "stale-after-action"))
            assert trace().count("recover auto") == (2 if success or case == "stale-again" else 1)
            assert trace().count("executed") == int(success or case == "lost-receipt")
            assert len([r for r in rows if r["role"] == "user"]) == 2
            if success:
                assert trace()[-1] == "mode default"
                assert rows[-1]["text"] == "accepted recover"
                send("tail")
                assert until(b, sid, "done")[-1]["text"] == "accepted tail"
                assert trace().count("tail default") == 1
        elif case.startswith(("setup-", "reset-")):
            send("seed")
            until(b, sid, "done")
            send("image", permissionMode="full-access", files=[{"name":"a.jpg","body":"YWJj"}])
            if case.startswith("reset-"):
                wait_for(lambda _: "image auto" in trace())
                send("tail", permissionMode="ask")
                (root / "unblock").touch()
            failed = case in ("setup-always", "setup-denied")
            rows = until(b, sid, "error" if failed else "done")
            assert "private-fixture" not in str(rows)
            assert trace().count("session/new") == 1
            assert trace().count("session/resume") == int(case != "setup-denied")
            assert trace().count("image auto") == int(not failed)
            if not failed:
                if case == "setup-exit":
                    assert trace()[-1] == "mode default"
                    send("tail", permissionMode="ask")
                    rows = until(b, sid, "done")
                assert trace().count("tail default") == 1
                assert [m["text"] for m in rows if m["role"] == "assistant"] == [
                    "accepted seed", "accepted image", "accepted tail"]
        elif case == "idle":
            send("exit")
            until(b, sid, "done")
            time.sleep(.3)
            send("next")
            assert until(b, sid, "done")[-1]["text"] == "accepted next"
            assert trace().count("session/resume") == 1
            assert trace().count("next default") == 1
        else:
            send("seed")
            until(b, sid, "done")
            send("running", permissionMode="full-access")
            wait_for(lambda v: v["messages"][-1]["text"] == "first")
            send("image", now="running", interrupt=True, permissionMode="ask",
                 files=[{"name": "a.jpg", "body": "YWJj"}])
            if case == "resume-error":
                rows = until(b, sid, "error")
                assert "Kimi" in rows[-1]["text"] and "private-fixture" not in str(rows)
                assert trace().count("session/resume") == 1 and "image default" not in trace()
            else:
                rows = until(b, sid, "done")
                assert [m["text"] for m in rows if m["role"] == "assistant"] == [
                    "accepted seed", "first", "accepted image"]
                assert trace().count("image default") == 1
                assert trace().count("cancel") == 1
                assert trace().count("start") == (1 if case == "warm" else 2)
                assert trace().count("session/load") == int(case == "legacy")
                assert trace().count("session/resume") == int(case == "cold")
                if case == "warm":
                    assert trace()[-2:] == ["mode default", "image default"]
        print("PASS Kimi", case, trace(), flush=True)


if __name__ == "__main__":
    for case in sys.argv[2:] or ("warm", "cold", "legacy", "idle", "resume-error", "stop-init", "stop-running",
                                 "stale", "stale-again", "lost-wait", "lost-receipt", "wrong-session",
                                 "reopen-error", "stale-after-action", "setup-exit", "setup-always",
                                 "setup-denied", "reset-exit", "reset-denied"):
        run(case)
