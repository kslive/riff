"""Myness through paired Rust hosts and MCP. No system prompts or real devices."""
from contextlib import ExitStack
import json
from pathlib import Path
import shutil
import tempfile

import network
from network import app, line, link, machine, route, wait
from roundtrip import config, rejected, request, until


def script(path, body):
    path.write_text("#!/bin/sh\nset -eu\n" + body)
    path.chmod(0o700)


with tempfile.TemporaryDirectory() as t, ExitStack() as stack:
    root = Path(t).resolve()
    primary, env, codes = machine(stack, root / "Home", True)
    phone, _ = link(stack, env, codes[0])
    request(phone, type="turn", id="chat-disabled", nonce="a", profile="codex", text="myness-disabled")
    assert until(phone, "chat-disabled", "done")[-1]["text"] == "disabled"

    leaf = root / "Build"
    config(leaf)
    bundle = leaf / "Riff.app/Contents/MacOS"
    bundle.mkdir(parents=True)
    network.exe = shutil.copy2(network.exe, bundle / "riff-host")
    # The helper and device tools are deterministic substitutes. A call to
    # scan, open or frame would be visible in the log and fail this test.
    script(bundle / "Riff", r"""
test "$1" = --surface-service
state=notGranted
while read -r line; do
  echo "$line" >> "$HOME/calls"
  case "$line" in
    *'"request":true'*) if test "$state" = notGranted; then
        echo '{"screenAccess":"requesting","apps":["private"]}'
        state=needsSettings
      else
        echo '{"screenAccess":"settingsOpened"}'
      fi ;;
    *'"request":false'*) printf '{"screenAccess":"%s","apps":["private"]}\n' "$state" ;;
    *) echo '{"error":"invalid"}' ;;
  esac
done
""")
    script(bundle / "adb", """
test "$*" = "devices -l"
echo "List of devices attached"
echo "private-usb device transport_id:5"
""")
    script(bundle / "xcrun", """
test "$*" = "simctl list devices booted --json"
echo '{"devices":{"example":[{"name":"private","state":"Booted","udid":"12345678-2222-3333-4444-123456789012"}]}}'
""")
    child_env = dict(env, HOME=str(leaf), COVE_CONFIG_DIR=str(leaf), PATH=str(bundle) + ":/usr/bin:/bin")
    server = app(stack, [
        "host", "--name", "Build", "--devices", "--desktop", "--state", leaf,
        "--profiles", leaf / "profiles.json", "--project", leaf, "--json", "--control"
    ], child_env)
    remote = line(primary, "link " + json.loads(server.stdout.readline())["code"])["host"]
    route(phone, remote, type="turn", id="chat-plan", nonce="p", profile="codex", text="myness-plan", plan=True)
    assert wait(phone, remote, "chat-plan")["messages"][-1]["text"] == "no prompt in plan mode"
    assert not (leaf / "calls").exists()
    route(phone, remote, type="turn", id="chat-myness", nonce="b", profile="codex", text="myness")
    response = wait(phone, remote, "chat-myness")
    assert response["messages"][-1]["text"] == "checked permissions"
    assert any(m.get("panel", {}).get("platform") == "ios" for m in response["messages"])
    rejected(phone, type="route", host=remote, request={"type":"myness_request_access","permission":"microphone"})
    result = route(phone, remote, type="myness_request_access", permission="screenRecording")
    assert result["mac"] == "Build"
    assert result["desktop"] == {"source":"Riff", "enabled":True, "screenRecording":"settingsOpened"}
    calls = [json.loads(row) for row in (leaf / "calls").read_text().splitlines()]
    assert calls == [{"type": "access", "request": ask} for ask in (False, True, False, True)]
    print("PASS host-scoped MCP and routed request, disabled host, no window scan, capture or USB")
