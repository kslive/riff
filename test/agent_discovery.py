"""Disposable HOME, no Orca or Paseo. Two real Riff clients, local ACP stand-ins."""

import json
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from contextlib import ExitStack
from shlex import quote


def provider(driver, args):
    if driver == "codex" and args == ["app-server"]:
        for line in sys.stdin:
            req = json.loads(line)
            if req["method"] == "initialized":
                continue
            assert req["method"] in ("initialize", "model/list")
            levels = ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"]
            model = {
                "model": "test-reasoning",
                "supportedReasoningEfforts": [{"reasoningEffort": x} for x in levels],
                "defaultReasoningEffort": "medium",
                "serviceTiers": [{"id": "priority"}],
                "isDefault": True,
                "private": "do-not-serialize",
            }
            result = {} if req["method"] == "initialize" else {"data": [model]}
            print(json.dumps({"id": req["id"], "result": result}), flush=True)
        return
    if args == ["models", "--json", "--no-extensions"]:
        assert driver == "omp"
        models = [
            ("deepseek", "deepseek-v4-pro", "DeepSeek V4 Pro"),
            ("deepseek", "deepseek-flash", "DeepSeek Flash"),
            ("zai", "glm-5", "GLM 5"),
            ("zai", "glm-4.7", "GLM 4.7"),
            ("anthropic", "claude-opus-5-5", "Claude Opus 5.5"),
            ("anthropic", "claude-sonnet-5-5", "Claude Sonnet 5.5"),
            ("kimi-code", "k3", "K3"),
        ]
        print(
            json.dumps(
                {
                    "models": [
                        {
                            "id": i,
                            "provider": p,
                            "name": v,
                            "reasoning": True,
                            "thinking": {"efforts": ["low", "high", "max"]},
                            "private": "do-not-serialize",
                        }
                        for p, i, v in models
                    ]
                }
            )
        )
        return
    assert args == ["acp"]
    model, effort = "default", "low"

    def options():
        return [
            {"id": "model", "category": "model", "currentValue": model},
            {
                "id": "thinking",
                "category": "thought_level",
                "currentValue": effort,
                "options": [
                    {"value": e} for e in ["off", "auto", "low", "high", "max"]
                ],
            },
        ]

    for line in sys.stdin:
        item = json.loads(line)
        method = item["method"]
        p = item["params"]
        if method == "initialize":
            result = {"protocolVersion": 1, "agentCapabilities": {}}
        elif method == "session/new":
            result = {"sessionId": "sample", "configOptions": options()}
        elif method == "session/set_config_option":
            if p["configId"] == "model":
                model = p["value"]
                effort = "low"
            else:
                assert p["configId"] == "thinking" and model != "default"
                effort = p["value"]
            result = {"configOptions": options()}
        elif method == "session/prompt":
            answer = f"{driver} {model} {effort}"
            print(
                json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "method": "session/update",
                        "params": {
                            "sessionId": "sample",
                            "update": {
                                "sessionUpdate": "agent_message_chunk",
                                "content": {"type": "text", "text": answer},
                            },
                        },
                    }
                ),
                flush=True,
            )
            result = {"stopReason": "end_turn"}
        else:
            raise RuntimeError(method)
        print(
            json.dumps({"jsonrpc": "2.0", "id": item["id"], "result": result}),
            flush=True,
        )


def main():
    from network import app, link, request, rejected
    from roundtrip import until

    def rows(data):
        assert "do-not-serialize" not in str(data) and "argv" not in str(data)
        return {p["id"]: p for p in data}

    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp)
        local = root / ".bun" / "bin"
        local.mkdir(parents=True)
        (local / "codex").touch()
        (root / "claude").touch(mode=0o700)
        env = {"HOME": tmp, "PATH": ".:/usr/bin:/bin", "LANG": "en_US.UTF-8"}

        def install(name):
            p = local / name
            p.write_text(
                "#!/bin/sh\nexec "
                + quote(sys.executable)
                + " "
                + quote(str(Path(__file__).resolve()))
                + " --fixture "
                + name
                + ' "$@"\n'
            )
            p.chmod(0o700)

        def host():
            proc = app(
                stack,
                [
                    "host",
                    "--agents",
                    "--primary",
                    "--bind",
                    "127.0.0.1:0",
                    "--state",
                    root,
                    "--project",
                    root,
                    "--clients",
                    "2",
                    "--json",
                    "--control",
                ],
                env,
            )
            return [
                link(stack, env, json.loads(proc.stdout.readline())["code"])[0]
                for _ in range(2)
            ]

        a, b = host()
        s = request(a, type="snapshot")
        assert s["agentScan"] and not s["profiles"]
        install("omp")
        install("kimi")
        install("codex")
        install("claude")
        k = root / ".kimi-code"
        k.mkdir()
        (k / "config.toml").write_text("""default_model="pro"
[models.pro]
display_name="K3.1 Pro"
capabilities=["always_thinking"]
support_efforts=["low","high","max"]
default_effort="high"
[models.fast]
display_name="K3.1 Fast"
capabilities=["always_thinking"]
[providers.kimi]
api_key="do-not-serialize"
""")
        folder = root / ".codex"
        folder.mkdir()
        (folder / "config.toml").write_text(
            'model="test-reasoning"\nmodel_reasoning_effort="high"\n'
        )
        (folder / "models_cache.json").write_text(
            json.dumps(
                {
                    "models": [
                        {
                            "slug": "test-reasoning",
                            "service_tiers": ["priority"],
                            "supported_reasoning_levels": ["medium", "high", "max"],
                        }
                    ]
                }
            )
        )
        current = rows(request(a, type="profile_scan"))
        assert {"codex", "claude", "omp", "kimi"} <= set(current)
        end = time.monotonic() + 5
        while time.monotonic() < end:
            d = rows(request(b, type="snapshot")["profiles"])
            if "omp-deepseek" in d and "persistent" in d["codex"]["capabilities"]["test-reasoning"]["efforts"]:
                break
            time.sleep(0.02)
        assert set(d) == {
            "codex",
            "claude",
            "omp",
            "kimi",
            "omp-kimi",
            "omp-zai",
            "omp-anthropic",
            "omp-deepseek",
        }, d.keys()
        assert d["codex"]["model"] == "test-reasoning"
        assert d["codex"]["capabilities"]["test-reasoning"]["defaultEffort"] == "high"
        caps = d["codex"]["capabilities"]["test-reasoning"]
        assert caps["fast"] and caps["efforts"][-2:] == ["ultra", "persistent"]
        for raw in ["{", json.dumps({"models": [{"slug": "test-reasoning",
                    "supported_reasoning_levels": ["medium", "high"]}]})]:
            (folder / "models_cache.json").write_text(raw)
            for client in (a, b):
                current = rows(request(client, type="snapshot")["profiles"])
                assert current["codex"]["capabilities"]["test-reasoning"] == caps
        print("PASS live model list wins over partial or stale cache on both clients")
        assert d["kimi"]["capabilities"]["fast"]["efforts"] == []
        assert d["kimi"]["capabilities"]["pro"]["efforts"] == ["low", "high", "max"]
        assert len(d["omp-deepseek"]["models"]) == 2 and len(d["omp"]["models"]) == 7
        assert d["omp-zai"]["capabilities"]["zai/glm-4.7"]["title"] == "GLM 4.7"
        saved = {
            "type": "profile_save",
            "id": "omp-anthropic",
            "label": "Claude · OMP",
            "model": "anthropic/claude-opus-5-5",
            "tools": "omp",
            "effort": "high",
        }
        request(a, **saved)
        assert (
            rows(request(b, type="snapshot")["profiles"])["omp-anthropic"]["effort"]
            == "high"
        )
        rejected(a, **{**saved, "effort": "ultra"})
        rejected(a, **{**saved, "model": "zai/glm-4.7"})
        rejected(a, **{**saved, "serviceTier": "priority"})
        rejected(
            a,
            type="turn",
            profile="kimi",
            id="chat-k",
            nonce="invalid",
            text="x",
            model="fast",
            effort="max",
        )
        rejected(
            a,
            type="turn",
            profile="omp-zai",
            id="chat-k",
            nonce="wrong",
            text="x",
            model="anthropic/claude-sonnet-5-5",
        )
        for n, (f, m, level) in enumerate(
            [
                ("kimi", "pro", "max"),
                ("omp-zai", "zai/glm-4.7", "high"),
                ("omp-zai", "zai/glm-5", "max"),
                ("omp-zai", "zai/glm-5", "off"),
                ("omp-deepseek", "deepseek/deepseek-flash", "auto"),
                ("omp-anthropic", "anthropic/claude-sonnet-5-5", "high"),
            ]
        ):
            sid = "chat-" + f
            request(
                a,
                type="turn",
                profile=f,
                id=sid,
                nonce="turn-" + str(n),
                text="test",
                model=m,
                effort=level,
            )
            assert until(b, sid, "done")[-1]["text"] == f"{d[f]['tools']} {m} {level}"
        request(
            a,
            type="assistant_turn",
            profile="omp-anthropic",
            model="anthropic/claude-sonnet-5-5",
            nonce="test-hub",
            text="test",
            effort="max",
        )
        end = time.monotonic() + 6
        while time.monotonic() < end:
            rooms = request(b, type="snapshot", assistant=True)["assistant"]["rooms"]
            if rooms and rooms[0]["status"] == "done":
                break
            time.sleep(0.03)
        assert (
            rooms[0]["effort"] == "max"
            and rooms[0]["messages"][-1]["text"]
            == "omp anthropic/claude-sonnet-5-5 max"
        ), rooms
        print(
            "PASS empty HOME, executable checks, rescan, 4 CLIs, OMP provider routes, model-scoped effort, Assistant ACP, two encrypted clients"
        )


if __name__ == "__main__":
    if len(sys.argv) > 2 and sys.argv[1] == "--fixture":
        provider(sys.argv[2], sys.argv[3:])
    else:
        main()
