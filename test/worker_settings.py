"""Wire-level delegation regression. No provider, real account or terminal is used."""
import json
import os
import subprocess
import sys
import time
from pathlib import Path


def tool(name, **args):
    message = dict(id=1, method="tools/call", params=dict(name=name, arguments=args))
    output = subprocess.check_output(
        [os.environ["COVE_CLI"], "mcp"], input=json.dumps(message) + "\n", text=True, timeout=6
    )
    reply = json.loads(output)["result"]
    assert not reply["isError"], reply["content"][0]["text"]
    return json.loads(reply["content"][0]["text"])


def check(p):
    role, mode = p["input"][0]["text"].splitlines()[-1].split("/")
    enabled = 'mcp_servers.cove.tools.worker_start.approval_mode="approve"' in sys.argv
    assert enabled == (role == "parent" and mode == "full-access")
    assert p["approvalPolicy"] == ("never" if mode == "full-access" else "on-request")
    assert p["sandboxPolicy"]["type"] == ("dangerFullAccess" if mode == "full-access" else "workspaceWrite")
    assert p["approvalsReviewer"] == ("auto_review" if mode == "auto" else "user")
    if role == "other":
        assert p["model"] == "demo/base" and p["effort"] == "medium"
        assert not p.get("serviceTierForTurn")
        return "isolated"
    assert p["model"] == "demo/selected" and p["effort"] == "persistent"
    assert p["serviceTierForTurn"] == "ultrafast" and "serviceTier" not in p
    if role == "child":
        return "verified-" + mode
    info = tool("worker_list")
    assert info["canStart"]
    expected = dict(model="demo/selected", effort="persistent",
                    permissionMode=mode, serviceTier="ultrafast")
    profile = next(r for r in info["profiles"] if r["id"] == "codex")
    for item in (profile, info["coordinator"]):
        assert all(item[k] == v for k, v in expected.items()), item
    for target in ["codex", "other"]:
        task = ("child/" + mode) if target == "codex" else "other/ask"
        # extra client fields must never override host authority
        value = tool("worker_start", profile=target, nonce=target + "-" + mode,
                     task=task, permissionMode="full-access", model="demo/base", effort="medium")
        start = time.monotonic()
        while True:
            result = tool("worker_read", id=value["id"])
            row = result["worker"]
            if not row["running"]:
                break
            assert time.monotonic() - start < 5
            time.sleep(.025)
        assert row["status"] == "done", row
        if target == "codex":
            assert all(row[k] == v for k, v in expected.items()), row
            assert result["latest"] == "verified-" + mode
        else:
            assert row["permissionMode"] == "ask" and result["latest"] == "isolated"
    return "checked-" + mode


def serve():
    def emit(**kw):
        print(json.dumps(kw), flush=True)

    thread = "example-test"
    for line in sys.stdin:
        body = json.loads(line)
        method = body["method"]
        if method == "initialize":
            emit(id=body["id"], result={"userAgent": "local/0"})
        if method in ("thread/start", "thread/resume"):
            emit(id=body["id"], result={"thread": {"id": thread}})
        if method != "turn/start":
            continue
        emit(id=body["id"], result={"turn": {"id": "test"}})
        ids = dict(threadId=thread, turnId="test")
        emit(method="turn/started", params=dict(ids, turn={"id": "test"}))
        value = check(body["params"])
        emit(method="item/completed", params=dict(ids, item=dict(id="a", type="agentMessage", text=value)))
        emit(method="turn/completed", params=dict(ids, turn=dict(status="completed", id="test")))


def run():
    from contextlib import ExitStack
    from tempfile import TemporaryDirectory
    from network import machine, link
    from roundtrip import request, until

    with ExitStack() as stack:
        root = Path(stack.enter_context(TemporaryDirectory())).resolve()
        argv = [sys.executable, str(Path(__file__).resolve()), "serve"]
        profiles = [dict(id=name, tools="codex", label=name, model="demo/base", argv=argv)
                    for name in ("codex", "other")]
        _, env, codes = machine(stack, root, profiles=profiles, extra=["--terminal"])
        models = [dict(slug="demo/base", supported_reasoning_levels=["medium"],
                       default_reasoning_level="medium"),
                  dict(slug="demo/selected", supported_reasoning_levels=["medium", "persistent"],
                       default_reasoning_level="medium", service_tiers=[dict(id="ultrafast")])]
        path = root / ".codex" / "models_cache.json"
        path.parent.mkdir(exist_ok=True)
        path.write_text(json.dumps(dict(models=models)))
        a, b = [link(stack, env, c)[0] for c in codes]
        for mode in ("full-access", "auto", "ask"):
            sid = "chat-owner-" + mode
            request(a, type="turn", id=sid, text="parent/" + mode, profile="codex",
                    model="demo/selected", effort="persistent", serviceTier="ultrafast",
                    permissionMode=mode, delegate="auto", nonce="turn-" + mode)
            try:
                assert until(b, sid, "done")[-1]["text"] == "checked-" + mode
            finally:
                if (root / "trace").is_file():
                    raise AssertionError((root / "trace").read_text())
            print("PASS", mode, "same-profile inheritance, independent account stays scoped")


if __name__ == "__main__":
    if sys.argv[1] == "serve":
        try:
            serve()
        except Exception:
            import traceback
            with open("trace", "a") as out:
                traceback.print_exc(file=out)
            raise
    else:
        run()
