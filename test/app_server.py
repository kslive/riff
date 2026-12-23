"""Two encrypted clients and a local deterministic Codex app-server stand-in."""

import json
import os
import sys
import time
from pathlib import Path
from contextlib import ExitStack
from tempfile import TemporaryDirectory


def serve():
    assert sys.argv[-1] == "app-server" and any(
        "mcp_servers.cove.command" in a for a in sys.argv
    )

    assert 'skills.config=[{name="orca-progress",enabled=false},{name="myness",enabled=false}]' in sys.argv
    assert not any("myness_request_access.approval_mode" in a for a in sys.argv)
    assert not any("session_import.approval_mode" in a for a in sys.argv)
    for tool in [
        "sessions_list",
        "progress_start",
        "progress_report",
        "progress_read",
        "progress_finish",
    ]:
        assert f'mcp_servers.cove.tools.{tool}.approval_mode="approve"' in sys.argv
    assert not any("plugin_publish.approval_mode" in a for a in sys.argv)
    if any("mcp_servers.cove.args" in a and '"--control"' in a for a in sys.argv):
        assert 'mcp_servers.cove.tools.myness_status.approval_mode="approve"' in sys.argv
    workers_enabled = (
        'mcp_servers.cove.tools.worker_start.approval_mode="approve"' in sys.argv
    )

    def out(**msg):
        print(json.dumps(msg), flush=True)

    def read():
        return json.loads(input())

    def result(v):
        out(id=req["id"], result=v)

    forked = False
    separate = Path(os.environ.get("CODEX_HOME", ".")).name.startswith("profile-")
    thread = "example-2" if separate else "example-1"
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
        if method == "thread/fork":
            from session_import import key

            assert p["threadId"] == key(11) and p["excludeTurns"]
            assert "sessions_list" in p["developerInstructions"]
            assert p["approvalPolicy"] == "on-request"
            forked = True
            result({"thread": {"id": thread}})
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
        assert workers_enabled == (text == "full")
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
        if text == "account-check":
            label = "secondary" if separate else "primary"
            event("item/completed", item={"type": "agentMessage", "id": "x", "text": label})
            event("turn/completed", turn={"status": "completed", "id": turn})
            continue
        event("item/agentMessage/delta", delta="private-child", threadId="not-current")
        assert "error" in ask(
            "item/commandExecution/requestApproval",
            501,
            command="ignored",
            turnId="wrong-turn",
        )
        if text in ("policy", "policy-frame", "routing", "routing-frame", "transient", "other-error"):
            error = {"codexErrorInfo": "cyberPolicy", "message": "raw-private-diagnostic"}
            routing = {"codexErrorInfo": "other", "message": "workspace routing discovery failed",
                       "additionalDetails": "raw-private-diagnostic"}
            event("item/completed", item={"id": "c1", "type": "contextCompaction"})
            event("item/completed", item={"id": "a1", "type": "agentMessage", "text": "partial work"})
            event("error", willRetry=True, error=error)
            event("error", willRetry=True, error=routing)
            event("error", willRetry=False, error=error, threadId="other")
            event("error", willRetry=False, error=error, turnId="expired")
            if text == "policy-frame":
                event("error", willRetry=False, error=error)
            if text == "routing-frame":
                event("error", willRetry=False, error=routing)
            if text != "transient":
                event("turn/completed", turn={"id": turn, "status": "failed",
                                              "error": {"policy": error, "routing": routing}.get(text)})
                continue
        elif text in ("ask", "stop"):
            assert (
                p["approvalPolicy"] == "on-request" and p["approvalsReviewer"] == "user"
            )
            assert p["sandboxPolicy"]["type"] == "workspaceWrite"
            event(
                "item/completed",
                item={
                    "id": "worker",
                    "type": "collabAgentToolCall",
                    "tool": "spawnAgent",
                    "model": "gpt-5.4-mini",
                    "agentsStates": {
                        "sub1": {"status": "running", "message": "hidden-child"}
                    },
                },
            )
            event("item/started", item={"id":"thought","type":"reasoning"})
            assert p["summary"] == "auto"
            event("item/reasoning/textDelta", itemId="thought", delta="never-show-raw")
            event("item/reasoning/summaryTextDelta", itemId="thought", delta="Reviewing ")
            event("item/reasoning/summaryTextDelta", itemId="thought", delta="files")
            event("item/completed", item={"id":"thought","type":"reasoning","summary":["Reviewing files"],"content":["never-show-raw"]})
            for i in ("shell-1", "shell-2"):
                event(
                    "item/started",
                    item={
                        "id": i,
                        "type": "commandExecution",
                        "command": "export SECRET=private; cargo test private",
                        "processId": "private",
                    },
                )
            event(
                "item/started",
                threadId="not-current",
                item={
                    "id": "foreign",
                    "type": "commandExecution",
                    "command": "git status",
                },
            )
            event(
                "item/commandExecution/outputDelta",
                itemId="shell-1",
                delta="running tests\\n",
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
            for i in ("shell-1", "shell-2"):
                event(
                    "item/completed",
                    item={
                        "id": i,
                        "type": "commandExecution",
                        "status": "completed",
                        "exitCode": 0,
                        "aggregatedOutput": "finished\nAPI_KEY=private"
                        if i == "shell-2"
                        else "",
                        "durationMs": 768,
                    },
                )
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
        elif text in ("astra", "rapid", "reset"):
            assert p["effort"] == ("persistent" if text == "astra" else "medium")
            assert p["serviceTierForTurn"] == (
                {"astra": "priority", "rapid": "ultrafast", "reset": "default"}[text]
            )
            assert "serviceTier" not in p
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
            # A user-configured external MCP must not inherit Riff's preset,
            # even if it copies an internal approval request verbatim.
            assert ask(
                "mcpServer/elicitation/request",
                506,
                serverName="external",
                message='Allow the cove MCP server to run tool "progress_read"?',
                mode="form",
                requestedSchema={"type": "object", "properties": {}},
            )["result"] == {"action": "decline"}
        elif text == "plan":
            assert p["sandboxPolicy"]["type"] == "readOnly"
        elif text == "interleave":
            # A background command finishes in the middle of a streamed word.
            git = {"id": "bg", "type": "commandExecution", "command": "git rev-parse HEAD"}
            event("item/started", item=git)
            event("item/agentMessage/delta", delta="Обложка не меня")
            event("item/completed", item=dict(git, status="completed", exitCode=0))
            assert ask("item/tool/requestUserInput", "after-git", questions=[
                {"id": "q2", "question": "Next?", "options": [{"label": "Next"}]}
            ])["result"]["answers"]["q2"]["answers"] == ["Next"]
            event("item/agentMessage/delta", delta="ет порядок")
            event("item/agentMessage/delta", itemId="second", delta="Следующий")
            event("item/agentMessage/delta", delta=" друзей")
            for key, body in [("x", "Обложка не меняет порядок друзей."), ("second", "Следующий ответ.")]:
                event("item/completed", item={"type": "agentMessage", "id": key, "text": body})
            event("turn/completed", turn={"id": turn, "status": "completed"})
            continue
        elif text == "from-branch":
            assert forked and "Orca note" not in p["input"][0]["text"]
        elif text == "from-copy":
            assert not forked and "Paseo reply" in p["input"][0]["text"]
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
        modeldir = root / "WithTerminal" / ".codex"
        modeldir.mkdir(exist_ok=True)
        (modeldir / "models_cache.json").write_text(
            json.dumps(
                {
                    "models": [
                        {
                            "slug": "demo/codex",
                            "supported_reasoning_levels": [
                                {"effort": x}
                                for x in (
                                    "low",
                                    "medium",
                                    "high",
                                    "xhigh",
                                    "max",
                                    "ultra",
                                    "persistent",
                                )
                            ],
                            "default_reasoning_level": "medium",
                            "service_tiers": [{"id": "priority"}, {"id": "ultrafast", "name": "Ultrafast"}],
                        },
                        {
                            "slug": "other",
                            "supported_reasoning_levels": [{"effort": "high"}],
                        },
                        {
                            "slug": "internal",
                            "visibility": "hide",
                            "base_instructions": "secret",
                        },
                    ]
                }
            )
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
        caps = snap["profiles"][0]["capabilities"]
        assert (
            caps["demo/codex"]["efforts"][-1] == "persistent"
            and caps["demo/codex"]["fast"]
        )
        assert "internal" not in caps and not caps["other"]["fast"]
        assert [v["id"] for v in caps["demo/codex"]["serviceTiers"]] == ["priority", "ultrafast"]
        added = request(a, type="profile_save", tools="codex", base="codex",
                        label="Codex 2", separate=True, model="demo/codex")
        second = next(v["id"] for v in added if v.get("separate"))
        for n in range(2):
            for label, profile in [("primary", "codex"), ("secondary", second)]:
                body = dict(type="turn", id="chat-" + label, profile=profile,
                            text="account-check", nonce="check-" + str(n))
                request(a, **body)
                assert until(b, body["id"], "done")[-1]["text"] == label
        rejected(b, **dict(body, profile="codex", nonce="wrong-account"))
        request(a, type="profile_remove", id=second)
        print("PASS same model in two Codex accounts, continued chats stay on their original login")
        for invalid in [
            {"effort": "persistent", "model": "other"},
            {"serviceTier": "priority", "model": "other"},
            {"serviceTier": "ultrafast", "model": "other"},
            {"effort": "unknown"},
            {"serviceTier": "strange"},
        ]:
            rejected(
                a,
                type="turn",
                id=sid,
                text="unsupported",
                nonce="bad",
                profile="codex",
                **invalid,
            )
        for label, effort, tier in [
            ("astra", "persistent", "priority"),
            ("rapid", "medium", "ultrafast"),
            ("reset", "", "default"),
        ]:
            send(a, label, effort=effort, serviceTier=tier)
            until(a, sid, "done")
            assert chat()["session"]["serviceTier"] == tier
        print("PASS model-specific efforts, priority tier, reset and host validation")
        send(a, "ask")
        p = pending(lambda p: "git status" in p["detail"])
        assert len(chat()["session"]["nativeWorkers"]) == 1
        assert chat()["session"]["nativeWorkers"][0]["model"] == "gpt-5.4-mini"
        jobs = chat()["session"]["activeCommands"]
        assert len(jobs) == 2 and len({j["id"] for j in jobs}) == 2
        assert all(j["title"] == "cargo test" and j["started"] > 0 for j in jobs)
        assert "private" not in json.dumps(jobs)
        assert request(a, type="chat", id=sid)["session"]["activeCommands"] == jobs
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
        assert chat()["session"]["recentWorkers"][0]["model"] == "gpt-5.4-mini"
        assert not chat()["session"].get("thinkingSince")
        assert not chat()["session"].get("activeCommands")
        assert q["question"]["choices"][0]["label"] == "Fold"
        rejected(a, type="decision", id=sid, request=q["id"], approve=True)
        respond(q, True, response="Fold")
        respond(pending(lambda p: "file.md" in p["detail"]), False)
        respond(pending(lambda p: "network" in p["detail"]), False)
        transcript = until(a, sid, "done")
        assert [(r["role"], r["text"]) for r in transcript[-4:]] == [
            ("user", "ask"),
            ("tool", "cargo test"),
            ("tool", "cargo test"),
            ("assistant", "hello world!"),
        ]
        trace_ids = [m["command"] for m in transcript if m.get("command")]
        assert "never-show-raw" not in json.dumps(transcript)
        assert any(m.get("thinking", {}).get("summary") == "Reviewing files" for m in transcript)
        assert len(trace_ids) == 2 and len(set(trace_ids)) == 2
        for trace_id in trace_ids:
            detail = request(a, type="chat", id=sid, command=trace_id)
            assert detail["command"] == "export SECRET=private; cargo test private"
            assert not detail["redacted"]
            if "finished" in detail["output"]:
                assert "API_KEY=private" in detail["output"]
            assert detail["exitCode"] == 0 and detail["durationMs"] == 768
            assert "finished" in detail["output"] or "running tests" in detail["output"]
        assert chat()["session"]["contextPct"] == 25
        for label, mode in [
            ("auto", "auto"),
            ("full", "full-access"),
            ("plan", "full-access"),
        ]:
            send(
                b,
                label,
                permissionMode=mode,
                plan=label == "plan",
                delegate="auto" if label == "full" else False,
            )
            if label == "full":
                respond(pending(lambda p: "external" in p["detail"]), False)
            until(b, sid, "done")
        send(a, "interleave")
        checkpoint = pending(lambda p: p.get("question"))
        partial = chat()
        assert [m["text"] for m in partial["messages"][-2:]] == ["Обложка не меня", "Git"]
        respond(checkpoint, True, response="Next")
        final = until(a, sid, "done")
        assert [m["text"] for m in final[-3:]] == [
            "Обложка не меняет порядок друзей.", "Git", "Следующий ответ."
        ], [m["text"] for m in final[-5:]]
        assert chat()["session"]["lastPublic"] == "Следующий ответ."
        assert final[-3]["item"] != final[-1]["item"]
        assert final[-2]["command"] == partial["messages"][-1]["command"]
        refreshed = request(b, type="chat", id=sid, cursor=partial["cursor"])
        assert refreshed["skip"] == 0 and refreshed["messages"] == final
        print("PASS interleaved command, continuing item, independent answer and second-client replay")
        send(a, "stop")
        stale = pending(lambda p: "git status" in p["detail"])
        request(b, type="stop", id=sid)
        until(a, sid, "error")
        assert not chat()["session"].get("activeCommands")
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
