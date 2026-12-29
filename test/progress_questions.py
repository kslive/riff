"""Many independent decisions, two paired clients, old journals and MCP."""
import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory

from network import line, link, machine
from roundtrip import exe, rejected, request


def decisions():
    cases = [
        ("С какого экрана начать проверку?", "Главная", "Поиск"),
        ("Какую тему проверить первой?", "Светлую", "Тёмную"),
        ("Где показывать плеер?", "Снизу", "Сверху"),
        ("Как показать очередь треков?", "Списком", "Карточками"),
        ("Какие обложки использовать?", "Квадратные", "Круглые"),
        ("Как открывать альбом?", "В окне", "На весь экран"),
        ("Какой язык выбрать для проверки?", "Русский", "Английский"),
        ("Где сохранить результат?", "В проекте", "В отчёте"),
        ("Что добавить к отчёту?", "Снимки", "Запись"),
        ("Какой режим сети проверить?", "Онлайн", "Без сети"),
        ("Какой размер текста выбрать?", "Стандартный", "Крупный"),
        ("На чём завершить проверку?", "Телефон", "Планшет"),
    ]
    return [dict(question=q, options=[a, b], recommend="AB"[i % 2]) for i, (q, a, b) in enumerate(cases)]


def ask(i):
    return dict(question=f"Decision {i}?", options=[f"One {i}", f"Two {i}"], recommend="B")


def tool(root, name="progress_read", *, ok=True, key="chat-many", **args):
    req = dict(id=1, method="tools/call", params=dict(name=name, arguments=args))
    raw = subprocess.check_output(
        [exe, "mcp", "--state", root, "--run", key], input=json.dumps(req) + "\n",
        cwd=root, env={"HOME": str(root), "COVE_PROJECT": str(root), "PATH": "/usr/bin:/bin"}, text=True)
    reply = json.loads(raw)["result"]
    msg = reply["content"][0]["text"]
    assert reply["isError"] != ok, msg[:120]
    if ok:
        return json.loads(msg)


def start(root, **kwargs):
    return tool(root, "progress_start", title="Review", steps=["Run"], minutes=[7], total=1, **kwargs)


def pending(run):
    return [q["id"] for q in run.get("pendingQuestions", [])]


def send(run, i, body=None):
    q = next(q for q in run["pendingQuestions"] if q["id"] == f"Q{i}")
    return dict(type="answer", id=run["id"], rev=run["rev"], questionId=q["id"],
                askedAt=q["asked"], answer=body or q["options"][1])


def clients(stack, root):
    _, env, codes = machine(stack, root)
    return [link(stack, env, code)[0] for code in codes[:2]]


def check_many(root):
    with ExitStack() as stack:
        mac, phone = clients(stack, root)
        start(root)
        first = tool(root, "progress_question", **ask(1))
        second = tool(root, "progress_question", **ask(2))
        assert pending(second) == ["Q1", "Q2"]
        batch = dict(questions=[ask(i) for i in range(3, 13)], eventId="batch")
        run = tool(root, "progress_question", **batch)
        assert pending(run) == [f"Q{i}" for i in range(1, 13)]
        assert tool(root, "progress_question", **batch)["rev"] == run["rev"]
        tool(root, "progress_question", questions=[ask(13), {"question": "Invalid"}], ok=False)
        tool(root, "progress_question", **ask(1), ok=False)
        tool(root, "progress_question", **ask(13), questions=[ask(14)], ok=False)
        tool(root, "answer", ok=False, questionId="Q1", rev=run["rev"], answer="One 1")
        assert tool(root)["rev"] == run["rev"]
        start(root, key="chat-b")
        tool(root, "progress_question", key="chat-b", **ask(1))
        assert len(request(phone, type="snapshot")["runs"]) == 2
        rejected(mac, type="answer", id=run["id"], rev=run["rev"], answer="Ambiguous")
        rejected(mac, **{**send(run, 8), "rev":first["rev"]})
        rejected(phone, **{**send(run, 8), "askedAt":run["asked"] - 1})
        tool(root, "progress_report", note="work continues", updates=[dict(id="T01", status="working")])
        for device, i in [(mac, 8), (phone, 2), (phone, 12)]:
            request(device, **send(run, i, "Custom" if i == 2 else None))
            rejected(device, **send(run, i))
        still = tool(root)
        assert [q["id"] for q in still["recentAnswers"]] == ["Q8", "Q2", "Q12"]
        assert [q["answer"] for q in still["recentAnswers"]] == ["Two 8", "Custom", "Two 12"]
        assert pending(still) == [f"Q{i}" for i in range(1, 12) if i not in (2, 8)]
        assert still["answer"] == "" and still["pendingQuestionCount"] == 9
        assert pending(tool(root, key="chat-b")) == ["Q1"]
        assert pending(next(r for r in request(mac, type="snapshot")["runs"] if r["id"] == run["id"])) == pending(still)
        tool(root, "progress_report", note="Obsolete", dismissQuestion="Q4")
        rejected(mac, **send(run, 4))
        tool(root, "progress_report", note="Duplicate", dismissQuestion="Q4", ok=False)
        print("PASS 12 open decisions, Q8/Q2/Q12 answered in order, 9 remain, exact withdrawal, isolated chats")
    with ExitStack() as stack:
        mac, phone = clients(stack, root)
        assert len(pending(tool(root))) == 8
        with ThreadPoolExecutor(2) as pool:
            writes = [pool.submit(request, dev, **send(run, i)) for dev, i in [(mac, 9), (phone, 5)]]
            assert len({job.result()["rev"] for job in writes}) == 2
            race = [pool.submit(line, dev, json.dumps(send(run, 10, text)))
                    for dev, text in [(mac, "Yes"), (phone, "No")]]
            assert sum("error" in job.result() for job in race) == 1
        left = tool(root, "progress_report", note="Done", step=1)
        assert pending(left) == ["Q1", "Q3", "Q6", "Q7", "Q11"]
        tool(root, "progress_finish", note="Premature", ok=False)
        for i in [3, 6, 7, 11]:
            request(mac, **send(run, i))
        rejected(phone, type="answer", id=run["id"], rev=run["rev"], answer="Stale")
        # A modern client can still answer the oldest decision from its original snapshot.
        request(mac, **send(first, 1))
        done = tool(root, "progress_finish", note="Complete")
        assert not pending(done) and len(done["recentAnswers"]) == 11
        start(root)
        assert pending(tool(root, "progress_question", **ask(13))) == ["Q13"]
        rejected(phone, **send(first, 1))
        print("PASS restart, simultaneous distinct replies, first writer wins, finish guard and Q id across plans")


def check_legacy(root):
    root.mkdir()
    start(root)
    tool(root, "progress_question", **ask(1))
    path = root / "runs.json"
    old = json.loads(path.read_text())[0]
    old.pop("pendingQuestions")
    old.pop("questionCounter", None)
    old.pop("questionRev")
    old["status"] = "waiting"
    path.write_text(json.dumps([old]))
    with ExitStack() as stack:
        mac, phone = clients(stack, root)
        restored = tool(root)
        assert pending(restored) == ["Q1"] and restored["events"] == old["events"]
        assert restored["pendingQuestions"][0]["recommend"] == "B"
        request(mac, type="answer", id=old["id"], rev=old["rev"], answer="One 1")
        batch = [dict(ask(i), question=f"Decision {i} " + "Ж" * 520) for i in range(2, 103)]
        run = tool(root, "progress_question", questions=batch)
        assert run["pendingQuestionCount"] == 101 and run["eventsOmitted"]
        assert run["events"][0]["eventArchive"]["pages"] >= 1
        result = pending(run)
        page = run
        while "nextQuestionOffset" in page:
            page = tool(root, questionOffset=page["nextQuestionOffset"], questionsRev=page["questionsRev"])
            result.extend(pending(page))
        assert result == [f"Q{i}" for i in range(2, 103)]
        snapshot = request(phone, type="snapshot", progressPaging=True)["runs"][0]
        assert pending(snapshot) == result
        request(phone, **send(snapshot, 82))
        tool(root, questionOffset=0, questionsRev=run["rev"], ok=False)
        current = tool(root)
        assert current["pendingQuestionCount"] == 100
        assert current["recentAnswers"][-1]["answer"] == "Two 82"
        assert current["recentAnswers"][-1]["id"] == "Q82"
        print("PASS legacy state and id-less reply, 101 open questions after archive rotation, bounded agent reads")


if __name__ == "__main__":
    with TemporaryDirectory() as d:
        check_many(Path(d).resolve() / "Main")
        check_legacy(Path(d).resolve() / "Legacy")
