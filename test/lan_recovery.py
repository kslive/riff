"""Mac owner restart with a lost lease. The default test never exposes a LAN port.

python3 test/lan_recovery.py target/debug/cove
Optionally set RIFF_TEST_PREVIOUS_BINARY to test an older build, and
RIFF_TEST_LEASE=oldIP,newIP,en0 to test a real private listener on a free port.
Only a temporary workspace, generated keys and fixture providers are used.
"""
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import os
import subprocess
import time

from network import app, line, link
from roundtrip import config, exe, request, until


def test():
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp).resolve()
        config(root)
        state = root / "state"
        env = {
            "COVE_CONFIG_DIR": str(root),
            "HOME": str(root),
            "LANG": "en_US.UTF-8",
            "PATH": "/usr/bin:/bin",
        }
        key = os.urandom(32)
        common = [
            "host", "--state", state, "--project", root, "--name", "Riff lease test",
            "--profiles", root / "profiles.json", "--json", "--control", "--remember",
            "--primary",
        ]

        def start(address, interface=None):
            args = common + ["--bind", address, "--clients", "1" if interface else "2"]
            if interface:
                args += ["--follow-lan", interface]
            if not interface and "RIFF_TEST_PREVIOUS_BINARY" in os.environ:
                previous = Path(os.environ["RIFF_TEST_PREVIOUS_BINARY"]).resolve()
                process = subprocess.Popen(
                    [previous, *args], env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                    text=True,
                )
                stack.callback(process.stdout.close)
                stack.callback(process.wait, 3)
                stack.callback(process.stdin.close)
            else:
                process = app(stack, args, env)
            process.stdin.buffer.write(key)
            process.stdin.buffer.flush()
            code = json.loads(process.stdout.readline())["code"]
            if not interface:
                assert json.loads(process.stdout.readline())["code"]
            assert code.split("/")[1].startswith("127.0.0.1:")
            owner, meta = link(stack, env, code)
            return process, owner, meta["host"]

        def stop(process):
            process.stdin.close()
            assert process.wait(timeout=2) == 0

        server, desk, identity = start("127.0.0.1:0")
        sid = "chat-lease-test"
        request(desk, type="turn", id=sid, profile="codex", text="one", nonce="first")
        history = until(desk, sid, "done")
        stop(server)

        # The saved interface is absent. Local work must remain available.
        saved = "10.42.7.11:43210"
        absent = "en99999999"
        server, desk, restored = start(saved, absent)
        assert identity == restored
        assert line(server, "lan_status")["address"] is None
        assert line(server, "invite").get("error") == "lan_unavailable"
        assert until(desk, sid, "done") == history
        request(desk, type="turn", id=sid, profile="codex", text="slow", nonce="second")
        until(desk, sid, "working")
        assert not line(server, "prepare_update")["ready"]
        # Another owner cannot steal this vault or stop existing work.
        other = subprocess.run(
            [exe, *common, "--bind", saved, "--follow-lan", absent, "--clients", "1"],
            input=key, capture_output=True, timeout=4, env=env,
        )
        assert other.returncode and not other.stdout and b"workspace already active" in other.stderr
        deadline = time.monotonic() + 18
        while True:
            result = request(desk, type="chat", id=sid)
            if result["session"]["status"] == "done":
                break
            assert result["session"]["status"] == "working"
            assert time.monotonic() < deadline
            time.sleep(0.5)
        history = result["messages"]
        assert sum("ok-slow" in msg["text"] for msg in history) == 1
        stop(server)
        for _ in range(3):
            server, desk, restored = start(saved, absent)
            assert identity == restored and until(desk, sid, "done") == history
            stop(server)
        print("PASS offline owner, vault lock, live fixture turn, EOF and three restarts")

        if "RIFF_TEST_LEASE" in os.environ:
            old, current, name = os.environ["RIFF_TEST_LEASE"].split(",")
            assert current != old
            server, desk, restored = start(old + ":0", "auto")
            assert identity == restored
            info = line(server, "lan_status")
            assert info["interface"] == name and info["address"].startswith(current + ":")
            address = info["address"]
            assert address.split(":")[1] != "0"
            assert line(server, "invite")["code"].split("/")[1] == address
            assert until(desk, sid, "done") == history
            stop(server)
            server, desk, restored = start(address, name)
            assert identity == restored and line(server, "lan_status") == info
            assert until(desk, sid, "done") == history
            stop(server)
            print("PASS unambiguous DHCP migration, bound interface, LAN QR and same port restart")


if __name__ == "__main__":
    test()
