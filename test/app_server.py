"""Two encrypted clients and a local deterministic Codex app-server stand-in."""

import json
import sys
import time
from pathlib import Path
from contextlib import ExitStack
from tempfile import TemporaryDirectory


def serve():
    assert sys.argv[-1] == "app-server" and any(
        "mcp_servers.cove.command" in a for a in sys.argv
    )

    def out(**msg):
        print(json.dumps(msg), flush=True)

    def read():
        return json.loads(input())

    def result(v):
        out(id=req["id"], result=v)

    thread = "example-1"
    n = 0
    while True:
        try:
            req = read()
        except EOFError:
            return
        p = req["params"]
        method = req["method"]
        if method == "initialize":
            result({"userAgent": "local/0"})
        if method in ("thread/start", "thread/resume"):
            if method == "thread/resume":
                assert p["threadId"] == thread
            result({"thread": {"id": thread}})
        if method != "turn/start":
            continue
        n += 1
        turn = str(n)
        assert p["threadId"] == thread and p["model"] == "demo/codex"
        text = p["input"][0]["text"].splitlines()[-1]
        args = {"threadId": thread, "turnId": turn, "itemId": "x"}

        def event(method, **payload):
            out(method=method, params={**args, **payload})

        def ask(method, key, **kwargs):
            out(id=key, method=method, params={**args, **kwargs})
            data = read()
            assert data["id"] == key
            return data

        result({"turn": {"id": turn}})
        event("turn/started", turn={"id": turn})
        event("item/agentMessage/delta", delta="private-child", threadId="not-current")
        assert "error" in ask(
            "item/commandExecution/requestApproval",
            501,
            command="ignored",
            turnId="wrong-turn",
        )
        if text in ("ask", "stop"):
            assert (
                p["approvalPolicy"] == "on-request" and p["approvalsReviewer"] == "user"
            )
            assert p["sandboxPolicy"]["type"] == "workspaceWrite"
            event(
                "item/completed",
                item={
                    "id": "worker",
                    "type": "collabAgentToolCall",
                    "agentsStates": {
                        "sub1": {"status": "running", "message": "hidden-child"}
                    },
                },
            )
            decision = ask(
                "item/commandExecution/requestApproval",
                502,
                command="git status",
                cwd="/project",
            )["result"]
            if text == "stop":
                return
            assert decision == {"decision": "accept"}
            event(
                "item/completed",
                item={
                    "id": "worker",
                    "type": "subAgentActivity",
                    "agentThreadId": "sub1",
                    "kind": "completed",
                },
            )
            q = {
                "id": "q1",
                "question": "Which screen?",
                "options": [{"label": "Fold", "description": "Closed display"}],
            }
            assert ask("item/tool/requestUserInput", "choice", questions=[q])["result"][
                "answers"
            ]["q1"]["answers"] == ["Fold"]
            event(
                "item/started",
                item={
                    "id": "x",
                    "type": "fileChange",
                    "changes": [{"path": "file.md", "diff": "+new"}],
                },
            )
            assert ask("item/fileChange/requestApproval", 503, reason="Write")[
                "result"
            ] == {"decision": "decline"}
            assert ask(
                "item/permissions/requestApproval",
                504,
                permissions={"network": {"enabled": True}},
            )["result"] == {"permissions": {}, "scope": "turn"}
            assert (
                ask(
                    "item/tool/requestUserInput",
                    505,
                    questions=[dict(q, isSecret=True)],
                )["result"]["answers"]["q1"]["answers"]
                == []
            )
        elif text == "auto":
            assert (
                p["approvalsReviewer"] == "auto_review"
                and p["sandboxPolicy"]["type"] == "workspaceWrite"
            )
        elif text == "full":
            assert (
                p["approvalPolicy"] == "never"
                and p["sandboxPolicy"]["type"] == "dangerFullAccess"
            )
        elif text == "plan":
            assert p["sandboxPolicy"]["type"] == "readOnly"
        elif text == "again":
            assert n == 1
        else:
            raise AssertionError(text)
        event(
            "thread/tokenUsage/updated",
            tokenUsage={"last": {"totalTokens": 128}, "modelContextWindow": 512},
        )
        for delta in ["hello", " world"]:
            event("item/agentMessage/delta", delta=delta)
        event(
            "item/completed",
            item={"type": "agentMessage", "id": "x", "text": "hello world!"},
        )
        event("turn/completed", turn={"id": turn, "status": "completed"})


def check():
    from network import machine, link, request, rejected
    from roundtrip import until

    with TemporaryDirectory() as tmp, ExitStack() as stack:
        profiles = [
            {
                "id": "codex",
                "tools": "codex",
                "label": "Codex",
                "model": "demo/codex",
                "argv": [sys.executable, str(Path(__file__).resolve()), "serve"],
            }
        ]
        root = Path(tmp).resolve()
        _, env, codes = machine(
            stack, root / "WithTerminal", profiles=profiles, extra=["--terminal"]
        )
        a, b = [link(stack, env, c)[0] for c in codes]
        sid = "chat-events"

        def send(client, text, **rest):
            return request(
                client,
                type="turn",
                id=sid,
                text=text,
                profile="codex",
                nonce=text,
                **rest,
            )

        def chat():
            return request(b, type="chat", id=sid)

        def pending(check):
            start = time.monotonic()
            while time.monotonic() - start < 8:
                s = chat()["session"]
                p = s.get("permission")
                if p and check(p):
                    return p
                assert s["status"] != "error"
                time.sleep(0.025)
            raise AssertionError("prompt timeout")

        def respond(q, yes, **more):
            return request(
                b, type="decision", id=sid, request=q["id"], approve=yes, **more
            )

        snap = request(a, type="snapshot")
        assert "full-access" in snap["profiles"][0]["permissions"]
        send(a, "ask")
        p = pending(lambda p: "git status" in p["detail"])
        assert len(chat()["session"]["nativeWorkers"]) == 1
        rejected(
            a,
            type="decision",
            id=sid,
            request=p["id"],
            approve=True,
            response="not a decision",
        )
        respond(p, True)
        rejected(a, type="decision", id=sid, request=p["id"], approve=True)
        q = pending(lambda p: p.get("question"))
        assert not chat()["session"]["nativeWorkers"]
        assert q["question"]["choices"][0]["label"] == "Fold"
        rejected(a, type="decision", id=sid, request=q["id"], approve=True)
        respond(q, True, response="Fold")
        respond(pending(lambda p: "file.md" in p["detail"]), False)
        respond(pending(lambda p: "network" in p["detail"]), False)
        transcript = until(a, sid, "done")
        assert [(r["role"], r["text"]) for r in transcript] == [
            ("user", "ask"),
            ("assistant", "hello world!"),
        ]
        assert chat()["session"]["contextPct"] == 25
        for label, mode in [
            ("auto", "auto"),
            ("full", "full-access"),
            ("plan", "full-access"),
        ]:
            send(b, label, permissionMode=mode, plan=label == "plan")
            until(b, sid, "done")
        send(a, "stop")
        stale = pending(lambda p: "git status" in p["detail"])
        request(b, type="stop", id=sid)
        until(a, sid, "error")
        rejected(a, type="decision", id=sid, request=stale["id"], approve=True)
        send(b, "again")
        until(b, sid, "done")
        _, env, codes = machine(stack, root / "Limited", profiles=profiles)
        c = link(stack, env, codes[0])[0]
        assert (
            "full-access"
            not in request(c, type="snapshot")["profiles"][0]["permissions"]
        )
        rejected(
            c,
            type="turn",
            id=sid,
            text="full",
            profile="codex",
            nonce="f",
            permissionMode="full-access",
        )
        print(
            "PASS app-server streaming, cancellation, resume, context, workers and exact-once replies across clients"
        )
        print(
            "PASS modes are host scoped, plan is read-only, child text and secret requests stay out of chat"
        )


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "serve":
        serve()
    else:
        check()
