"""Two Riff clients, disposable Claude Code control pipe and streaming chat."""
import json
import os
import sys
import time
from contextlib import ExitStack
from pathlib import Path
from shlex import quote
from tempfile import TemporaryDirectory


def emit(**event):
    print(json.dumps(event), flush=True)


def fixture(args):
    home = Path(os.environ["HOME"])
    directory = Path(os.environ.get("CLAUDE_CONFIG_DIR", home))
    secondary = directory != home
    if args == ["auth", "login"]:
        assert secondary
        (directory / "ready").touch()
        return
    if "--no-session-persistence" not in args:
        assert "--permission-prompt-tool" in args
        assert args[args.index("--model") + 1] == "fable"
        assert args[args.index("--effort") + 1] == "max"
        assert json.loads(sys.stdin.readline())["type"] == "user"
        emit(type="rate_limit_event", rate_limit_info={
            "status": "allowed",
            "unifiedWindows": {"five_hour": {"utilization": 0.79}},
            "private": "do-not-export",
        })
        emit(type="assistant", session_id="local", message={
            "content": [{"type": "text", "text": "OK"}],
        })
        emit(type="result", session_id="local", is_error=False, result="OK")
        return
    assert Path.cwd() != home
    assert "--strict-mcp-config" in args and "--disable-slash-commands" in args
    assert args[args.index("--tools") + 1] == ""
    assert json.loads(args[args.index("--mcp-config") + 1]) == {"mcpServers": {}}
    assert json.loads(args[args.index("--settings") + 1])["disableAllHooks"]
    if secondary:
        assert directory.name.startswith("profile-")
        assert not {"CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"}.intersection(os.environ)
    ready = not secondary or (directory / "ready").exists()
    for kind in ("initialize", "get_usage"):
        frame = json.loads(sys.stdin.readline())
        assert frame["type"] == "control_request" and frame["request"] == {"subtype": kind}
        emit(type="control_response", response={"request_id": "unrelated", "subtype": "error"})
        alias = "sonnet" if secondary else "fable"
        if kind == "initialize":
            if (home / "legacy").exists():
                return
            data = {"models": [
                {"value": "default", "resolvedModel": "claude-opus-5-6"},
                {"value": alias, "resolvedModel": "claude-" + alias + ("-5-2" if ready else "-5-1"),
                 "supportsEffort": True, "supportedEffortLevels": ["low", "high", "max"]},
            ], "account": {"email": "do-not-export"}}
        else:
            data = {"rate_limits_available": ready, "session": {"token": "do-not-export"},
                    "rate_limits": {"five_hour": {"utilization": 71 if secondary else 38},
                                    "seven_day": {"utilization": 11, "resets_at": "2099-01-02T03:04:05Z"}}}
        emit(type="control_response", response={
            "request_id": frame["request_id"], "subtype": "success", "response": data,
        })
    # The control path must never send a user message.
    if sys.stdin.readline():
        (home / "unexpected-turn").touch()


def test():
    from network import app, link, request
    from roundtrip import until

    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp)
        local = root / ".local/bin"
        local.mkdir(parents=True)
        executable = local / "claude"
        executable.write_text("#!/bin/sh\nexec " + quote(sys.executable) + " " +
                              quote(str(Path(__file__).resolve())) + ' --fixture "$@"\n')
        executable.chmod(0o700)
        env = dict(HOME=tmp, PATH="/usr/bin:/bin", LANG="en_US.UTF-8",
                   ANTHROPIC_API_KEY="fixture", ANTHROPIC_AUTH_TOKEN="fixture",
                   CLAUDE_CODE_OAUTH_TOKEN="fixture")
        custom = root / ".config/cove/profiles.json"
        custom.parent.mkdir(parents=True)
        custom.write_text(json.dumps([{"id": "custom", "label": "Custom", "tools": "claude",
            "argv": ["/usr/bin/touch", str(root / "wrapper-started")]}]))
        custom.chmod(0o600)

        def start(state):
            state.mkdir()
            proc = app(stack, ["host", "--agents", "--terminal", "--bind", "127.0.0.1:0",
                               "--project", root, "--state", state, "--clients", "2",
                               "--json", "--control"], env)
            return [link(stack, env, json.loads(proc.stdout.readline())["code"])[0] for _ in range(2)]

        def wait(client, condition):
            deadline = time.monotonic() + 8
            while time.monotonic() < deadline:
                snap = request(client, type="snapshot")
                assert "do-not-export" not in str(snap)
                profiles = {p["id"]: p for p in snap["profiles"]}
                usage = snap["usage"]
                reports = {r["id"]: r["windows"] for r in usage["reports"]}
                if usage.get("at") and not usage["busy"] and condition(profiles, reports):
                    return profiles, reports
                time.sleep(0.04)
            raise AssertionError(("timeout", list(profiles), list(reports)))

        a, b = start(root / "state")
        profiles, reports = wait(a, lambda p, r: p["claude"]["usageId"] in r)
        key = profiles["claude"]["usageId"]
        assert key == "claude-2" and profiles["claude"]["models"] == ["fable"]
        assert profiles["claude"]["capabilities"][""]["title"] == "claude-opus-5-6"
        assert profiles["custom"]["models"] == ["haiku", "opus", "sonnet"]
        assert [x["remaining"] for x in reports[key]] == [62, 89]
        assert reports[key][1]["reset"] == 4071006245000
        request(a, type="profile_scan")
        assert wait(b, lambda p, r: True)[0]["claude"]["models"] == ["fable"]
        request(b, type="turn", id="chat-cli", profile="claude", nonce="turn1", text="fixture", model="fable", effort="max")
        assert until(a, "chat-cli", "done")[-1]["text"] == "OK"
        wait(a, lambda p, r: [x["remaining"] for x in r[key]] == [21, 89])
        print("PASS Claude control requests, versioned alias selection, partial streaming quotas on both clients")
        added = request(a, type="profile_save", tools="claude", label="Other", base="claude", separate=True, model=None)
        secondary = next(p for p in added if p.get("separate"))
        pid, other = secondary["id"], secondary["usageId"]
        assert other != key
        before, reports = wait(b, lambda p, r: p[pid]["models"] == ["sonnet"])
        assert before[pid]["capabilities"]["sonnet"]["title"] == "claude-sonnet-5-1"
        assert other not in reports
        login = dict(type="terminal", profile=pid, chat="chat-login", login=True)
        result = request(a, **login, open=True)
        for _ in range(80):
            if result["closed"]:
                break
            time.sleep(0.04)
            result = request(a, **login)
        assert result["closed"]
        request(a, **login, close=True)
        after, reports = wait(a, lambda p, r: other in r)
        assert after[pid]["capabilities"]["sonnet"]["title"] == "claude-sonnet-5-2"
        assert after["claude"]["models"] == ["fable"]
        assert reports[other][0]["remaining"] == 29
        request(a, type="profile_remove", id=pid)
        wait(b, lambda p, r: pid not in p and other not in r)
        print("PASS native login isolation, missing quotas, login refresh and removal")
        (root / "legacy").touch()
        legacy, _ = start(root / "older")
        p, r = wait(legacy, lambda p, r: True)
        assert p["claude"]["models"] == ["haiku", "opus", "sonnet"] and key not in r
        assert not (root / "wrapper-started").exists()
        assert not (root / "unexpected-turn").exists()
        print("PASS legacy fallback, no wrapper execution, no user turn during discovery")


if __name__ == "__main__":
    if sys.argv[1:2] == ["--fixture"]:
        fixture(sys.argv[2:])
    else:
        test()
