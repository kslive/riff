"""Deterministic, offline stdio fixtures for all supported chat protocols."""

import json
import os
import subprocess
import sys
import time

adapter = sys.argv[1]
args = sys.argv[2:]
sid = "local-1234567"


def emit(**event):
    print(json.dumps(event), flush=True)


def progress(text):
    env = os.environ
    current = env["COVE_CLI"]
    messages = [
        {"id": 0, "method": "initialize", "params": {}},
        {"id": 1, "method": "tools/list"},
        {
            "id": 2,
            "method": "tools/call",
            "params": {"name": "progress_read", "arguments": {}},
        },
    ]

    def send(items):
        data = "".join(json.dumps(item) + "\n" for item in items)
        return [
            json.loads(line)["result"]
            for line in subprocess.check_output(
                [current, "mcp"], input=data, text=True, timeout=5
            ).splitlines()
        ]

    result = send(messages)
    assert "macs_list" in {t["name"] for t in result[1]["tools"]}
    state = json.loads(result[2]["content"][0]["text"])
    if not state:
        send(
            [
                {
                    "id": 3,
                    "method": "tools/call",
                    "params": {
                        "name": "progress_start",
                        "arguments": {
                            "title": "Проверка сессии",
                            "total": 3,
                            "steps": [
                                "Проверить Fold",
                                "Открыть на планшете",
                                "Сверить результат",
                            ],
                            "minutes": [5, 5, 10],
                        },
                    },
                }
            ]
        )
    send(
        [
            {
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "progress_report",
                    "arguments": {
                        "step": 2 if state else 1,
                        "note": "Принял сообщение",
                    },
                },
            }
        ]
    )
    if text.lower() == "tablet" or text == "attach":
        name = "result.md"
        with open(name, "w", encoding="utf-8") as file:
            file.write("# Проверка синхронизации\n\nДва клиента видят один диалог.\n")
        send(
            [
                {
                    "id": 5,
                    "method": "tools/call",
                    "params": {
                        "name": "progress_attach",
                        "arguments": {"title": "Отчёт о синхронизации", "path": name},
                    },
                }
            ]
        )
    if text == "question":
        send(
            [
                {
                    "id": 6,
                    "method": "tools/call",
                    "params": {
                        "name": "progress_question",
                        "arguments": {
                            "question": "Где проверить следующий шаг?",
                            "options": ["Fold", "Планшет"],
                            "recommend": "B",
                        },
                    },
                }
            ]
        )
    if text == "slow":
        time.sleep(10)
    if text.lower() == "fold":
        return "Получил сообщение с Fold. Сессия на Маке доступна и на планшете."
    if text.lower() == "tablet":
        return "Сообщение с планшета пришло в тот же диалог."
    return "ok-" + text


if adapter in ("kimi", "omp"):
    assert "acp" in args
    selected = False
    for line in sys.stdin:
        item = json.loads(line)
        method = item["method"]
        if method == "initialize":
            emit(jsonrpc="2.0", id=item["id"], result={"protocolVersion": 1})
        elif method == "session/new":
            servers = item["params"]["mcpServers"]
            assert {s["name"] for s in servers} == {"cove", "fixture"}
            assert all("secret_marker" not in str(s) for s in servers)
            info = {"sessionId": sid}
            if adapter == "omp":
                info["configOptions"] = [
                    {"category": "model", "id": "model_select", "currentValue": "old"}
                ]
            else:
                info["models"] = {
                    "currentModelId": "old",
                    "availableModels": [{"modelId": "demo/kimi"}],
                }
            emit(jsonrpc="2.0", id=item["id"], result=info)
        elif method == "session/set_config_option":
            assert (
                item["params"]["value"] == "demo/omp"
                and item["params"]["configId"] == "model_select"
            )
            selected = True
            emit(
                jsonrpc="2.0",
                id=item["id"],
                result={
                    "configOptions": [
                        {"id": "model_select", "currentValue": "demo/omp"}
                    ]
                },
            )
        elif method == "session/set_model":
            assert item["params"]["modelId"] == "demo/kimi"
            selected = True
            emit(jsonrpc="2.0", id=item["id"], result={})
        elif method == "session/prompt":
            assert selected
            assert item["params"]["sessionId"] == sid
            text = item["params"]["prompt"][0]["text"].splitlines()[-1]
            answer = progress(text)
            for part in (answer[:2], answer[2:]):
                emit(
                    jsonrpc="2.0",
                    method="session/update",
                    params={
                        "sessionId": sid,
                        "update": {
                            "sessionUpdate": "agent_message_chunk",
                            "content": {"type": "text", "text": part},
                        },
                    },
                )
            emit(jsonrpc="2.0", id=item["id"], result={"stopReason": "end_turn"})
else:
    text = sys.stdin.read().strip()
    assert "secret_marker" not in str(args)
    if text.lower() in ("two", "tablet"):
        assert sid in args
    assert args[args.index("--model") + 1] == "demo/" + adapter
    if adapter == "codex":
        assert "exec" in args and any("mcp_servers.fixture." in a for a in args)
        emit(type="thread.started", thread_id=sid)
        emit(
            type="item.completed",
            item={"type": "agent_message", "text": progress(text)},
        )
        emit(type="turn.completed")
    elif adapter == "claude":
        assert "--mcp-config" in args
        assert set(json.loads(args[args.index("--mcp-config") + 1])["mcpServers"]) == {
            "cove",
            "fixture",
        }
        assert "--settings" in args
        emit(
            type="assistant",
            session_id=sid,
            message={
                "content": [
                    {"type": "thinking", "thinking": "private-fixture"},
                    {"type": "text", "text": progress(text)},
                ]
            },
        )
        emit(type="result", session_id=sid, is_error=False, result="duplicate")
