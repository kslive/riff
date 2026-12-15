"""Provide a real two-host Cove bridge on stdio to the Playwright test.

Only synthetic profiles in a fresh HOME. No actual user/provider credentials,
invites, or HTTP server are shared with the browser.
"""

from pathlib import Path
from contextlib import ExitStack
from tempfile import TemporaryDirectory
import sys
import json
from network import line, link, machine, request
from roundtrip import until


def main():
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp)
        primary, env, codes = machine(stack, root / "Studio", True)
        secondary, leafenv, others = machine(stack, root / "Mini")
        session, meta = link(stack, env, codes[0])
        monitor, description = link(stack, leafenv, others[0])
        assert line(primary, "link " + others[1])["host"] == description["host"]
        (root / "Mini" / "books").mkdir()
        request(
            session,
            type="turn",
            id="chat-main",
            profile="claude",
            text="first",
            nonce="start1",
        )
        request(
            monitor,
            type="turn",
            id="chat-shared",
            profile="codex",
            text="first",
            nonce="start2",
        )
        until(session, "chat-main", "done")
        until(monitor, "chat-shared", "done")
        paired = False
        print("ready", flush=True)
        for raw in sys.stdin:
            command = json.loads(raw)
            op = command.get("op")
            payload = {"error": "unexpected bridge operation"}
            if op == "hosts":
                payload = {"data": [meta] if paired else []}
            elif op == "join" and command.get("code") == "cove1/demo-valid":
                paired = True
                payload = {"data": meta}
            elif op == "peers":
                payload = {"data": []}
            elif op == "ota_check":
                payload = {"data": {"version": "local", "current": 1, "disabled": True}}
            elif op == "call" and command["host"] == meta["host"]:
                value = line(session, json.dumps(command["request"]))
                payload = (
                    value
                    if isinstance(value, dict) and "error" in value
                    else {"data": value}
                )
            print(json.dumps(payload), flush=True)


if __name__ == "__main__":
    main()
