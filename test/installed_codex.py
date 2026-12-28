"""Opt-in compatibility probe. Starts the installed Codex app-server in
a temporary, empty home. It opens a thread but never sends a model turn.
No user authentication, project files or account metadata are needed.
"""

import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
from pathlib import Path


def main():
    binary = Path(sys.argv[1] if len(sys.argv) > 1 else "target/debug/cove").resolve(
        strict=True
    )
    provider = shutil.which("codex")
    if not provider:
        raise RuntimeError("Install Codex to run this optional probe")
    with tempfile.TemporaryDirectory() as name:
        base = Path(name).resolve()
        home = base / "codex"
        home.mkdir()
        state = base / "state"
        state.mkdir(mode=0o700)
        isolated = base / "isolated"
        isolated.touch()
        env = {
            "PATH": os.environ["PATH"],
            "HOME": str(base),
            "CODEX_HOME": str(home),
            "COVE_CONFIG_DIR": str(base),
            "LANG": "en_US.UTF-8",
        }
        args = [
            provider,
            "-c",
            "mcp_servers.cove.command=" + json.dumps(str(binary)),
            "-c",
            "mcp_servers.cove.args="
            + json.dumps(["mcp", "--state", str(state), "--run", "chat-probe",
                          "--control", str(base / "unused-control.sock")]),
            "-c",
            'skills.config=[{name="orca-progress",enabled=false},{name="myness",enabled=false}]',
            "-c",
            'mcp_servers.cove.tools.myness_status.approval_mode="approve"',
            "-c",
            'mcp_servers.cove.tools.progress_read.approval_mode="approve"',
            "-c",
            'mcp_servers.cove.tools.progress_report.approval_mode="approve"',
            "-c",
            "developer_instructions="
            + json.dumps("Only work in the active conversation."),
            "app-server",
        ]

        def timeout(*_):
            raise TimeoutError("app-server probe timed out")

        signal.signal(signal.SIGALRM, timeout)
        signal.alarm(40)
        child = subprocess.Popen(
            args,
            cwd=base,
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
        )
        try:

            def call(seq, name, params={}):
                frame = {"jsonrpc": "2.0", "method": name, "params": params}
                if seq:
                    frame["id"] = seq
                child.stdin.write(json.dumps(frame) + "\n")
                child.stdin.flush()
                if not seq:
                    return
                while True:
                    message = child.stdout.readline()
                    if not message:
                        raise RuntimeError("local app-server exited")
                    reply = json.loads(message)
                    if reply.get("id") != seq:
                        continue
                    if "error" in reply:
                        raise RuntimeError(
                            "Installed CLI rejected "
                            + name
                            + " "
                            + str(reply["error"].get("code"))
                        )
                    return reply["result"]

            call(
                1,
                "initialize",
                {"clientInfo": {"name": "cove", "title": "Riff", "version": "0.1.0"}},
            )
            call(0, "initialized")
            result = call(
                2,
                "thread/start",
                {
                    "approvalsReviewer": "user",
                    "approvalPolicy": "on-request",
                    "sandbox": "workspace-write",
                    "cwd": str(base),
                },
            )
            assert result["thread"]["id"] and result["approvalPolicy"] == "on-request"
            print(
                "PASS installed Codex app-server initialized and created a temporary thread with manual review"
            )
            config = call(4, "config/read", {"includeLayers": False})["config"]
            preset = config["mcp_servers"]["cove"]["tools"]
            assert all(
                preset[name]["approval_mode"] == "approve"
                for name in ("progress_read", "progress_report", "myness_status")
            )
            assert "plugin_publish" not in preset and "myness_request_access" not in preset
            print(
                "PASS per-tool approval preset accepted for progress_read and progress_report"
            )
            tools = call(3, "mcpServerStatus/list", {})
            panel = next(
                (v for v in tools.get("data", []) if v.get("name") == "cove"), None
            )
            assert panel and "progress_read" in panel["tools"], (
                "Riff not available as an MCP server"
            )
            schema = panel["tools"]["skill_read"]["inputSchema"]["properties"]["name"]
            assert len(set(schema["examples"])) == 24 and "enum" not in schema
            assert "skill_propose" in panel["tools"] and "skill_propose" not in preset
            print("PASS executing host exposes all 24 skill names to installed Codex")
            assert {"myness_status", "myness_open", "myness_request_access"} <= set(panel["tools"])
            print("PASS installed Codex discovered all three Myness tools via stdio. "
                  "No model turn or system request sent.")
        finally:
            signal.alarm(0)
            child.stdin.close()
            try:
                child.wait(4)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
            child.stdout.close()


if __name__ == "__main__":
    main()
