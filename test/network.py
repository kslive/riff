"""Two real Rust hosts. Both devices have exactly one pairing and no secondary grant."""

import base64
import json
import secrets
import statistics
import subprocess
import time
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from roundtrip import config, exe, request, rejected


def line(process, value):
    process.stdin.write(value + "\n")
    process.stdin.flush()
    return json.loads(process.stdout.readline())


def app(stack, args, env, program=None):
    p = subprocess.Popen(
        [program or exe, *args], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env
    )

    def stop():
        p.stdin.close()
        try:
            p.wait(2)
        except subprocess.TimeoutExpired:
            p.kill()
            p.wait(3)
        p.stdout.close()

    stack.callback(stop)
    return p


def machine(stack, base, primary=False, extra=None, profiles=None, *, remember=False, vault_key=None, program=None):
    config(base)
    if profiles is not None:
        (base / "profiles.json").write_text(json.dumps(profiles))
    panels = base / "panels"
    panels.mkdir(exist_ok=True)
    env = {
        "COVE_CONFIG_DIR": str(base),
        "HOME": str(base),
        "LANG": "en_US.UTF-8",
        "PATH": "/usr/bin:/bin",
    }
    args = [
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
        "--name",
        base.name,
    ]
    if primary:
        args.append("--primary")
    if remember:
        args.append("--remember")
    p = app(stack, args + (extra or []), env, program)
    if remember:
        p.stdin.buffer.write(vault_key or secrets.token_bytes(32))
        p.stdin.buffer.flush()
    return p, env, [json.loads(p.stdout.readline())["code"] for _ in range(2)]


def link(stack, env, code):
    c = app(stack, ["client"], env)
    meta = line(c, code)
    assert not any(key in meta for key in ["access", "address", "pin", "token"])
    return c, meta


def route(p, host, **body):
    return request(p, type="route", host=host, request=body)


def wait(p, host, chat, status="done"):
    start = time.monotonic()
    while time.monotonic() - start < 10:
        response = route(p, host, type="chat", id=chat)
        if response["session"]["status"] == status:
            return response
        time.sleep(0.04)
    raise RuntimeError("chat timeout")


def benchmark(check, n=40):
    initial = check(None)
    elapsed = []
    for _ in range(n):
        start = time.perf_counter()
        snapshot = check(initial["revision"])
        elapsed.append((time.perf_counter() - start) * 1000)
        if snapshot.get("same") != True:
            initial = snapshot
    print(
        f"{n} reads over loopback: median {statistics.median(elapsed):.2f} ms, p95 {sorted(elapsed)[int(n * 0.95) - 1]:.2f} ms, full JSON {len(json.dumps(initial))} bytes, unchanged {len(json.dumps(snapshot))}"
    )


def check():
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp).resolve()
        primary, env, codes = machine(stack, root / "Studio", True)
        phone, a = link(stack, env, codes[0])
        assert line(primary, "invite_status") == {"pending": True, "redeemed": False}
        tablet, b = link(stack, env, codes[1])
        assert a["host"] == b["host"] and b["primary"]
        assert line(primary, "invite_status") == {"pending": False, "redeemed": True}
        direct = request(phone, type="snapshot")
        assert direct["remotes"] == []
        leaf, leafenv, invites = machine(stack, root / "Mini")
        remote = line(primary, "link " + invites[0])
        host = remote["host"]
        assert host != a["host"]
        updated = request(phone, type="snapshot", since=direct["revision"])
        assert [x["host"] for x in updated["remotes"]] == [host]
        assert request(tablet, type="snapshot")["remotes"] == updated["remotes"]
        export = json.dumps(updated["remotes"])
        for word in (
            '"access"',
            '"address"',
            "cove1/",
            "127.0.0.1:",
            '"argv"',
            str(root),
        ):
            assert word not in export
        for cmd in ["route", "through", "release_view", "forget", "link", "arbitrary"]:
            rejected(phone, type="route", host=host, request={"type": cmd})
        rejected(tablet, type="route", host="unknown", request={"type": "snapshot"})
        print(
            "PASS one direct pairing, live discovery on both clients, no nested route or credentials"
        )
        sample = root / "Mini" / "sample"
        sample.mkdir()
        (sample / "check.txt").write_text("ok")
        folders = route(phone, host, type="folders", base="")["folders"]
        assert {"name": "sample", "path": "sample", "child": True} in folders
        assert route(tablet, host, type="folders", base="sample")["folders"] == []
        assert route(tablet, host, type="project_files", base="sample") == ["check.txt"]
        local = request(phone, type="folders", base="")["folders"]
        assert "sample" not in [f["name"] for f in local]
        print("PASS lazy folder and file navigation through a paired host")
        sid = "chat-shared"
        route(
            phone, host, type="turn", id=sid, profile="codex", text="first", nonce="f1"
        )
        assert wait(tablet, host, sid)["messages"][-1]["text"] == "ok-first"
        route(
            tablet,
            host,
            type="turn",
            id=sid,
            profile="codex",
            text="second",
            nonce="s1",
        )
        assert wait(phone, host, sid)["messages"][-1]["text"] == "ok-second"
        assert not request(phone, type="snapshot")["chats"]
        named = {
            "type": "rename_chat",
            "chat": sid,
            "previous": "",
            "name": "Лёша · Android",
        }
        route(phone, host, **named)
        assert (
            route(tablet, host, type="snapshot")["organization"]["aliases"][sid]
            == named["name"]
        )
        assert sid not in request(phone, type="snapshot")["organization"]["aliases"]
        rejected(tablet, type="route", host=host, request=named)
        info = route(phone, host, type="chat", id=sid)
        assert info["session"]["profile"] == "codex" and len(info["messages"]) >= 4
        route(
            tablet,
            host,
            type="turn",
            profile="codex",
            id=sid,
            nonce="label",
            text="check-alias",
        )
        assert wait(phone, host, sid)["messages"][-1]["text"] == "ok-check-alias"
        local_index = route(tablet, host, type="snapshot")["organization"]
        assert local_index["aliases"][sid] == named["name"]
        until = time.monotonic() + 8
        while time.monotonic() < until:
            visible = request(phone, type="snapshot", assistant=True)["assistant"][
                "sessions"
            ]
            if any(
                row["host"] == host
                and row["chat"] == sid
                and row["title"] == named["name"]
                for row in visible
            ):
                break
            time.sleep(0.09)
        else:
            raise AssertionError("Riff assistant still sees stale chat title")
        route(tablet, host, **(named | {"name": "", "previous": named["name"]}))
        assert sid not in route(phone, host, type="snapshot")["organization"]["aliases"]
        print(
            "PASS per-Mac agent name, permission scope, history, stale edit and reset"
        )
        shell = {"type": "terminal", "profile": "shell", "chat": sid}
        for c, token in [(phone, "phone"), (tablet, "tablet")]:
            route(
                c,
                host,
                **shell,
                open=True,
                rows=22,
                cols=80,
                input=f"printf 'here={token}\\n'\n",
                seq=1,
            )
        time.sleep(0.15)
        for c, token, other in [
            (phone, b"phone", b"tablet"),
            (tablet, b"tablet", b"phone"),
        ]:
            raw = base64.b64decode(route(c, host, **shell)["output"])
            assert token in raw and other not in raw
        print("PASS turns resume on the target Mac, per-device PTYs stay isolated")
        initial = route(phone, host, type="snapshot")
        assert initial["remotes"] is None
        check_updates(phone, tablet, host, root)
        check_assistant(phone, tablet, host, sid)
        check_extension(phone, tablet, host, sid, root)
        benchmark(lambda since: request(phone, type="snapshot", since=since))
        benchmark(lambda since: route(phone, host, type="snapshot", since=since))
        request(
            phone,
            type="turn",
            id="chat-primary",
            nonce="same-name",
            text="first",
            profile="codex",
        )
        quoted = {
            "type": "assistant_turn",
            "text": "Проверь тесты в чате «first»",
            "profile": "claude",
            "nonce": "same",
        }
        choices = request(phone, **quoted)["choose"]
        assert {item["host"] for item in choices} == {host, a["host"]}
        assert all("summary" not in item and "messages" not in item for item in choices)
        assert not any(
            m["nonce"] == "same"
            for r in request(tablet, type="snapshot", assistant=True)["assistant"][
                "rooms"
            ]
            for m in r["messages"]
            if "nonce" in m
        )
        print(
            "PASS matching titles on two Macs prompt for a choice before any dispatch"
        )
        request(phone, type="forget")
        rejected(phone, type="snapshot")
        assert route(tablet, host, **shell)["ack"] == 1
        route(tablet, host, **shell, close=True)
        primary.stdin.write('links {"v":1,"clients":[]}\n')
        primary.stdin.flush()
        for _ in range(20):
            if not request(tablet, type="snapshot")["remotes"]:
                break
            time.sleep(0.03)
        rejected(tablet, type="route", host=host, request={"type": "snapshot"})
        assert not request(tablet, type="snapshot")["remotes"]
        print(
            "PASS owner removal is immediate, no dependent lost when another client leaves"
        )


def check_extension(phone, tablet, host, sid, root):
    def publish(text):
        route(phone, host, type="turn", profile="codex", nonce=text, text=text, id=sid)
        wait(tablet, host, sid)
        return next(
            v
            for v in route(tablet, host, type="snapshot")["panels"]
            if v["title"] == "Ревью"
        )

    first = publish("review")
    assert first["interactive"] and "view" not in first and first["version"] == 1
    key = first["id"]
    route(phone, host, type="place", key="ext." + key, place="right", full=True)
    view = {"type": "panel", "id": key, "version": 1}
    initial = route(tablet, host, **view)
    assert "Riff.save" in initial["view"]["script"]
    action = {**view, "type": "panel_action", "revision": 0, "value": [0]}
    assert route(phone, host, **action) == {"value": [0], "revision": 1}
    rejected(tablet, type="route", host=host, request=action)
    rejected(tablet, **view)
    next_panel = publish("upgrade")
    assert next_panel["id"] == key and next_panel["version"] == 2
    assert next_panel["stateRevision"] == 1
    rejected(tablet, type="route", host=host, request=view)
    updated = route(tablet, host, **(view | {"version": 2}))
    assert "тёмную тему" in updated["view"]["script"] and updated["state"]["value"] == [
        0
    ]
    assert route(phone, host, type="snapshot")["placements"]["ext." + key] == {
        "place": "right",
        "full": True,
    }
    # A local collector can run with no panel open. It must not publish
    # arbitrary state or overwrite a simultaneous edit from a paired device.
    command = [
        exe, "plugin-state", "--panels", root / "Mini" / "panels",
        "--id", key, "--version", "2",
    ]
    assert json.loads(subprocess.check_output(command)) == updated["state"]
    sample = {"id": "jobs", "label": "Active jobs", "short": "Jobs", "value": 0}
    mapped = route(phone, host, type="snapshot")
    panel = next(p for p in mapped["panels"] if p["id"] == key)
    assert panel["metrics"] == [sample] and panel.get("metricsAt")
    assert "source" not in panel["metrics"][0]
    assert json.loads(subprocess.check_output(command)) == updated["state"]
    state = {
        "details": "private-panel-field",
        "riffMetrics": [sample],
        "riffMetricsAt": 1750000000000,
    }
    write = [*command, "--revision", "1"]
    before = route(tablet, host, type="snapshot")
    result = subprocess.check_output(write, input=json.dumps(state).encode())
    assert json.loads(result) == {"revision": 2}
    for cmd, data in [(write, b"{}"), ([*command, "--revision", "2"], b" " * 16384 + b"{}")]:
        assert subprocess.run(cmd, input=data, capture_output=True).returncode
    after = route(tablet, host, type="snapshot", since=before["revision"])
    assert "private-panel-field" not in json.dumps(after)
    panel = next(p for p in after["panels"] if p["id"] == key)
    assert panel["metrics"] == [sample] and panel["metricsAt"] == state["riffMetricsAt"]
    assert "metrics" not in after["pins"]
    item = "ext." + key + ".jobs"
    route(tablet, host, type="pin", key="metrics", item=item, on=True)
    state["riffMetrics"][0]["value"] = 3
    route(phone, host, type="panel_action", id=key, version=2, revision=2, value=state)
    for client in (phone, tablet):
        snapshot = route(client, host, type="snapshot")
        assert snapshot["pins"]["metrics"] == [item]
        assert "metrics" not in request(client, type="snapshot")["pins"]
        panel = next(p for p in snapshot["panels"] if p["id"] == key)
        assert panel["metrics"][0]["value"] == 3 and panel["stateRevision"] == 3
    # Native state readings take precedence. Reverting to the original
    # state shape reactivates the saved binding without changing the view.
    state = {"revision": 3, "value": [18]}
    route(phone, host, type="panel_action", id=key, version=2, **state)
    mapped = route(tablet, host, type="snapshot")
    panel = next(p for p in mapped["panels"] if p["id"] == key)
    assert panel["metrics"][0]["value"] == 9
    assert json.loads(subprocess.check_output(command))["value"] == [18]
    print("PASS local readings and per-Mac metric pins sync to both routed devices")
    print(
        "PASS agent installs and upgrades an interactive plugin, state and placement preserved, stale writes blocked"
    )


def check_assistant(phone, tablet, host, sid):
    def get():
        return request(tablet, type="snapshot", assistant=True)["assistant"]

    def until(check):
        end = time.monotonic() + 9
        while time.monotonic() < end:
            obj = get()
            if check(obj):
                return obj
            time.sleep(0.07)
        raise AssertionError(str(obj)[:1000])

    def state(obj, status):
        return (
            obj["rooms"]
            and obj["rooms"][0]["status"] == "done"
            and obj["rooms"][0]["jobs"]
            and obj["rooms"][0]["jobs"][-1]["status"] == status
        )

    rejected(
        phone, type="turn", profile="claude", text="x", id="chat-hub-forged", nonce="1"
    )
    rejected(phone, type="route", host=host, request={"type": "assistant_turn"})
    target = {"host": host, "chat": sid}
    listed = until(lambda v: v["sessions"] and v["sessions"][0]["title"] == "first")[
        "sessions"
    ]
    assert (
        len(listed) == 1 and listed[0]["host"] == host and listed[0]["title"] == "first"
    )
    args = {
        "type": "assistant_turn",
        "profile": "claude",
        "text": "assistant-check tests",
        "nonce": "assign1",
        "target": target,
    }
    rejected(
        phone, **(args | {"target": {"host": host, "chat": "chat-no-such-thread"}})
    )
    request(phone, **args)
    assert request(phone, **args)["duplicate"]
    job = until(lambda v: state(v, "done"))["rooms"][0]["jobs"][0]
    assert job["result"] == "ok-from-assistant" and job["chat"] == sid
    assert not request(phone, type="snapshot")["chats"]
    assert route(phone, host, type="chat", id=sid)["session"]["profile"] == "codex"
    route(
        phone, host, type="turn", id=sid, text="later", nonce="later", profile="codex"
    )
    messages = wait(phone, host, sid)["messages"]
    assert sum(m["text"] == "from-assistant" for m in messages) == 1
    assert get()["rooms"][0]["jobs"][0]["result"] == "ok-from-assistant"
    request(
        phone,
        type="assistant_turn",
        profile="claude",
        text="assistant-question",
        nonce="assign2",
    )
    proposal = until(lambda v: state(v, "proposal"))["rooms"][0]["jobs"][-1]
    assert route(phone, host, type="chat", id=sid)["messages"] == messages
    request(tablet, type="assistant_decide", job=proposal["id"], approve=False)
    rejected(phone, type="assistant_decide", job=proposal["id"], approve=True)
    assert route(phone, host, type="chat", id=sid)["messages"] == messages
    request(
        phone,
        type="assistant_turn",
        profile="claude",
        text="assistant-question",
        nonce="assign3",
    )
    proposal = until(lambda v: state(v, "proposal"))["rooms"][0]["jobs"][-1]
    request(tablet, type="assistant_decide", job=proposal["id"], approve=True)
    rejected(phone, type="assistant_decide", job=proposal["id"], approve=True)
    until(lambda v: state(v, "done"))
    request(
        phone,
        type="assistant_turn",
        profile="codex",
        text="assistant-list",
        nonce="rooms",
    )
    rooms = until(
        lambda v: (
            len(v["rooms"]) == 2 and all(r["status"] == "done" for r in v["rooms"])
        )
    )["rooms"]
    assert len(next(r for r in rooms if r["profile"] == "codex")["jobs"]) == 0
    print(
        "PASS Claude assistant to existing Codex chat, correct reply after later turns, proposals and separate profiles"
    )


def check_updates(phone, tablet, host, root):
    panel = root / "Mini" / "panels" / "notes.json"
    initial = route(phone, host, type="snapshot")
    panel.write_text(
        json.dumps(
            {
                "id": "notes",
                "title": "Notes",
                "version": 1,
                "rows": [{"label": "Index", "value": "1"}],
            }
        )
    )
    changed = route(tablet, host, type="snapshot", since=initial["revision"])
    assert changed["panels"][0]["id"] == "notes"
    assert not request(tablet, type="snapshot")["panels"]
    print("PASS scoped catalog after devices have already joined")


if __name__ == "__main__":
    check()
