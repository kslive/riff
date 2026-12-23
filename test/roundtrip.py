"""Run the real local host and encrypted client twice. No network model calls."""

import json
import base64
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

exe = Path(sys.argv[1] if len(sys.argv) > 1 else "target/debug/cove").resolve()
fixture = Path(__file__).with_name("provider_fixture.py").resolve()
adapters = ["codex", "claude", "omp", "kimi"]


def config(base):
    base.mkdir(exist_ok=True)
    (base / "mcp.json").write_text(
        json.dumps(
            {
                "mcpServers": {
                    "fixture": {
                        "command": "/usr/bin/false",
                        "env": {"HEADER": "secret_marker"},
                    }
                }
            }
        )
    )
    (base / "isolated").touch()
    profiles = [
        {
            "id": a,
            "label": a.capitalize(),
            "argv": [sys.executable, str(fixture), a],
            "tools": a,
            "model": "demo/" + a,
            **({"appServer": False} if a == "codex" else {}),
        }
        for a in adapters
    ]
    profiles += [{"id": "shell", "label": "zsh", "argv": ["/bin/sh", "-i"]}]
    (base / "profiles.json").write_text(json.dumps(profiles))


def request(client, **body):
    client.stdin.write(json.dumps(body) + "\n")
    client.stdin.flush()
    reply = json.loads(client.stdout.readline())
    if isinstance(reply, dict):
        assert "error" not in reply, reply.get("error")
    return reply


def until(client, sid, expected):
    end = time.monotonic() + 9
    while time.monotonic() < end:
        reply = request(client, type="chat", id=sid)
        if reply["session"]["status"] == expected:
            return reply["messages"]
        if reply["session"]["status"] == "error":
            raise RuntimeError("fixture failed: " + sid)
        time.sleep(0.04)
    raise RuntimeError("timeout: " + sid)


def rejected(client, **body):
    client.stdin.write(json.dumps(body) + "\n")
    client.stdin.flush()
    reply = json.loads(client.stdout.readline())
    assert "error" in reply, str(reply)[:45]


def check_files(base, env, left, right):
    source = Path("ui/demo-transition.mp4").read_bytes() * 7
    path = base / "film.mp4"
    path.write_bytes(source)
    html = base / "demo.html"
    html.write_text("<p>Готово</p>")

    def report(tool, **args):
        return json.loads(
            subprocess.check_output(
                [
                    exe,
                    "report",
                    "--state",
                    base,
                    "--run",
                    "sample-docs",
                    tool,
                    json.dumps(args),
                ],
                cwd=base,
                env={**env, "COVE_PROJECT": str(base)},
            )
        )

    report("progress_start", title="File exchange", total=2, steps=["Movie", "Page"], minutes=[3, 1])
    report("progress_attach", title="Movie", path="film.mp4", present=True)
    report("progress_attach", title="Page", path="demo.html")
    path.write_bytes(b"changed later")
    state = next(
        x for x in request(left, type="snapshot")["runs"] if x["id"] == "sample-docs"
    )
    assert any(e.get("present") and e["id"] == "D1" for e in state["events"])
    out = bytearray()
    while len(out) < len(source):
        part = request(
            right, type="artifact", id="sample-docs", ref="D1", offset=len(out)
        )
        assert (
            part["mime"] == "video/mp4"
            and part["size"] == len(source)
            and part["offset"] == len(out)
        )
        new = base64.b64decode(part["body"], validate=True)
        assert 0 < len(new) <= 393216
        out.extend(new)
    assert source == out and len(out) > 1500000
    file = request(left, type="artifact", id="sample-docs", ref="D2", offset=0)
    assert (
        file["mime"] == "text/html"
        and base64.b64decode(file["body"]).decode() == html.read_text()
    )
    for rid, key, n in [
        ("other", "D1", 0),
        ("sample-docs", "../D1", 0),
        ("sample-docs", "D1", len(out) + 1),
        ("sample-docs", "D1", -1),
    ]:
        rejected(left, type="artifact", id=rid, ref=key, offset=n)
    report("progress_report", step=2, note="Checked both snapshots")
    closed = report("progress_finish", note="complete")
    next_task = report("progress_start", title="Review", total=1, steps=["Check"], minutes=[4])
    assert (
        next_task["rev"] > closed["rev"]
        and next_task["step"] == 0
        and next_task["title"] == "Review"
    )
    assert not any(e.get("present") for e in next_task["events"])
    html.write_text("<p>Вторая версия</p>")
    report("progress_attach", title="Updated page", path="demo.html")
    for ref, expected in [("D2", "<p>Готово</p>"), ("D3", html.read_text())]:
        assert (
            base64.b64decode(
                request(right, type="artifact", id="sample-docs", ref=ref, offset=0)[
                    "body"
                ]
            ).decode()
            == expected
        )
    print(
        "PASS immutable HTML and video in bounded chunks across two clients and two successive plans"
    )


def check_shell(left):
    def terminal(chat, **kw):
        return request(left, type="terminal", profile="shell", chat=chat, **kw)

    first, second = "chat-first", "chat-second"
    for c in [first, second]:
        terminal(
            c,
            open=True,
            rows=21,
            cols=80,
            input="printf 'run=%s\\n' \"$COVE_RUN\"\n",
            seq=1,
        )
    for c in [first, second]:
        for _ in range(50):
            res = terminal(c)
            raw = base64.b64decode(res["output"]).decode(errors="replace")
            if "run=" + c in raw:
                break
            time.sleep(0.03)
        assert ("run=" + c) in raw and not (
            ("run=" + first) in raw and ("run=" + second) in raw
        )
    terminal(first, close=True)
    assert terminal(second)["ack"] == 1
    terminal(second, close=True)
    rejected(left, type="terminal", profile="shell", chat="../x", open=True)
    print("PASS two terminals on one Mac use distinct parent chats")


def check_preferences(left, right):
    glyph = {
        "name": "Studio ✨",
        "kind": "emoji",
        "color": "#337bea",
        "emoji": "🎧",
        "photo": "",
    }
    request(left, type="appearance", identity=glyph)
    assert request(right, type="snapshot")["organization"]["identity"] == glyph
    item = dict(
        type="folder_save",
        id="",
        name="Музыка",
        parent="",
        kind="folder",
        color="#7554d9",
        icon="headphones",
        pinned=True,
    )
    first = request(left, **item)["folders"][-1]
    sub = request(
        right, **{**item, "kind": "project", "parent": first["id"], "name": "Mobile"}
    )["folders"][-1]
    request(left, type="file_chat", chat="chat-plugin", folder=sub["id"])
    rejected(right, **{**item, "id": first["id"], "parent": sub["id"]})
    request(
        right,
        **{
            **item,
            "id": first["id"],
            "icon": "rocket",
            "emoji": "🚀",
            "color": "#eb714a",
        },
    )
    stored = request(left, type="snapshot")["organization"]
    assert stored["folders"][0]["emoji"] == "🚀" and stored["folders"][0]["pinned"]
    request(right, type="folder_remove", id=sub["id"])
    assert (
        request(left, type="snapshot")["organization"]["chats"]["chat-plugin"]
        == first["id"]
    )
    request(left, type="folder_remove", id=first["id"])
    assert not request(right, type="snapshot")["organization"]["chats"]
    rejected(right, type="appearance", identity={**glyph, "color": "url(file)"})
    print(
        "PASS cross-client Mac identity, nested folders, chat moves, pin, cycle rejection and dissolution"
    )
    item = dict(
        type="profile_save",
        tools="claude",
        model="demo/claude",
        label="Studio 2",
        separate=True,
    )
    rejected(right, **item, argv=["bad"])
    rejected(right, **{**item, "tools": "other"})
    profiles = request(right, **item)
    added = next(p for p in profiles if p.get("custom"))
    assert added["separate"] and "argv" not in str(profiles)
    assert added in request(left, type="snapshot")["profiles"]
    entry = dict(type="terminal", profile=added["id"], chat="chat-signin", login=True)
    result = request(left, **entry, open=True)
    for _ in range(60):
        if result["closed"]:
            break
        time.sleep(0.03)
        result = request(left, **entry)
    assert b"verified isolated login" in base64.b64decode(result["output"])
    assert not any(
        t["id"] == "chat-signin" for t in request(right, type="snapshot")["chats"]
    )
    rejected(right, **entry)
    rejected(left, **{**entry, "profile": "shell"}, open=True)
    request(left, **entry, close=True)
    request(
        left,
        type="turn",
        id="chat-profile",
        profile=added["id"],
        nonce="custom",
        text="Profile check",
    )
    until(right, "chat-profile", "done")
    request(left, **{**item, "id": added["id"], "label": "Profile 2"})
    rejected(
        right,
        type="turn",
        id="chat-profile",
        profile="codex",
        nonce="mismatch",
        text="bad",
    )
    rejected(left, type="profile_remove", id="claude")
    profiles = request(right, type="profile_remove", id=added["id"])
    assert not any(t["id"] == added["id"] for t in profiles)
    print(
        "PASS one additional Claude account, profile controls and immutable agent binding"
    )


def check_composer(base, left, right):
    def send(sid, label, agent="codex", **body):
        return request(
            left, type="turn", id=sid, text=label, profile=agent, nonce=label, **body
        )

    def reject(sid, label, **body):
        return rejected(
            right, type="turn", id=sid, text=label, profile="codex", nonce=label, **body
        )

    s = request(right, type="chat", id="chat-codex")["session"]
    fork = dict(fork=s["id"], branchType="side", cutRev=s["rev"])
    send("chat-side", "side-question", **fork)
    transcript = until(right, "chat-side", "done")
    assert [m["text"] for m in transcript] == [
        "one",
        "ok-one",
        "two",
        "ok-two",
        "attach",
        "ok-attach",
        "side-question",
        "ok-side-question",
    ]
    assert request(left, type="chat", id=s["id"])["session"]["rev"] == s["rev"]
    reject("chat-other", "outdated", **{**fork, "cutRev": s["rev"] + 3})
    reject("chat-codex", "wrong", model="haiku")
    reject("chat-codex", "mode", permissionMode="full-access")
    send("chat-codex", "plan", effort="high", plan=True)
    until(right, "chat-codex", "done")
    send(
        "chat-choose",
        "choose",
        "claude",
        model="sonnet",
        effort="medium",
        permissionMode="accept-edits",
    )
    until(right, "chat-choose", "done")
    state = request(right, type="chat", id="chat-choose")["session"]
    assert (
        state["contextPct"] == 17
        and state["model"] == "sonnet"
        and state["permissionMode"] == "accept-edits"
    )
    print(
        "PASS independent fork, stale source rejection, model validation, permissions, plan and context"
    )
    (base / "doc.md").write_text("workspace")
    (base / "unsafe").symlink_to(base / "doc.md")
    (base / ".env").write_text("exclude")
    paths = request(left, type="project_files")
    assert "doc.md" in paths and ".env" not in paths and "unsafe" not in paths
    for value in [".env", "unsafe", "../doc.md", "traits/../doc.md", "profiles.json"]:
        reject(
            "chat-files",
            "invalid",
            files=[{"name": value.split("/")[-1], "path": value}],
        )
    files = [
        dict(name="тест.txt", body=base64.b64encode(b"sent safely").decode()),
        dict(name="doc.md", path="doc.md"),
    ]
    send("chat-files", "with-files", files=files)
    m = until(right, "chat-files", "done")
    assert "тест.txt" in m[0]["text"] and "sent safely" not in m[0]["text"]
    assert str(base) not in str(m)
    send("chat-workers", "restricted", delegate=True, workers=["kimi"])
    assert until(right, "chat-workers", "done")[-1]["text"] == "grant enforced"
    reject("chat-workers", "cant-delegate", delegate=True, plan=True)
    print(
        "PASS scoped delegation and local files, rejected hidden paths, symlinks, overrides and traversal"
    )
    for adapter in ["claude", "omp"]:
        name = "chat-approval-" + adapter
        for choice in ["approve", "deny", "pending"]:
            send(name, choice, adapter)
            until_at = time.monotonic() + 3
            while time.monotonic() < until_at:
                perm = request(right, type="chat", id=name)["session"]["permission"]
                if perm:
                    break
                time.sleep(0.025)
            assert perm and "demo.txt" in perm["detail"]
            decision = dict(
                type="decision",
                id=name,
                request=perm["id"],
                approve=choice == "approve",
            )
            rejected(right, **{**decision, "request": "old"})
            rejected(left, **{**decision, "id": "chat-files"})
            if choice == "pending":
                request(left, type="stop", id=name)
                until(right, name, "error")
            else:
                request(right, **decision)
                until(left, name, "done")
            rejected(right, **decision)
    print(
        "PASS Claude and ACP approval, denial, wrong chat, replay and cancellation from a second client"
    )

    def offer(sid, agent, task):
        send(sid, task, agent)
        until(left, sid, "done")
        cmd = request(right, type="chat", id=sid)["session"]["terminal"]
        assert cmd["status"] == "offered"
        return dict(type="terminal", profile="shell", chat=sid, offer=cmd["id"])

    denied = offer("chat-declined", "codex", "interactive")
    request(left, type="terminal_decline", id=denied["chat"], offer=denied["offer"])
    rejected(right, **denied, open=True)
    for sid, agent, task in (
        ("chat-tty", "codex", "interactive"),
        ("chat-continue", "claude", "continue-claude"),
    ):
        pending = offer(sid, agent, task)
        rejected(left, **{**pending, "chat": "chat-files"}, open=True)
        request(right, **pending, open=True)
        rejected(left, **pending, open=True)
        if agent == "claude":
            rejected(left, type="turn", id=sid, profile=agent, text="two", nonce="two")
            needle = "RESUMED " + sid
        else:
            needle = "input applied"
            request(right, **pending, input=needle + "\n", seq=1)
        for _ in range(60):
            res = request(right, **pending)
            if needle in base64.b64decode(res["output"]).decode(errors="ignore"):
                break
            time.sleep(0.025)
        else:
            raise RuntimeError("interactive timeout")
        request(right, **pending, close=True)
        for _ in range(30):
            if (
                request(left, type="chat", id=sid)["session"]["terminal"]["status"]
                == "closed"
            ):
                break
            time.sleep(0.05)
        else:
            raise RuntimeError("terminal still open")
        rejected(right, **pending, open=True)
    print(
        "PASS terminal request, decline, cross-chat and second-terminal rejection, interactive I/O, Claude resume and exit"
    )


def check_workspace(base, left, right):
    path = base / "library" / "books"
    path.mkdir(parents=True)
    (path / "sample.txt").write_text("ok")
    (path / "shortcut").symlink_to(base)
    (base / ".hidden").mkdir()
    (base / "alias").symlink_to(path)
    mapping = request(right, type="folders", base="")
    assert (
        mapping["path"] == str(base)
        and {"name": "library", "path": "library", "child": True} in mapping["folders"]
    )
    assert not any(v["name"] in ["alias", ".hidden"] for v in mapping["folders"])
    # The navigation hint is lazy. Even a leaf can be selected and opened.
    assert request(left, type="folders", base="library")["folders"] == [
        {"name": "books", "path": "library/books", "child": True}
    ]
    assert request(right, type="folders", base="library/books")["folders"] == []
    for directory in [
        "alias",
        "library/books/shortcut",
        "..",
        "/",
        "library/../.hidden",
        ".hidden",
    ]:
        rejected(left, type="folders", base=directory)
    req = dict(type="turn", profile="codex", id="chat-move")
    request(left, **req, text="before", nonce="before")
    until(right, "chat-move", "done")
    change = dict(
        type="change_directory", id="chat-move", base="library/books", previous=""
    )
    result = request(right, **change)
    assert result["name"] == "books"
    assert request(left, type="project_files", base="library/books") == ["sample.txt"]
    rejected(right, **change)
    rejected(left, **req, nonce="stale", text="stale", cwd="")
    request(right, **req, nonce="moved", text="moved", cwd="library/books")
    assert until(left, "chat-move", "done")[-1]["text"] == "ok-moved"
    assert request(right, type="chat", id="chat-move")["session"]["project"] == "books"
    assert request(right, type="chat", id="chat-codex")["session"]["cwd"] == ""
    shell = dict(type="terminal", chat="chat-move", profile="shell")
    request(left, **shell, open=True, input="pwd\n", seq=1, rows=18, cols=80)
    for _ in range(45):
        if str(path).encode() in base64.b64decode(request(left, **shell)["output"]):
            break
        time.sleep(0.04)
    else:
        raise AssertionError("terminal must start in selected workspace")
    request(
        right,
        type="change_directory",
        id="chat-move",
        base="",
        previous="library/books",
    )
    request(left, **shell, input="pwd\n", seq=2)
    time.sleep(0.12)
    assert (
        base64.b64decode(request(left, **shell)["output"]).count(str(path).encode())
        >= 2
    )
    request(left, **shell, close=True)
    print(
        "PASS directory scoped to one chat, retained public history, new and existing terminals, stale and symlink rejection"
    )
    request(
        left,
        type="turn",
        id="chat-native",
        profile="claude",
        nonce="workflow",
        text="native-work",
    )
    saw_hook = False
    for _ in range(140):
        s = request(right, type="chat", id="chat-native")["session"]
        assert len(s["nativeWorkers"]) <= 1
        assert "fixture-hidden" not in json.dumps(s)
        if s["nativeWorkers"] and s["nativeWorkers"][0]["title"] == "Explore":
            saw_hook = True
        if (
            len(s["nativeWorkers"]) == 1
            and s["nativeWorkers"][0]["note"] == "Проверяю узкую ширину"
        ):
            break
        time.sleep(0.025)
    else:
        raise AssertionError("missing native subagent")
    assert saw_hook
    assert s["nativeWorkers"][0]["title"] == "Проверка экрана"
    assert s["nativeWorkers"][0]["model"] == "claude-sonnet-4-6"
    messages = until(right, "chat-native", "done")
    assert "hidden-child" not in json.dumps(messages)
    native_session = request(left, type="chat", id="chat-native")["session"]
    assert not native_session["nativeWorkers"]
    assert native_session["recentWorkers"][0]["provider"] == "Claude"
    assert [w["outcome"] for w in native_session["recentWorkers"]] == ["completed","unknown"]
    assert messages[-1]["thinking"]["summary"] == "Visible review"
    assert "private-fixture" not in json.dumps(messages)
    print(
        "PASS Claude native worker status, hidden child transcript and automatic removal"
    )


def main():
    with TemporaryDirectory() as tmp:
        base = Path(tmp).resolve()
        config(base)
        panels = base / "panels"
        panels.mkdir()
        env = {
            "COVE_CONFIG_DIR": str(base),
            "HOME": str(base),
            "LANG": "en_US.UTF-8",
            "PATH": "/usr/bin:/bin",
        }
        host = subprocess.Popen(
            [
                exe,
                "host",
                "--state",
                base,
                "--project",
                base,
                "--bind",
                "127.0.0.1:0",
                "--panels",
                panels,
                "--profiles",
                base / "profiles.json",
                "--clients",
                "2",
                "--json",
                "--control",
            ],
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
        )
        clients = []
        try:
            for i in range(2):
                invitation = json.loads(host.stdout.readline())["code"]
                client = subprocess.Popen(
                    [exe, "client"],
                    env=env,
                    stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE,
                    text=True,
                )
                clients.append(client)
                client.stdin.write(invitation + "\n")
                client.stdin.flush()
                meta = json.loads(client.stdout.readline())
                assert "access" not in meta and "argv" not in json.dumps(meta)
            left, right = clients
            check_shell(left)
            check_preferences(left, right)
            check_files(base, env, left, right)
            host.stdin.write("invite\ninvite\n")
            host.stdin.flush()
            previous = json.loads(host.stdout.readline())["code"]
            fresh = json.loads(host.stdout.readline())["code"]
            assert previous != fresh
            probe = subprocess.run(
                [exe, "client"],
                env=env,
                text=True,
                input=previous + "\n",
                capture_output=True,
                timeout=8,
            )
            assert probe.returncode != 0
            probe = subprocess.run(
                [exe, "client"],
                env=env,
                text=True,
                input=fresh + '\n{"type":"snapshot"}\n',
                capture_output=True,
                timeout=8,
            )
            assert probe.returncode == 0 and len(probe.stdout.splitlines()) == 2
            print("Rotated an unused invitation without revoking the active clients")
            left.stdin.write(
                json.dumps({"type": "plugin_create", "title": "Test", "rows": []})
                + "\n"
            )
            left.stdin.flush()
            assert "error" in json.loads(left.stdout.readline())
            request(
                left,
                type="turn",
                id="chat-plugin",
                profile="codex",
                nonce="publish",
                text="publish",
            )
            transcript = until(left, "chat-plugin", "done")
            link = next(m for m in transcript if "panel" in m)
            assert link["nonce"] == "publish" and not link["panel"]["focus"]
            snap = request(right, type="snapshot")
            assert len(snap["panels"]) == 1
            panel = snap["panels"][0]
            assert panel["title"] == "QA" and panel["rows"] == [
                {"label": "Tests", "value": "18"}
            ]
            key = "ext." + panel["id"]
            assert link["panel"]["key"] == key
            request(right, type="place", key=key, place="bottom", full=False)
            request(left, type="place", key="progress", place="left", full=True)
            for family, item in [
                ("models", "codex"),
                ("chats", "chat-codex"),
                ("limits", "codex.0"),
            ]:
                request(left, type="pin", key=family, item=item, on=True)
                assert request(right, type="snapshot")["pins"][family] == [item]
            assert request(left, type="snapshot")["placements"][key] == {
                "place": "bottom",
                "full": False,
            }
            (panels / (panel["id"] + ".json")).unlink()
            snap = request(right, type="snapshot")
            assert not snap["panels"] and key not in snap["placements"]
            print(
                "Only the agent can publish. Two clients saw the panel and pin groups on this host"
            )
            for adapter in adapters:
                sid = "chat-" + adapter
                first = dict(
                    type="turn", id=sid, profile=adapter, nonce="abc", text="one"
                )
                request(left, **first)
                assert request(right, **first)["duplicate"]
                request(
                    left, type="turn", id=sid, profile=adapter, nonce="def", text="two"
                )
                messages = until(right, sid, "done")
                assert [v["text"] for v in messages] == [
                    "one",
                    "ok-one",
                    "two",
                    "ok-two",
                ], messages
                journal = request(right, type="snapshot")["runs"]
                active = next(t for t in journal if t["id"] == sid)
                assert active["step"] == 2 and active["status"] == "working"
                assert (
                    len([e for e in active["events"] if e["type"] == "ticket.add"]) == 3
                )
                assert not any(e["type"] == "run.finish" for e in active["events"])
                print(
                    "PASS",
                    adapter,
                    "queued, resumed, deduplicated and paired with Progress",
                )
            request(
                left,
                type="turn",
                id="chat-codex",
                profile="codex",
                nonce="result",
                text="attach",
            )
            until(right, "chat-codex", "done")
            (base / "result.md").write_text("replaced locally")
            doc = request(right, type="preview", id="chat-codex", ref="D1")
            assert doc["markdown"] and "клиента" in doc["text"]
            for index in (1, 2):
                request(
                    left,
                    type="turn",
                    id="chat-claude",
                    profile="claude",
                    nonce="question" + str(index),
                    text="question",
                )
                until(left, "chat-claude", "done")
                active = next(
                    r
                    for r in request(right, type="snapshot")["runs"]
                    if r["id"] == "chat-claude"
                )
                assert active["status"] == "waiting" and active["qid"] == index
                request(
                    right,
                    type="answer",
                    id="chat-claude",
                    rev=active["rev"],
                    answer="Планшет",
                )
                active = next(
                    r
                    for r in request(left, type="snapshot")["runs"]
                    if r["id"] == "chat-claude"
                )
                last = active["events"][-1]
                assert (
                    last["type"] == "question.answer"
                    and last["id"] == "Q" + str(index)
                    and last["choice"] == "B"
                )
            print(
                "PASS independent chat and Progress, immutable snapshot and two questions"
            )
            request(
                left,
                type="turn",
                id="chat-lead",
                profile="codex",
                nonce="deny",
                text="denied",
            )
            assert until(right, "chat-lead", "done")[-1]["text"] == "no delegation"
            request(
                left,
                type="turn",
                id="chat-lead",
                profile="codex",
                nonce="allow",
                text="delegate",
                delegate=True,
                workers=["codex", "claude", "kimi", "omp"],
            )
            assert "три отчёта" in until(right, "chat-lead", "done")[-1]["text"]
            workers = [
                r
                for r in request(right, type="snapshot")["chats"]
                if r.get("parent") == "chat-lead"
            ]
            assert len(workers) == 10 and {t["profile"] for t in workers} == {
                "claude",
                "omp",
                "kimi",
            }
            request(
                left,
                type="turn",
                id="chat-lead",
                profile="codex",
                nonce="denyAgain",
                text="denied",
            )
            assert until(right, "chat-lead", "done")[-1]["text"] == "no delegation"
            print(
                "PASS six overlapping workers, four selected profiles, reusable host slots, scoped cancellation and no recursion"
            )
            request(
                left,
                type="turn",
                id="chat-kimi",
                profile="kimi",
                nonce="stop",
                text="slow",
            )
            time.sleep(0.1)
            request(right, type="stop", id="chat-kimi")
            assert until(left, "chat-kimi", "error")[-1]["text"] == "Остановлено"
            print("PASS stop from a second client")
            check_composer(base, left, right)
            check_workspace(base, left, right)
        finally:
            for p in clients:
                p.stdin.close()
                p.wait(timeout=5)
            host.terminate()
            host.wait(timeout=5)


if __name__ == "__main__":
    main()
