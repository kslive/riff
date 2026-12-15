"""Opt-in Mac probe. Uses fresh Riff state, an encrypted loopback connection and
the real local CLI catalog. No chat prompts, tool calls or saved pairings.
--tools also starts the configured servers and requests initialize + tools/list.
No user content, request bodies, tokens, command lines or model responses are printed.
"""

import json, os, signal, subprocess, sys, time, tempfile, concurrent.futures, select
from pathlib import Path


def paths():
    # Simulate the restricted PATH in a LaunchAgent. Riff must find home installations.
    return "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"


def send(proc, data):
    proc.stdin.write((data if isinstance(data, str) else json.dumps(data)) + "\n")
    proc.stdin.flush()


def response(proc, timeout=12):
    if not select.select([proc.stdout], [], [], timeout)[0]:
        raise TimeoutError
    v = proc.stdout.readline()
    if not v:
        raise EOFError
    return json.loads(v)


def inventory(exe, env, cwd):
    host = subprocess.Popen(
        [
            exe,
            "host",
            "--agents",
            "--terminal",
            "--project",
            Path.home(),
            "--state",
            cwd,
            "--bind",
            "127.0.0.1:0",
            "--json",
            "--control",
        ],
        cwd=cwd,
        env=env,
        stdout=subprocess.PIPE,
        stdin=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
    )
    try:
        code = response(host)["code"]
        c = subprocess.Popen(
            [exe, "client"],
            cwd=cwd,
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
        )
        try:
            send(c, code)
            assert "host" in response(c)
            end = time.monotonic() + 26
            while True:
                send(c, {"type": "snapshot"})
                data = response(c)
                if (
                    data.get("usage", {}).get("at") and not data["usage"].get("busy")
                ) or time.monotonic() > end:
                    break
                time.sleep(0.2)
            assert not data["runs"] and not data["chats"]
            assert all("argv" not in f for f in data["profiles"])
            return {
                "agents": {
                    v["id"]: len(v.get("models") or []) for v in data["profiles"]
                },
                "servers": data["mcp"],
                "scoped": data.get("mcpProjects", []),
                "restricted": data.get("mcpRestricted", []),
                "limits": [
                    q["provider"] for q in data.get("usage", {}).get("reports", [])
                ],
            }
        finally:
            c.stdin.close()
            c.wait(timeout=6)
    finally:
        host.stdin.close()
        host.wait(timeout=10)


def tools(exe, env, folder, key, scope=None):
    args = [exe, "attach", key]
    if scope:
        args.extend(["--project", scope])
    p = subprocess.Popen(
        args,
        cwd=scope or folder,
        env=env,
        stdout=subprocess.PIPE,
        stdin=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
        start_new_session=True,
    )
    try:

        def call(n, method, **params):
            v = {"jsonrpc": "2.0", "method": method, "params": params}
            if n:
                v["id"] = n
            send(p, v)
            if not n:
                return
            end = time.monotonic() + 21
            while time.monotonic() < end:
                ans = response(p, timeout=max(0.01, end - time.monotonic()))
                if ans.get("id") != n:
                    continue
                if "error" in ans:
                    msg = str(ans["error"]).lower()
                    return (
                        "auth"
                        if any(
                            k in msg
                            for k in [
                                "oauth",
                                "authorization",
                                "unauthorized",
                                "expired",
                                "401",
                                "403",
                                "login",
                            ]
                        )
                        else "rpc error"
                    )
                return ans["result"]
            raise TimeoutError

        init = call(
            1,
            "initialize",
            protocolVersion="2025-06-18",
            capabilities={},
            clientInfo={"name": "riff-inventory", "version": "1"},
        )
        if not isinstance(init, dict):
            return init
        call(None, "notifications/initialized")
        result = call(2, "tools/list")
        if not isinstance(result, dict):
            return result
        return len(result.get("tools", []))
    except TimeoutError:
        return "timeout"
    except (BrokenPipeError, EOFError):
        return "closed"
    except Exception as e:
        return type(e).__name__
    finally:
        try:
            p.stdin.close()
        except OSError:
            pass
        try:
            p.wait(timeout=1)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(p.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
            try:
                p.wait(timeout=2)
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(p.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                p.wait()


if __name__ == "__main__":
    exe = Path(sys.argv[1]).resolve()
    env = {**os.environ, "PATH": paths()}
    with tempfile.TemporaryDirectory() as work:
        result = inventory(exe, env, work)
        if "--tools" in sys.argv:
            with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
                keys = [s for s in result["servers"] if s != "Riff"]
                result["tools"] = dict(
                    zip(keys, pool.map(lambda k: tools(exe, env, work, k), keys))
                )
                if "--projects" in sys.argv:
                    for project in result["scoped"]:
                        scope = Path.home() / project["folder"]
                        assert scope.resolve().is_relative_to(Path.home().resolve())
                        keys = project["names"]
                        result["tools"].update(
                            zip(
                                keys,
                                pool.map(
                                    lambda k: tools(exe, env, work, k, scope), keys
                                ),
                            )
                        )
        for project in result["scoped"]:
            project.pop("folder")
        print(json.dumps(result, ensure_ascii=False))
