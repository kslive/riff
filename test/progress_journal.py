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


def check_large_index(root):
    target = root / "Many"
    target.mkdir()
    report(target, "first", "progress_start", title="Build", steps=["Review"], total=1, minutes=[7])
    path = target / "runs.json"
    seed = json.loads(path.read_bytes())[0]
    seed["events"].extend(dict(type="activity.add", id="A" + str(i), at=i, text="Б" * 300)
                          for i in range(14))
    rows = [dict(seed, id=f"test{i}", status="done") for i in range(227)]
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
    print("PASS multi-part index, UTF-8, revision race, legacy snapshot")


if __name__ == "__main__":
    with TemporaryDirectory() as tmp:
        check_history(Path(tmp).resolve())
        check_large_index(Path(tmp).resolve())
