"""Repeatable local read workload with a populated primary and a paired peer.
Launch with python3 test/performance.py target/release/cove.
All data is generated in temporary directories, using a local event source.
"""

import json
import sys
import time
from pathlib import Path
from statistics import median
from contextlib import ExitStack
from tempfile import TemporaryDirectory


def messages():
    prompt = sys.stdin.read()
    if "delta-benchmark" in prompt:
        print(
            json.dumps(
                {
                    "type": "item.completed",
                    "item": {"type": "agent_message", "text": "Еще один ответ 📝"},
                }
            )
        )
        print('{"type":"turn.completed"}')
        return
    for _ in range(11):
        print(
            json.dumps(
                {
                    "type": "item.completed",
                    "item": {"type": "agent_message", "text": "z" * 16000},
                }
            )
        )
    print('{"type":"turn.completed"}')


def reader(label, read):
    snapshot = read(None)
    elapsed = []
    size = len(json.dumps(snapshot, ensure_ascii=False).encode())
    for i in range(105):
        start = time.perf_counter_ns()
        response = read(snapshot["revision"])
        duration = (time.perf_counter_ns() - start) / 1000000
        if response.get("same") != True:
            snapshot = response
            continue
        if i >= 5:
            elapsed.append(duration)
    assert len(elapsed) > 90
    print(
        label,
        f"n={len(elapsed)}, median={median(elapsed):.3f} ms, p95={sorted(elapsed)[int(0.95 * len(elapsed)) - 1]:.3f} ms, full={size}, unchanged={len(json.dumps(response))} bytes",
    )


def exercise():
    from network import machine, link, route, line, request

    count = 40
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp).resolve()
        primary, env, codes = machine(stack, root / "Primary", True, profiles=[])
        a, _ = link(stack, env, codes[0])
        b, _ = link(stack, env, codes[1])
        profiles = [
            {
                "id": "codex",
                "tools": "codex",
                "appServer": False,
                "label": "Codex",
                "argv": [sys.executable, str(Path(__file__).resolve()), "messages"],
            }
        ]
        _, leafenv, links = machine(stack, root / "Leaf", profiles=profiles)
        host = line(primary, "link " + links[0])["host"]
        local, _ = link(stack, leafenv, links[1])
        reader(
            "empty / direct", lambda since: request(local, type="snapshot", since=since)
        )
        reader(
            "empty / primary",
            lambda since: route(a, host, type="snapshot", since=since),
        )
        with (root / "Leaf" / "runs.json").open("w") as file:
            runs = [
                dict(
                    id="chat-" + str(i),
                    rev=10,
                    status="working",
                    events=[
                        {"type": "activity.add", "text": "a" * 280, "at": j}
                        for j in range(30)
                    ],
                )
                for i in range(count)
            ]
            json.dump(runs, file)
        for n in range(0, count, 4):
            for i in range(n, n + 4):
                request(
                    local,
                    type="turn",
                    id="chat-" + str(i),
                    text="fixture",
                    profile="codex",
                    nonce="1",
                )
            until = time.monotonic() + 15
            while time.monotonic() < until:
                ready = request(local, type="snapshot")["chats"]
                if len(ready) == n + 4 and all(s["status"] == "done" for s in ready):
                    break
                time.sleep(0.025)
            else:
                raise AssertionError("history seed failed")
        sample = route(b, host, type="chat", id="chat-0")
        assert sum(len(m["text"]) for m in sample["messages"]) >= 176000
        print(
            f"{count} chats with 176 kB each, {count * 30} progress events, one loopback machine. Timings include Python client subprocess."
        )
        reader(
            "populated / direct",
            lambda since: request(local, type="snapshot", since=since),
        )
        reader(
            "populated / primary",
            lambda since: route(b, host, type="snapshot", since=since),
        )
        snap = route(a, host, type="snapshot")
        assert "messages" not in snap["chats"][0]
        request(
            local,
            type="turn",
            id="chat-0",
            text="delta-benchmark",
            profile="codex",
            nonce="2",
        )
        until = time.monotonic() + 15
        while time.monotonic() < until:
            partial = route(b, host, type="chat", id="chat-0", cursor=sample["cursor"])
            if partial["session"]["status"] == "done":
                break
            time.sleep(0.025)
        else:
            raise AssertionError("no response")
        assert partial["skip"] == len(sample["messages"])
        assert [m["text"] for m in partial["messages"]] == [
            "delta-benchmark",
            "Еще один ответ 📝",
        ]
        full = route(b, host, type="chat", id="chat-0")
        assert sample["messages"] + partial["messages"] == full["messages"]
        onother = route(b, host, type="chat", id="chat-1", cursor=sample["cursor"])
        assert onother["skip"] == 0 and onother["messages"] == sample["messages"]
        changed = route(
            a,
            host,
            type="snapshot",
            since=snap["revision"],
            runsRevision=snap["runsRevision"],
        )
        assert changed["runsSame"] and "runs" not in changed
        wire_size = lambda x: len(
            json.dumps(x, ensure_ascii=False, separators=(",", ":")).encode()
        )
        print(
            f"PASS incremental chat, full={wire_size(full)} B, delta={wire_size(partial)} B, unchanged Progress not retransmitted"
        )
        runs[-1]["rev"] += 1
        (root / "Leaf" / "runs.json").write_text(json.dumps(runs))
        changed = route(a, host, type="snapshot", since=snap["revision"])
        assert changed["runs"][-1]["rev"] == 11
        print("PASS independent update visible in the next routed snapshot")


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "messages":
        messages()
    else:
        exercise()
