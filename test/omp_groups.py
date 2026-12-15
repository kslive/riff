"""Two encrypted clients. No provider traffic or changes to local accounts."""

from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import os
import time

from network import app, link
from roundtrip import config, request, rejected, until

with TemporaryDirectory() as tmp, ExitStack() as stack:
    root = Path(tmp).resolve()
    config(root)
    file = root / "profiles.json"
    profiles = json.loads(file.read_text())
    example = next(p for p in profiles if p["id"] == "omp")
    profiles.extend(
        [example | {"id": "omp-" + k, "label": "Claude " + k} for k in "abc"]
    )
    file.write_text(json.dumps(profiles))
    env = {
        "COVE_CONFIG_DIR": str(root),
        "HOME": str(root),
        "PATH": "/usr/bin:/bin",
        "LANG": "en_US.UTF-8",
    }
    secret = os.urandom(32)

    def start():
        host = app(
            stack,
            [
                "host",
                "--state",
                root / "state",
                "--project",
                root,
                "--bind",
                "127.0.0.1:0",
                "--profiles",
                file,
                "--clients",
                "2",
                "--control",
                "--json",
                "--remember",
            ],
            env,
        )
        host.stdin.buffer.write(secret)
        host.stdin.buffer.flush()
        return (
            host,
            *[
                link(stack, env, json.loads(host.stdout.readline())["code"])[0]
                for _ in range(2)
            ],
        )

    server, left, right = start()
    request(
        left,
        type="turn",
        id="chat-make-group",
        text="make-group",
        profile="codex",
        nonce="make",
    )
    assert until(right, "chat-make-group", "done")[-1]["text"] == "group-ready"
    (g,) = request(right, type="snapshot")["groups"]
    assert g["label"] == "Клоды" and g["profiles"] == ["omp-a", "omp-b"]
    sid = "chat-group"
    turn = dict(
        type="turn",
        id=sid,
        text="prior-message",
        profile="omp-a",
        nonce="first",
        group=g["id"],
    )
    rejected(left, **(turn | dict(profile="omp-c")))
    rejected(left, **(turn | dict(group="made-up")))
    rejected(left, **(turn | dict(workers=["omp-c"], delegate=True)))
    rejected(left, **(turn | dict(id="chat-make-group", fromProfile="codex")))
    request(left, **turn)
    assert until(right, sid, "done")[-1]["text"] == "ok-prior-message"
    ready = request(right, type="chat", id=sid)["session"]
    assert ready["group"] == g
    print(
        "PASS agent creates a validated, idempotent OMP group; no escape through a regular chat or worker"
    )
    branch = turn | dict(
        id="chat-fork-group",
        fork=sid,
        cutRev=ready["rev"],
        branchType="fork",
        text="try-restore",
        profile="omp-b",
    )
    rejected(left, **(branch | dict(profile="omp-c")))
    request(left, **branch)
    assert until(right, branch["id"], "done")[-1]["text"] == "ok-try-restore"
    assert request(left, type="chat", id=branch["id"])["session"]["group"] == g
    switch = turn | dict(
        text="try-restore", profile="omp-b", fromProfile="omp-a", nonce="second"
    )
    rejected(right, **(switch | dict(fromProfile="omp-c")))
    rejected(
        right, **{k: v for k, v in switch.items() if k not in ("fromProfile", "group")}
    )
    request(right, **switch)
    assert request(left, **switch)["duplicate"]
    assert until(left, sid, "done")[-1]["text"] == "ok-try-restore"
    assert request(left, type="chat", id=sid)["session"]["profile"] == "omp-b"
    print(
        "PASS branch inherits group; switch starts a new ACP connection with previous public messages; retry is idempotent"
    )
    request(left, type="group_save", **(g | dict(profiles=["omp-a", "omp-c"])))
    rejected(right, **(turn | dict(id="chat-new", profile="omp-b")))
    rejected(
        right, **(switch | dict(profile="omp-c", nonce="outside", fromProfile="omp-b"))
    )
    request(left, type="group_remove", id=g["id"])
    rejected(left, **(turn | dict(id="chat-new")))
    request(
        left,
        **(
            turn
            | dict(nonce="verify", text="verify-group", profile="omp-b", delegate=True)
        ),
    )
    assert until(right, sid, "done")[-1]["text"] == "group-checked"
    request(left, **(turn | dict(nonce="pending", text="pending", profile="omp-b")))
    for _ in range(100):
        if request(left, type="chat", id=sid)["session"].get("permission"):
            break
        time.sleep(0.02)
    else:
        raise AssertionError("approval did not appear")
    rejected(right, **(turn | dict(nonce="blocked", fromProfile="omp-b")))
    request(right, type="stop", id=sid)
    for _ in range(150):
        if request(left, type="chat", id=sid)["session"]["status"] != "working":
            break
        time.sleep(0.03)
    print(
        "PASS edits and removal affect future chats only, filtered agent and worker catalogs, no active-job switch"
    )
    server.stdin.close()
    assert server.wait(6) == 0
    server, left, right = start()
    assert request(left, type="snapshot")["groups"] == []
    assert request(right, type="chat", id=sid)["session"]["group"] == g
    request(
        left,
        **(turn | dict(nonce="restarted", text="try-restore", fromProfile="omp-b")),
    )
    assert until(right, sid, "done")[-1]["text"] == "ok-try-restore"
    print(
        "PASS encrypted restart preserves original group and permits switching back within its membership"
    )
