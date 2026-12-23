"""Two clients, an offline coordinator and two independent fake providers."""
import time
from pathlib import Path


def wait_for(check):
    end = time.monotonic() + 8
    while time.monotonic() < end:
        if check():
            return
        time.sleep(0.03)
    raise AssertionError("parallel fixture did not reach checkpoint")


def run_part(name):
    Path(name).touch()
    # Sequential dispatch cannot pass this barrier.
    wait_for(lambda: Path("overlap-left").exists() and Path("overlap-right").exists())
    wait_for(lambda: Path("release-" + name).exists())
    return "complete-" + name


def coordinate(tool, result):
    schemas = {row["name"]: row["inputSchema"] for row in result[1]["tools"]}
    assert {"steps", "minutes"} <= set(schemas["progress_start"]["required"])
    assert "updates" in schemas["progress_report"]["properties"]
    assert "step" not in schemas["progress_report"]["required"]
    assert "reviewEstimates" in result[0]["instructions"]
    base = dict(title="Build", total=3, steps=["Review", "Tests", "Preview"])
    tool("progress_start", False, **base)
    tool("progress_start", **base, minutes=[4, 17, 8])
    q = tool("progress_question", question="Choose target", options=["One", "Two"])
    assert q["status"] == "working" and q["pendingQuestion"] == "Q1"
    Path("asked").touch()
    wait_for(lambda: Path("first-snapshot").exists())
    profiles = tool("worker_list")
    assert profiles["canStart"] and profiles["availableSlots"] >= 2
    tool("worker_start", False, nonce="bad-step", profile="codex", task="unknown", stepId="T99")
    jobs = {part: tool("worker_start", nonce=part, profile=p, task="overlap-" + part,
                       stepId="T02" if part=="left" else "T03")["id"]
            for part, p in (("left", "claude"), ("right", "codex"))}
    for part, key in jobs.items():
        wait_for(lambda: Path("overlap-" + part).exists())
        worker = tool("worker_read", id=key)["worker"]
        assert worker["running"] and worker["skills"]["count"] == 24
        assert worker["skills"]["channel"] == "mcp"
    tool("progress_report", note="Two jobs running", updates=[
        dict(id="T01", status="blocked"), dict(id="T02", status="working", minutes=26),
        dict(id="T03", status="working")])
    Path("report.md").write_text("independent result")
    tool("progress_attach", path="report.md", title="Report")
    Path("both-working").touch()
    for part, key in jobs.items():
        wait_for(lambda: tool("worker_read", id=key)["worker"]["status"] == "done")
        assert tool("worker_read", id=key)["latest"] == "complete-overlap-" + part
    r = tool("progress_report", note="Checked", updates=[
        dict(id="T03", status="done"), dict(id="T02", status="done")],
        add=[dict(title="Verify", minutes=11)])
    assert r["step"] == 2 and r["pendingQuestion"] == "Q1"
    tool("progress_finish", False, note="Incomplete")
    Path("both-checked").touch()
    wait_for(lambda: Path("answered").exists())
    r = tool("progress_read")
    assert r["answer"] == "Two" and r["results"] == 1
    tool("progress_report", note="Resolved", updates=[dict(id="T01", status="done"),
                                                       dict(id="T04", status="working")])
    tool("progress_report", note="Verified", updates=[dict(id="T04", status="done")])
    assert tool("progress_finish", note="Complete")["status"] == "done"
    return "verified"


if __name__ == "__main__":
    from contextlib import ExitStack
    from tempfile import TemporaryDirectory
    from network import machine, link
    from roundtrip import request, rejected, until

    with ExitStack() as stack:
        root = Path(stack.enter_context(TemporaryDirectory())).resolve()
        _, env, codes = machine(stack, root)
        a, b = [link(stack, env, c)[0] for c in codes]
        sid = "chat-parallel"

        def checkpoint(name):
            wait_for(lambda: (root / name).exists() or
                     request(a, type="chat", id=sid)["session"]["status"] == "error")
            if (root / "fixture-error").exists():
                raise AssertionError((root / "fixture-error").read_text())
            assert (root / name).exists(), name
            return next(row for row in request(b, type="snapshot")["runs"] if row["id"] == sid)

        request(a, type="turn", id=sid, profile="codex", text="progress-parallel", nonce="task",
                delegate="auto")
        first = checkpoint("asked")
        (root / "first-snapshot").touch()
        both = checkpoint("both-working")
        assert first["rev"] == both["questionRev"] < both["rev"]
        assert both["results"] == 1 and both["step"] == 0
        assert sum(c.get("parent") == sid and c["status"] == "working"
                   for c in request(a, type="snapshot")["chats"]) == 2
        def receipts():
            run = next(r for r in request(b, type="snapshot")["runs"] if r["id"] == sid)
            return {op["ticket"]:op["status"] for op in run["hostProgress"]["recent"] if op.get("child")}
        assert receipts() == {"T02":"running","T03":"running"}
        (root / "release-overlap-right").touch()
        wait_for(lambda: receipts() == {"T02":"running","T03":"returned"})
        (root / "release-overlap-left").touch()
        done = checkpoint("both-checked")
        assert done["step"] == 2 and done["total"] == 4
        reply = dict(type="answer", id=sid, answer="Two", rev=first["rev"])
        request(b, **reply)
        rejected(a, **reply)
        (root / "answered").touch()
        assert until(a, sid, "done")[-1]["text"] == "verified"
        final = next(r for r in request(b, type="snapshot")["runs"] if r["id"] == sid)
        assert final["status"] == "done" and final["step"] == 4
        assert "independent result" in request(b, type="preview", id=sid, ref="D1")["text"]
        print("PASS concurrent workers and out-of-order steps, revisions and file during Q1, delayed client answer, duplicate refused, full completion")

        sid = "chat-clock"

        def turn(name, response):
            request(a, type="turn", id=sid, profile="codex", text="progress-" + name, nonce=name)
            assert until(b, sid, "done")[-1]["text"] == response
            snap = request(b, type="snapshot")
            return (next(v for v in snap["chats"] if v["id"] == sid),
                    next(v for v in snap["runs"] if v["id"] == sid))

        session, waiting = turn("pause", "waiting")
        stop = session["progressStoppedAt"]
        assert waiting["status"] == "waiting"
        request(b, type="answer", id=sid, answer="Второй", rev=waiting["rev"])
        idle, inspected = turn("inspect", "inspected")
        assert idle["progressStoppedAt"] == stop and inspected["rev"] == waiting["rev"] + 1
        assert not any(e.get("betweenTurns") for e in inspected["events"])
        ended, resumed = turn("resume", "resumed")
        breaks = [e for e in resumed["events"] if e.get("betweenTurns")]
        assert [e["status"] for e in breaks] == ["blocked", "working"]
        assert breaks[0]["at"] == stop < breaks[1]["at"] <= ended["progressStoppedAt"]
        assert resumed["rev"] == inspected["rev"] + 1 and resumed["answer"] == "Второй"
        assert resumed["lastWorkAt"] == breaks[1]["at"]
        print("PASS idle chat clock, mobile answer, read-only follow-up, one accepted resume")
