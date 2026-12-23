"""A full legacy Progress index must not block any chat or lose history."""

import base64
import json
import subprocess
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory

from network import line, link, machine, route
from roundtrip import exe, rejected, request


def encode(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode()


def report(root, key, op, **args):
    return json.loads(subprocess.check_output(
        [exe, "report", "--state", root, "--run", key, op, json.dumps(args)],
        cwd=root, env={"HOME": str(root), "PATH": "/usr/bin:/bin", "COVE_PROJECT": str(root)},
    ))


def large_log(root):
    root.mkdir()
    path = root / "runs.json"

    def tool(op, **args):
        return report(root, "first", op, **args)

    tool("progress_start", title="Review", steps=["Check", "Test", "Report"],
         total=3, minutes=[4, 17, 8])
    tool("progress_report", note="Running", step=1)
    (root / "file.md").write_text("Before")
    tool("progress_attach", path="file.md", title="Initial result")
    question = tool("progress_question", question="Choose", options=["One", "Two"])
    report(root, "second", "progress_start", title="Other", steps=["A"], total=1, minutes=[8])
    rows = json.loads(path.read_bytes())
    original = rows[1]["events"]
    size = len(encode(rows))
    for i in range(4000):
        update = dict(type="ticket.update", id="T02", stage="Шаг " + str(i),
                      progress=i % 80, at=question["updated"] + i, note="x" * 510)
        size += len(encode(update)) + 1
        if size >= 2_000_000:
            break
        original.append(update)
    assert 1_999_000 <= len(encode(rows)) < 2_000_000
    path.write_bytes(encode(rows))
    return tool, question, original


def check_history(root):
    target = root / "Secondary"
    tool, question, original = large_log(target)
    with ExitStack() as stack:
        primary, env, codes = machine(stack, root / "Primary", True)
        phone, _ = link(stack, env, codes[0])
        _, env, codes = machine(stack, target)
        peer = line(primary, "link " + codes[0])["host"]
        mac, _ = link(stack, env, codes[1])

        def get(**opts):
            return route(phone, peer, type="snapshot", **opts)

        state = get(progressPaging=True)
        assert state["progressPaging"]
        assert state["runs"] == request(mac, type="snapshot")["runs"]
        run = next(r for r in state["runs"] if r["id"] == "first")
        assert run["rev"] == question["rev"] and run["status"] == "waiting"
        assert (target / "runs.json").stat().st_size < 96 * 1024
        cursor = run["events"][0]["eventArchive"]
        assert cursor["pages"] > 1
        restored = []
        for page in range(cursor["pages"]):
            args = dict(generation=cursor["generation"], page=page)
            data = get(progressPage=dict(id="first", **args))
            assert data == tool("progress_read", **args)
            assert data["id"] == "first" and data["page"] == page
            restored.extend(data["events"])
        assert restored == original
        rejected(mac, type="snapshot", progressPage=dict(id="second", **args))
        rejected(mac, type="snapshot", progressPage=dict(id="first", page=0, generation=0))
        report(target, "second", "progress_report", note="Other chat updated", step=1)
        result = tool("progress_report", note="Verified", updates=[
            dict(id="T02", status="done"), dict(id="T03", status="working", minutes=11)])
        assert result["step"] == 2 and result["plan"][2]["minutes"] == 11
        (target / "file.md").write_text("After")
        assert tool("progress_attach", path="file.md", title="New result")["results"] == 2
        reply = dict(type="answer", id="first", rev=question["rev"], answer="Two")
        route(phone, peer, **reply)
        rejected(mac, **reply)
        assert tool("progress_read")["answer"] == "Two"
        tool("progress_report", note="Checked", step=3)
        done = tool("progress_finish", note="Ready")
        assert done["step"] == 3 and done["status"] == "done"
        for ref, content in [("D1", b"Before"), ("D2", b"After")]:
            data = route(phone, peer, type="artifact", id="first", ref=ref, offset=0)
            assert base64.b64decode(data["body"]) == content
        assert get(since=state["revision"])["runsRevision"] != state["runsRevision"]
    with ExitStack() as stack:
        _, env, codes = machine(stack, target)
        mac, _ = link(stack, env, codes[0])
        rows = request(mac, type="snapshot")["runs"]
        assert {r["id"]: r["step"] for r in rows} == {"first": 3, "second": 1}
        assert tool("progress_read") == done
        later = tool("progress_start", title="Follow-up", steps=["One"], minutes=[7], total=1)
        assert later["carried"] == 2 and later["rev"] > done["rev"]
        rejected(mac, type="snapshot", progressPage=dict(id="first", **args))
        saved = json.loads(next(target.glob("history-*.json")).read_bytes())
        assert saved["events"][0]["eventArchive"] == cursor
        assert tool("progress_attach", path="file.md", title="Extra")["results"] == 3
    print("PASS existing journal, complete history, two chats, question, attachments, restart")


def check_busy_recovery(root):
    """Repair a shared index without waiting for the old host to restart."""
    target = root / "Busy"
    target.mkdir()
    report(target, "seed", "progress_start", title="Review", steps=["Check", "Report"],
           total=2, minutes=[4, 6])
    path = target / "runs.json"
    seed = json.loads(path.read_bytes())[0]

    def activity(i):
        return dict(type="activity.add", id=f"A{i}", at=seed["started"] + i, text="Б" * 280)

    # No individual chat reaches the normal rotation threshold. Only the
    # aggregate size leaves the legacy writer unable to append one more event.
    base = seed["events"] + [activity(i) for i in range(14)]
    rows = [dict(seed, id=f"chat{i}", events=base.copy()) for i in range(173)]
    size = len(encode(rows))
    i = 14
    while True:
        event = activity(i)
        size += len(encode(event)) + 1
        if size >= 2_000_000:
            break
        rows[i % 32]["events"].append(event)
        i += 1
    assert max(len(encode(r["events"])) for r in rows) < 96 * 1024
    path.write_bytes(encode(rows))
    assert 1_999_000 <= path.stat().st_size < 2_000_000

    def compact():
        response = subprocess.check_output(
            [exe, "compact-progress", "--state", target],
            cwd=target, env={"HOME": str(target), "PATH": "/usr/bin:/bin"},
        )
        return json.loads(response)["changed"]

    changed = compact()
    assert changed
    assert not compact()
    live = json.loads(path.read_bytes())
    assert len(live) == len(rows)
    assert live[-1] == rows[-1]
    for current, original in zip(live, rows):
        assert dict(current, events=original["events"]) == original
        if current["events"] == original["events"]:
            continue
        cursor = current["events"][0]["eventArchive"]
        assert cursor["pages"] == 1
        page = report(target, current["id"], "progress_read", generation=cursor["generation"], page=0)
        assert page["events"] == original["events"]

    # A running legacy writer appends to the live projection. On upgrade
    # the new writer must keep both the archived prefix and this tail.
    active = live[0]
    cursor = active["events"][0]["eventArchive"]
    active["events"].append(event)
    active["rev"] += 1
    active["updated"] = event["at"]
    assert len(encode(live)) < 2_000_000
    path.write_bytes(encode(live))
    result = report(target, active["id"], "progress_report", note="Continued", step=1)
    assert result["rev"] == active["rev"] + 1 and result["step"] == 1
    assert result["events"][0]["eventArchive"] == cursor
    assert result["events"][cursor["skip"]] == event
    other = report(target, rows[-1]["id"], "progress_report", note="Other chat", step=2)
    assert other["step"] == 2
    print("PASS busy legacy host, aggregate pressure, live append and upgrade")


def check_large_index(root):
    target = root / "Many"
    target.mkdir()
    report(target, "first", "progress_start", title="Build", steps=["Review"], total=1, minutes=[7])
    path = target / "runs.json"
    seed = json.loads(path.read_bytes())[0]
    seed["events"].extend(dict(type="activity.add", id="A" + str(i), at=i, text="Б" * 300)
                          for i in range(14))
    rows = [dict(seed, id=f"test{i}", status="done") for i in range(300)]
    path.write_bytes(encode(rows))
    assert path.stat().st_size > 2_000_000
    with ExitStack() as stack:
        _, env, codes = machine(stack, target)
        mac, _ = link(stack, env, codes[0])

        def get(**opts):
            return request(mac, type="snapshot", progressPaging=True, **opts)

        state = get()
        revision = state["runsRevision"]
        part = state["runsPart"]
        all_bytes = bytearray()
        while True:
            assert part["offset"] == len(all_bytes) and part["revision"] == revision
            all_bytes.extend(base64.b64decode(part["body"]))
            if len(all_bytes) == part["size"]:
                break
            part = get(runsPart=dict(revision=revision, offset=len(all_bytes)))
        assert json.loads(all_bytes) == rows
        assert get(runsRevision=revision)["runsSame"]
        refresh = get(since=state["revision"], runsRevision=revision)
        assert refresh.get("same") or refresh.get("runsSame")
        legacy = request(mac, type="snapshot")["runs"]
        assert len(legacy) == len(rows) and len(encode(legacy)) < 2_000_000
        rejected(mac, type="snapshot", runsPart=dict(revision=revision, offset=1))
        report(target, "other", "progress_start", title="Run", steps=["A"], total=1, minutes=[5])
        assert get(runsPart=dict(revision=revision, offset=0)) == {"changed": True}
        current = json.loads(path.read_bytes())
        assert current[0]["id"] == "other" and current[1:] == rows
    print("PASS multi-part index, UTF-8, revision race, legacy snapshot")


def check_agent_windows(root):
    target = root / "Agent"
    target.mkdir()
    key = "chat-long"

    def call(op="progress_read", expected=True, **args):
        req = dict(id=1, method="tools/call", params=dict(name=op, arguments=args))
        raw = subprocess.check_output(
            [exe, "mcp", "--state", target, "--run", key], input=encode(req) + b"\n",
            cwd=target, env={"HOME": str(target), "COVE_PROJECT": str(target), "PATH": "/usr/bin:/bin"})
        reply = json.loads(raw)["result"]
        assert reply["isError"] != expected
        if expected:
            return json.loads(reply["content"][0]["text"])

    call("progress_start", title="Тест", steps=["Чтение", "Сверка"], total=2, minutes=[4, 2880])
    (target / "sample.txt").write_text("OK")
    call("progress_attach", path="sample.txt", title="Файл")
    call("progress_question", question="Выбери", options=["Первый", "Второй"], recommend="Второй")
    index = target / "runs.json"
    data = json.loads(index.read_bytes())
    row = data[0]
    row["events"].extend(dict(type="activity.add", id=f"A{i}", at=row["updated"], text="Ж" * 250)
                         for i in range(10, 140))
    index.write_bytes(encode(data))
    raw = index.read_bytes()
    full = call(includeEvents=True)
    short = call()
    assert len(encode(short)) < len(encode(full)) // 8
    assert short["pendingQuestion"] == "Q1" and short["recommend"] == "B"
    assert short["recentResults"][0]["id"] == "D1" and short["remainingAttachments"] == 63
    assert short["plan"] == full["plan"] and short["eventsOmitted"] == len(row["events"]) - 1
    part = call(eventOffset=0)
    cursor = part["eventCursor"]
    recovered = part["events"]
    while "nextOffset" in part:
        part = call(eventOffset=part["nextOffset"], eventCursor=cursor)
        recovered.extend(part["events"])
    assert recovered == row["events"] == full["events"]
    assert index.read_bytes() == raw
    reply = call("progress_report", note="Работаем", updates=[dict(id="T02", status="working")])
    assert reply["pendingQuestion"] == "Q1" and reply["updateGuidance"]
    call(expected=False, eventOffset=1, eventCursor=cursor)
    call("progress_report", expected=False, note="Нельзя закрывать чужой шаг", step=1)
    assert call()["rev"] == reply["rev"]
    print("PASS bounded MCP, exact event recovery, retained answer options, file and parallel guards")

    # Continue a long-running plan without renumbering settled or skipped rows.
    def additions(start, end):
        return [dict(title=f"Review {i} " + "д" * 100, minutes=i + 2) for i in range(start, end)]

    before = call("progress_report", note="First batch", add=additions(3, 65),
                  updates=[dict(id=f"T{i:02}", status="done" if i <= 58 else "skipped" if i == 59 else "working")
                           for i in range(1, 65)])
    assert before["total"] == 64 and before["remainingSteps"] == 192
    after = call("progress_report", note="Follow-up", add=additions(65, 66),
                 updates=[dict(id="T61", status="done"), dict(id="T65", status="working")])
    assert after["total"] == 65 and after["plan"][60]["status"] == "done"
    assert after["plan"][64]["status"] == "working" and after["question"] == before["question"]
    limit = call("progress_report", note="Additional checks", add=additions(66, 257))
    assert limit["remainingSteps"] == 0 and limit["planGuidance"] and limit["pendingQuestion"] == "Q1"
    assert len(limit["plan"]) == 256 and len(encode(limit)) < 32 * 1024
    call("progress_report", expected=False, note="Overflow", add=additions(257, 258),
         updates=[dict(id="T65", status="done")])
    assert call()["rev"] == limit["rev"]
    call("progress_report", note="Use existing step", updates=[dict(id="T256", status="working")])
    call(expected=False, planOffset=0, planRev=limit["rev"])
    call(expected=False, planOffset=256)
    window = call(planOffset=0)
    rows = window["plan"]
    while "nextPlanOffset" in window:
        window = call(planOffset=window["nextPlanOffset"], planRev=window["planRev"])
        assert len(encode(window)) < 13 * 1024
        rows.extend(window["plan"])
    assert rows == call(includeEvents=True)["plan"]
    assert rows[-1]["status"] == "working" and rows[64]["status"] == "working"
    assert [r["id"] for r in rows] == [f"T{i:02}" for i in range(1, 257)]
    print("PASS append after step 64, retained question, atomic limit, exact plan windows and ID recovery")


if __name__ == "__main__":
    with TemporaryDirectory() as tmp:
        check_history(Path(tmp).resolve())
        check_busy_recovery(Path(tmp).resolve())
        check_large_index(Path(tmp).resolve())
        check_agent_windows(Path(tmp).resolve())
