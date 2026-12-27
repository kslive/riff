"""Kimi 2.11 ACP can deliver the actual answer AFTER the prompt's end_turn."""
import json
import select
import sys
import time
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory


def fixture():
    def send(**frame):
        print(json.dumps({"jsonrpc": "2.0", **frame}), flush=True)

    def update(event, session="test", **fields):
        send(method="session/update", params={"sessionId": session,
             "update": {"sessionUpdate": event, **fields}})

    def text(value, session="test"):
        update("agent_message_chunk", session, content={"type":"text", "text":value})

    def usage():
        update("usage_update", used=43, size=8192)

    def notify():
        text("wrong", "another-session")
        text("result ")
        text("received")
        usage()

    mode = "default"
    case = Path("case").read_text()

    def configure(r):
        nonlocal mode
        if r["method"] == "session/set_config_option":
            mode = r["params"]["value"]
            if mode == "default":
                Path("reset").touch()
        send(id=r["id"], result={"sessionId":"test","configOptions":[
             {"id":"mode","category":"mode","currentValue":mode,
              "options":[{"value":v} for v in ("default","auto","yolo")]}]})

    def wait_for_signal(marker):
        # A notification follows the command, independently of any mode RPC.
        # Keep accepting configuration while it runs, as Kimi Code does.
        while not Path(marker).exists():
            if not select.select([sys.stdin], [], [], .02)[0]:
                continue
            line = sys.stdin.readline()
            if not line:
                return False
            msg = json.loads(line)
            if msg["method"] == "session/cancel":
                return False
            assert msg["method"] == "session/set_config_option", msg["method"]
            configure(msg)
        return True

    def notification():
        Path("waiting").touch()
        if case == "disconnect" or (case != "fast" and not wait_for_signal("release")):
            return False
        with Path("background").open("a") as out:
            print(mode, file=out)
        if case == "permission":
            # Provider restrictions still require a real decision, even in auto.
            send(method="session/request_permission", id=800, params={"sessionId":"test",
                 "toolCall":{"title":"isolated test","kind":"execute"},
                 "options":[{"optionId":"yes","kind":"allow_once"}]})
            declined = json.loads(sys.stdin.readline())
            assert declined["id"] == 800 and declined["result"]["outcome"]["outcome"] == "cancelled"
        notify()
        if case == "two":
            Path("second").touch()
            if not wait_for_signal("finish"):
                return False
            with Path("background").open("a") as out:
                print(mode, file=out)
            text("second result")
            usage()
        return True

    for line in sys.stdin:
        r = json.loads(line)
        name, seq = r["method"], r.get("id")
        if name == "initialize":
            send(id=seq, result={"protocolVersion":1, "agentInfo":{
                "name":"Kimi Code CLI","version":"2.11.0" if case != "foreign" else "0.0.0"}})
        elif name in ("session/new", "session/set_config_option"):
            configure(r)
        elif name == "session/prompt":
            key = r["params"]["prompt"][0]["text"].splitlines()[-1]
            with Path("received").open("a") as out:
                print(key, mode, file=out)
            if key == "start":
                update("tool_call", toolCallId="0:call", kind="execute", title="Bash", status="pending")
                if case == "denied":
                    send(method="session/request_permission", id=900, params={"sessionId":"test",
                         "toolCall":{"title":"isolated test","kind":"execute","toolCallId":"0:call"},
                         "options":[{"optionId":"yes","kind":"allow_once"}]})
                    denied = json.loads(sys.stdin.readline())
                    assert denied["id"] == 900 and denied["result"]["outcome"]["outcome"] == "cancelled"
                data = {"command":"fixture","run_in_background": case != "ordinary"}
                update("tool_call_update", toolCallId="0:call", kind="execute",
                       status="in_progress", rawInput=data)
                if case == "denied":
                    update("tool_call_update", toolCallId="0:call", status="failed", rawOutput="denied")
                if case in ("fast","failed"):
                    update("tool_call_update", toolCallId="0:call",
                           status="failed" if case == "failed" else "completed")
                if case == "nonzero":
                    update("tool_call_update", toolCallId="0:call", status="failed",
                           rawOutput="Process exited with code 1")
                if case == "two":
                    update("tool_call", toolCallId="0:more", kind="execute", title="Bash", status="pending")
                    for _ in range(2):
                        update("tool_call_update", toolCallId="0:more", kind="execute",
                               status="in_progress", rawInput=data)
                if case == "ordinary":
                    update("tool_call_update", toolCallId="0:other", kind="other",
                           status="in_progress", rawInput={"run_in_background":True})
            text(key + " reply")
            send(id=seq, result={"stopReason":"end_turn"})
            usage()  # completion of the prompt, not of its background follow-up
            if key == "start" and case not in ("foreign","ordinary","failed","denied"):
                if not notification():
                    return
        elif name == "session/cancel":
            return
        else:
            raise AssertionError(name)


if __name__ == "__main__" and sys.argv[-1] == "acp":
    fixture()
    sys.exit(0)

from network import machine, link
from roundtrip import request, until


def run(case):
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp) / "host"
        profile = {"id":"kimi","tools":"kimi","label":"Kimi",
                   "argv":[sys.executable,str(Path(__file__).resolve())]}
        _, env, codes = machine(stack, root, profiles=[profile], extra=["--terminal"])
        (root / "case").write_text(case)
        a, b = [link(stack, env, x)[0] for x in codes]
        sid = "chat-background"

        def send(key, **kw):
            request(a, type="turn", id=sid, profile="kimi", text=key, nonce=key, **kw)

        def wait_for(pred):
            end = time.monotonic() + 4
            while time.monotonic() < end:
                v = request(b, type="chat", id=sid)
                if pred(v["session"]):
                    return v["session"]
                time.sleep(.025)
            raise AssertionError(case)

        send("seed")
        until(b, sid, "done")
        permission = {"ask":"ask","review":"auto"}.get(case, "full-access")
        provider_mode = {"ask":"default","auto":"yolo","full-access":"auto"}[permission]
        send("start", permissionMode=permission)
        if case == "denied":
            s = wait_for(lambda s: s.get("permission"))
            request(a, type="decision", id=sid, request=s["permission"]["id"], approve=False)
        pending = case in ("delayed","queue","cancel","permission","two","nonzero","ask","review")
        if pending or case in ("fast","disconnect"):
            wait_for(lambda _: (root / "waiting").exists())
        if pending:
            time.sleep(.14)
            active = request(b, type="chat", id=sid)["session"]
            assert active["status"] == "working" and active["permissionMode"] == permission, case
            assert not (root / "reset").exists(), (case, "permission reset during background command")
        if case == "cancel":
            request(a, type="stop", id=sid)
            wait_for(lambda s: s["status"] == "error")
            assert request(b, type="chat", id=sid)["messages"][-1]["text"] == "Остановлено"
        elif case == "disconnect":
            rows = until(b, sid, "error")
            assert "Kimi" in rows[-1]["text"]
        else:
            if case == "queue":
                send("tail", permissionMode="ask")
            (root / "release").touch()
            if case == "permission":
                s = wait_for(lambda s: s.get("permission"))
                request(a, type="decision", id=sid, request=s["permission"]["id"], approve=False)
            if case == "two":
                wait_for(lambda _: (root / "second").exists())
                time.sleep(.1)
                assert not (root / "reset").exists(), "permission reset before second result"
                (root / "finish").touch()
            rows = until(b, sid, "done")
            if pending or case == "fast":
                assert (root / "background").read_text().splitlines() == [provider_mode] * (2 if case == "two" else 1)
            assert (root / "reset").exists() == (permission != "ask"), case
            wanted = ["seed reply", "start reply"]
            if pending or case == "fast":
                wanted.append("result received")
            if case == "two":
                wanted.append("second result")
            if case == "queue":
                wanted.append("tail reply")
            assert [r["text"] for r in rows if r["role"] == "assistant"] == wanted, case
            if case != "queue":
                send("tail", permissionMode="ask")
                rows = until(b, sid, "done")
            assert rows[-1]["text"] == "tail reply"
            assert request(b, type="chat", id=sid)["session"]["lastPublic"] == "tail reply"
        delivered = (root / "received").read_text().splitlines()
        assert delivered == ["seed default","start " + provider_mode] + (
            [] if case in ("cancel","disconnect") else ["tail default"])
        print("PASS Kimi background", case, flush=True)


if __name__ == "__main__":
    for name in sys.argv[2:] or ("delayed","fast","queue","permission","cancel",
                                "disconnect","ordinary","failed","foreign","two","nonzero","denied","ask","review"):
        run(name)
