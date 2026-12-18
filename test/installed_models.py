"""Mac only. No account data, no network, no prompts. Exercise actual ACP clients."""

import json
import os
import select
import shutil
import signal
import subprocess
import tempfile
import time
from pathlib import Path


def check(name):
    exe = shutil.which(name)
    if not exe:
        raise SystemExit("Not installed: " + name)
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)
        k = base / ".kimi-code"
        o = base / ".omp/agent"
        o.mkdir(parents=True)
        k.mkdir()
        (k / "config.toml").write_text("""default_model="study"
[providers.lab]
type="kimi"
base_url="http://127.0.0.1:1"
api_key="fixture"
[models.study]
provider="lab"
model="study"
display_name="Study"
capabilities=["always_thinking"]
support_efforts=["low","high","max"]
default_effort="high"
max_context_size=131072
[models.second]
provider="lab"
model="second"
display_name="Second"
capabilities=["always_thinking"]
support_efforts=["low","high","max"]
default_effort="high"
max_context_size=131072
""")
        (o / "models.yml").write_text("""providers:
  lab:
    baseUrl: http://127.0.0.1:1/v1
    api: openai-completions
    apiKey: fixture
    models:
      - id: study
        name: Study
        contextWindow: 131072
        maxTokens: 16384
        reasoning: true
      - id: second
        name: Second
        contextWindow: 131072
        maxTokens: 16384
        reasoning: true
""")
        env = {
            "HOME": tmp,
            "PATH": os.environ["PATH"],
            "KIMI_CODE_HOME": str(k),
            "PI_CODING_AGENT_DIR": str(o),
            "TMPDIR": tmp,
            "XDG_CONFIG_HOME": str(base / ".config"),
            "XDG_CACHE_HOME": str(base / ".cache"),
            "CI": "1",
            "LANG": "en_US.UTF-8",
            "TERM": "dumb",
            "NO_COLOR": "1",
        }
        start = [
            "/usr/bin/sandbox-exec",
            "-p",
            "(version 1)(allow default)(deny network-outbound)",
            exe,
        ]
        if name == "omp":
            listing = subprocess.run(
                start + ["models", "--json", "--no-extensions"],
                env=env,
                cwd=tmp,
                capture_output=True,
                timeout=22,
                check=True,
            )
            selected = [
                v
                for v in json.loads(listing.stdout)["models"]
                if v.get("provider") == "lab"
            ]
            assert len(selected) == 2
            print(
                "OMP model inventory",
                [(m["id"], m.get("thinking")) for m in selected],
                flush=True,
            )
        p = subprocess.Popen(
            start + ["acp"],
            env=env,
            cwd=tmp,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            start_new_session=True,
        )
        seq = 0
        data = b""

        def call(method, **params):
            nonlocal seq, data
            seq += 1
            q = {"jsonrpc": "2.0", "id": seq, "method": method, "params": params}
            p.stdin.write(json.dumps(q).encode() + b"\n")
            p.stdin.flush()
            end = time.monotonic() + 22
            while time.monotonic() < end:
                if b"\n" not in data:
                    if not select.select([p.stdout], [], [], 1)[0]:
                        continue
                    chunk = os.read(p.stdout.fileno(), 65536)
                    if not chunk:
                        raise ValueError(p.stderr.read(460).decode(errors="ignore"))
                    data += chunk
                if b"\n" not in data:
                    continue
                raw, data = data.split(b"\n", 1)
                if not raw.startswith(b"{"):
                    continue
                r = json.loads(raw)
                if r.get("id") != seq:
                    continue
                if "error" in r:
                    raise ValueError(r["error"].get("message", "ACP error")[:220])
                return r["result"]
            raise RuntimeError("No response from " + method)

        def option(v, category):
            return next(m for m in v["configOptions"] if m.get("category") == category)

        try:
            call(
                "initialize",
                protocolVersion=1,
                clientCapabilities={},
                clientInfo={"name": "Riff", "version": "0.0"},
            )
            v = call("session/new", cwd=tmp, mcpServers=[])
            sid = v["sessionId"]
            if name == "kimi":
                for mode in ("auto", "default", "yolo", "default"):
                    v = call(
                        "session/set_config_option",
                        sessionId=sid,
                        configId="mode",
                        value=mode,
                    )
                    assert option(v, "mode")["currentValue"] == mode
                print("Kimi · verified all permission modes and reset to Ask", flush=True)
            m = option(v, "model")
            ids = [opt["value"] for opt in m["options"]]
            expected = (
                ["second", "study"] if name == "kimi" else ["lab/second", "lab/study"]
            )
            target = next(item for item in expected if item != m["currentValue"])
            assert target in ids, ids[:4]
            v = call(
                "session/set_config_option",
                sessionId=sid,
                configId=m["id"],
                value=target,
            )
            assert option(v, "model")["currentValue"] == target
            setting = option(v, "thought_level")
            levels = [level["value"] for level in setting["options"]]
            print(name, "model", target, "effort", levels, flush=True)
            level = next(e for e in reversed(levels) if e != setting["currentValue"])
            confirmed = call(
                "session/set_config_option",
                sessionId=sid,
                configId=setting["id"],
                value=level,
            )
            assert option(confirmed, "thought_level")["currentValue"] == level
            print("PASS", name, "acknowledged", target, level, "without a prompt")
        finally:
            p.stdin.close()
            try:
                p.wait(2)
            except subprocess.TimeoutExpired:
                os.killpg(p.pid, signal.SIGKILL)
                p.wait(4)
            p.stdout.close()
            p.stderr.close()


if __name__ == "__main__":
    check("kimi")
    check("omp")
