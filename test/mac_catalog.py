"""MCP discovery and scope checks using an empty HOME. No external servers."""

import json, sys, subprocess
from contextlib import ExitStack
from tempfile import TemporaryDirectory
from pathlib import Path


def fixture():
    for line in sys.stdin:
        x = json.loads(line)
        if "id" not in x:
            continue
        if x["method"] == "initialize":
            res = {"protocolVersion": "2025-06-18"}
        elif x["method"] == "tools/list":
            res = {"tools": [{"name": name} for name in ["browse", "hidden", "drop"]]}
        else:
            res = {"called": x["params"]["name"]}
        print(json.dumps({"id": x["id"], "jsonrpc": "2.0", "result": res}), flush=True)


def main():
    from network import exe, app, link, request, line

    with TemporaryDirectory() as tmp, ExitStack() as stack:
        b = Path(tmp).resolve()
        env = {"HOME": str(b), "PATH": "/usr/bin:/bin", "LANG": "en_US.UTF-8"}

        def write(path, data):
            f = b / path
            f.parent.mkdir(exist_ok=True, parents=True)
            f.write_text(json.dumps(data))
            return f

        group = {
            "command": sys.executable,
            "args": [str(Path(__file__).resolve()), "--fixture"],
            "env": {"SECRET": "private-value"},
        }
        work = b / "Project"
        foreign = b / "Other"
        write(
            ".claude.json",
            {
                "projects": {
                    str(work): {"hasTrustDialogAccepted": True},
                    str(foreign): {"hasTrustDialogAccepted": False},
                }
            },
        )
        for d in [work, foreign]:
            write(
                d / ".mcp.json",
                {
                    "mcpServers": {
                        "project": group,
                        "also_here": group,
                        "blocked": group,
                    }
                },
            )
            write(
                d / ".claude/settings.local.json",
                {
                    "enabledMcpjsonServers": ["project", "blocked"],
                    "disabledMcpjsonServers": ["blocked"],
                },
            )
        plugin = b / ".claude/plugins/cache/vendor/tool/1"
        write(plugin / ".mcp.json", {"mcpServers": {"plugin": group}})
        write(
            ".claude/plugins/installed_plugins.json",
            {
                "plugins": {
                    "tool@vendor": [{"scope": "user", "installPath": str(plugin)}]
                }
            },
        )
        write(".claude/settings.json", {"enabledPlugins": {"tool@vendor": True}})
        write(
            ".openclaw/openclaw.json",
            {
                "mcp": {
                    "servers": {
                        "filtered": dict(
                            group,
                            toolFilter={
                                "include": ["browse", "hidden"],
                                "exclude": ["hidden"],
                            },
                        ),
                        "invalid": dict(group, toolFilter={"wrong": ["browse"]}),
                        "disabled": dict(group, enabled=False),
                        "scoped": dict(group, codex={"agents": ["main"]}),
                    }
                }
            },
        )
        write(".kimi-code/mcp.json", {"mcpServers": {"kimi_ok": group}})
        write(
            ".config/cove/profiles.json",
            [
                {
                    "id": "codex",
                    "label": "Test",
                    "argv": ["not-installed"],
                    "tools": "codex",
                }
            ],
        )
        state = b / "private"
        state.mkdir()
        h = app(
            stack,
            [
                "host",
                "--agents",
                "--terminal",
                "--project",
                b,
                "--state",
                state,
                "--bind",
                "127.0.0.1:0",
                "--json",
                "--control",
            ],
            env,
        )
        c = link(stack, env, json.loads(h.stdout.readline())["code"])[0]

        def snap():
            v = request(c, type="snapshot")
            assert "private-value" not in str(v) and str(b) not in str(v["mcpProjects"])
            return v

        v = snap()
        assert set(v["mcp"]) == {"Riff", "filtered", "scoped", "plugin", "kimi_ok"}, v[
            "mcp"
        ]
        assert v["mcpRestricted"] == ["scoped"]
        assert v["mcpProjects"] == [{"folder": "Project", "names": ["project"]}], v[
            "mcpProjects"
        ]

        def probe(name, scope=None):
            p = app(
                stack, ["attach", name] + (["--project", scope] if scope else []), env
            )

            def call(method, **kwargs):
                return line(
                    p,
                    json.dumps(
                        {
                            "method": method,
                            "jsonrpc": "2.0",
                            "id": "sample",
                            "params": kwargs,
                        }
                    ),
                )

            assert "result" in call("initialize")
            return call

        probe("project", work)
        for args in [[], ["--project", foreign], ["--project", b]]:
            result = subprocess.run(
                [exe, "attach", "project", *args],
                env=env,
                input=b"",
                capture_output=True,
                timeout=3,
            )
            assert result.returncode != 0
        filtered = probe("filtered")
        assert filtered("tools/list")["result"]["tools"] == [{"name": "browse"}]
        for name in ["hidden", "drop"]:
            assert "error" in filtered("tools/call", name=name)
        assert filtered("tools/call", name="browse")["result"]["called"] == "browse"
        assert "error" in probe("scoped")("tools/call", name="browse")
        write(work / ".claude/settings.local.json", {})
        assert not snap()["mcpProjects"]
        write(".claude/settings.json", {"enabledPlugins": {"tool@vendor": False}})
        assert "plugin" not in snap()["mcp"]
        (b / ".config/cove/isolated").touch()
        assert snap()["mcp"] == ["Riff"]
        print(
            "PASS project trust, per-server consent, isolation, enabled plugins, scoped ACLs, stdio tool filtering, config invalidation"
        )


if __name__ == "__main__":
    fixture() if "--fixture" in sys.argv else main()
