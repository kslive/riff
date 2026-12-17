"""Slow MCP startup must not take a host offline, duplicate a turn or block stop.
Set RIFF_TEST_RESUME_SECONDS=62 to exercise the previous timeout boundary.
"""

import json
import os
import sys
import time
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory


def serve():
    root = Path.home()
    for line in sys.stdin:
        req = json.loads(line)
        method = req["method"]
        if "id" not in req:
            continue
        result = {}
        if method in ("thread/resume", "thread/start"):
            if method == "thread/resume":
                assert req["params"]["threadId"] == "example"
                (root / "waiting").touch()
                time.sleep(float((root / "delay").read_text()))
            result = {"thread": {"id": "example"}}
        elif method == "turn/start":
            with (root / "calls").open("a") as f:
                print(req["params"]["model"], file=f)
            result = {"turn": {"id": "1"}}
        print(json.dumps({"id": req["id"], "result": result}), flush=True)
        if method == "turn/start":
            for event, status in [("started", "inProgress"), ("completed", "completed")]:
                params = {"threadId": "example", "turn": {"id": "1", "status": status}}
                print(json.dumps({"method": "turn/" + event, "params": params}), flush=True)


def check():
    from network import machine, link, request
    from roundtrip import until

    delay = float(os.getenv("RIFF_TEST_RESUME_SECONDS", "0.5"))
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp).resolve()
        profile = dict(
            id="codex", label="Codex", tools="codex", model="first", models=["second"],
            argv=[sys.executable, str(Path(__file__).resolve()), "serve"],
        )
        _, env, codes = machine(stack, root, profiles=[profile])
        a, b = [link(stack, env, code)[0] for code in codes]
        sid = "chat-resume"

        def send(key, model):
            request(a, type="turn", id=sid, profile="codex", model=model, nonce=key, text=key)

        send("initial", "first")
        until(b, sid, "done")
        (root / "delay").write_text(str(delay))
        send("resumed", "second")
        start = time.monotonic()
        while True:
            request(a, type="snapshot")
            state = request(b, type="chat", id=sid)["session"]
            if state["status"] == "done":
                break
            assert state["status"] == "working" and time.monotonic() - start < delay + 8
            time.sleep(0.1)
        assert time.monotonic() - start >= delay - 0.1
        (root / "waiting").unlink()
        (root / "delay").write_text("90")
        send("cancelled", "first")
        start = time.monotonic()
        while not (root / "waiting").exists():
            assert time.monotonic() - start < 5
            time.sleep(0.03)
        request(b, type="stop", id=sid)
        until(a, sid, "error")
        assert time.monotonic() - start < 5
        assert (root / "calls").read_text().splitlines() == ["first", "second"]
        print(f"PASS {delay:g}s resume with concurrent snapshots, exact-once submission and cancellation")


if __name__ == "__main__":
    if sys.argv[1] == "serve":
        serve()
    else:
        check()
