"""Test the macOS launchd lifecycle in a private, loopback-only temp directory.

Pass an unpacked Riff-Server directory and optionally a previous one to test
an upgrade with an already paired client.
"""

import json, shutil, subprocess, sys, os, secrets
from pathlib import Path
from tempfile import TemporaryDirectory
import hashlib
import plistlib

package = Path(sys.argv[1]).resolve()
domain = "gui/" + str(os.getuid())
probe = "app.riff.test." + secrets.token_hex(5)
with TemporaryDirectory(dir="/tmp", prefix="riff-test-") as base:
    home = Path(base)
    env = dict(os.environ, HOME=str(home))

    def stage(source, directory, address):
        assert address.startswith("127.0.0.1:")
        target = home / directory
        shutil.copytree(source, target)
        installer = target / "install-server.sh"
        # Isolate the job label, real HOME, network and actual provider discovery.
        script = (
            installer.read_text()
            .replace("app.riff.server", probe)
            .replace("lan:48376", address)
            .replace(
                " --agents --terminal --usage --updates --devices --desktop)",
                " --terminal)",
            )
        )
        assert probe in script and " --agents" not in script and address in script
        installer.write_text(script)
        files = ["riff-host", "riff-surfaces", "install-server.sh", "NOTICE.txt"]
        (target / "SHA256SUMS").write_text(
            "".join(
                hashlib.sha256((target / name).read_bytes()).hexdigest()
                + "  "
                + name
                + "\n"
                for name in files
            )
        )
        return installer

    previous = Path(sys.argv[2]).resolve() if len(sys.argv) > 2 else package
    installer = stage(previous, "first", "127.0.0.1:0")

    def run(op):
        return subprocess.check_output([installer, op], env=env, timeout=40, text=True)

    spec = home / "Library/LaunchAgents" / (probe + ".plist")
    root = home / "Library/Application Support/Riff Server"
    try:
        run("--check")
        assert not spec.exists() and not root.exists()
        initial = json.loads(run("--install"))
        assert (
            initial["address"].startswith("127.0.0.1:")
            and not initial["paired"]
            and not initial["pending"]
        )
        assert spec.is_file()
        print(
            "PASS install standalone local service via launchd, no app window or implicit pairing"
        )
        key = root / "State/owner.key"
        before = key.read_bytes()
        assert len(before) == 32
        invite = run("--invite").strip()
        assert invite.startswith("cove1/127.0.0.1:")
        assert json.loads(run("--status"))["pending"]
        with subprocess.Popen(
            [installer.parent / "riff-host", "client"], env=env,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
        ) as client:
            def call(line):
                client.stdin.write(line + "\n")
                client.stdin.flush()
                result = json.loads(client.stdout.readline())
                assert "error" not in result
                return result

            assert call(invite)["host"]
            assert "revision" in call('{"type":"snapshot"}')
            assert json.loads(run("--status"))["paired"] == 1
            installer = stage(package, "next", initial["address"])
            second = json.loads(run("--install"))
            # Also check upgrades from an older, background-clamped service.
            with spec.open("rb") as source:
                assert plistlib.load(source)["ProcessType"] == "Standard"
            if previous != package:
                assert second["build"] > initial["build"]
            else:
                assert second["build"] == initial["build"]
            assert not second["pending"] and key.read_bytes() == before
            assert second["paired"] == 1
            for operation in ("myness-status", "myness-request-access"):
                result = json.loads(subprocess.check_output(
                    [root / "bin/riff-host", operation],
                    env=env, timeout=15, text=True,
                ))
                assert result["desktop"] == {"enabled": False, "screenRecording": "disabled"}
                if operation == "myness-status":
                    assert not result["devicesEnabled"] and result["simulators"] is None
            print("PASS Myness commands respect a server with device and desktop sharing off")
            assert "revision" in call('{"type":"snapshot"}')
            assert "folders" in call('{"type":"folders","base":""}')
            print("PASS existing client reconnects after replacement without a new invitation")
        run("--stop")
        assert not spec.exists() and key.read_bytes() == before
        print(
            "PASS restart and stop retain server identity, smoke install did not touch actual accounts"
        )
    finally:
        subprocess.run(
            ["launchctl", "bootout", domain + "/" + probe],
            capture_output=True,
            timeout=8,
        )
