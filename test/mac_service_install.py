"""Test the macOS launchd lifecycle in a private, loopback-only temp directory."""

import json, shutil, subprocess, sys, os, secrets
from pathlib import Path
from tempfile import TemporaryDirectory
import hashlib

package = Path(sys.argv[1]).resolve()
domain = "gui/" + str(os.getuid())
probe = "app.riff.test." + secrets.token_hex(5)
with TemporaryDirectory(dir="/tmp", prefix="riff-test-") as base:
    home = Path(base)
    target = home / "package"
    shutil.copytree(package, target)
    env = dict(os.environ, HOME=str(home))
    installer = target / "install-server.sh"
    # Isolate the job label, real HOME, network and actual provider discovery.
    script = (
        installer.read_text()
        .replace("app.riff.server", probe)
        .replace("lan:48376", "127.0.0.1:0")
        .replace(
            " --agents --terminal --usage --updates --devices --desktop)",
            " --terminal)",
        )
    )
    assert probe in script and " --agents" not in script and "127.0.0.1:0" in script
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
        assert run("--invite").startswith("cove1/127.0.0.1:")
        assert json.loads(run("--status"))["pending"]
        second = json.loads(run("--install"))
        assert (
            initial["build"] == second["build"]
            and not second["pending"]
            and key.read_bytes() == before
        )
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
