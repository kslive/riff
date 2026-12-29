"""Provide a real two-host Riff bridge on stdio to the Playwright test.

Only synthetic profiles in a fresh HOME. No actual user/provider credentials,
invites, or HTTP server are shared with the browser.
"""

from pathlib import Path
from contextlib import ExitStack
from tempfile import TemporaryDirectory
import sys
import json
import os
from network import line, link, machine, request
from roundtrip import until, config


def main():
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp).resolve()
        studio = root / "Studio"
        config(studio)
        profiles = json.loads((studio / "profiles.json").read_text())
        driver = next(v for v in profiles if v["id"] == "omp")
        profiles.append(
            {
                **driver,
                "id": "omp-zai",
                "label": "GLM",
                "model": "zai/standard",
                "models": ["zai/standard", "zai/fast"],
            }
        )
        profiles.append(
            {
                "id": "queue-test",
                "tools": "codex",
                "label": "Codex",
                "model": "gpt-6.3-astra",
                "argv": [
                    sys.executable,
                    str(Path(__file__).with_name("chat_queue.py").resolve()),
                    "serve",
                    str(root / "release-steer"),
                ],
            }
        )
        primary, env, codes = machine(stack, studio, True, profiles=profiles)
        modeldir = root / "Mini" / ".codex"
        modeldir.mkdir(parents=True)
        (modeldir / "models_cache.json").write_text(json.dumps({"models": [{
            "slug": "demo/codex",
            "supported_reasoning_levels": ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"],
            "default_reasoning_level": "medium",
        }]}))
        from session_import import sources

        sources(root / "Mini")
        secondary, leafenv, others = machine(stack, root / "Mini", remember=True)
        session, meta = link(stack, env, codes[0])
        monitor, description = link(stack, leafenv, others[0])
        assert line(primary, "link " + others[1])["host"] == description["host"]

        # "first" opens an unfinished plan. Start the unread check instead
        # with two plain, successful replies that predate the first launch.
        first = "unpublished" if os.environ.get("RIFF_UNREAD_CHECK") else "first"
        if os.environ.get("RIFF_QUESTIONS_CHECK"):
            first = "Проверь музыкальный плеер"
        request(
            session,
            type="turn",
            id="chat-main",
            profile="claude",
            text=first,
            nonce="start1",
        )
        request(
            monitor,
            type="turn",
            id="chat-shared",
            profile="codex",
            text=first,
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
            elif op == "decision-elsewhere" and os.environ.get("RIFF_QUESTIONS_CHECK"):
                from progress_questions import send
                run = next(r for r in request(monitor, type="snapshot")["runs"] if r["id"] == "chat-shared")
                request(monitor, **send(run, 12))
                payload = {"data": True}
            elif op == "release-steer":
                (root / "release-steer").touch()
                payload = {"data": True}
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
