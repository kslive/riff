"""Exercise local release delivery over two paired, encrypted hosts.

Usage: python3 test/ota.py <older cove binary> <newer signed release folder>.
This never installs an application and does not require the publisher secret.
"""

import base64
from contextlib import ExitStack
from pathlib import Path
import hashlib
import sys
import time
from tempfile import TemporaryDirectory
from network import line, link, machine, request, rejected


def main():
    source = Path(sys.argv[2]).resolve()
    apk = source / "Cove-arm64.apk"
    app = source / "Riff-macOS.zip"
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp)
        updates = root / "releases"
        updates.mkdir()
        main, env, codes = machine(stack, root / "main", True, ["--releases", source])
        second, secondary, other = machine(
            stack, root / "other", False, ["--releases", updates]
        )
        client, _ = link(stack, env, codes[0])
        mac, _ = link(stack, secondary, other[0])
        key = line(main, "link " + other[1])["host"]
        # Pass --mac-only for a desktop release without a phone package.
        if "--mac-only" not in sys.argv[3:]:
            x = request(client, type="release_info", target="android-arm64")
            assert x["info"]["size"] == apk.stat().st_size
            assert x["info"]["sha256"] == hashlib.sha256(apk.read_bytes()).hexdigest()
            rejected(client, type="release_info", target="../secrets")
            rejected(client, type="route", host=key, request={"type": "release_chunk"})
            rejected(
                client,
                type="release_chunk",
                target="android-arm64",
                offset=3,
                sha256=x["info"]["sha256"],
            )
            rejected(
                client,
                type="release_chunk",
                target="android-arm64",
                offset=0,
                sha256="0" * 64,
            )
            digest = hashlib.sha256()
            n = 0
            while n < x["info"]["size"]:
                part = request(
                    client,
                    type="release_chunk",
                    target="android-arm64",
                    offset=n,
                    sha256=x["info"]["sha256"],
                )
                data = base64.urlsafe_b64decode(part["data"] + "===")
                assert part["offset"] == n and 0 < len(data) <= 384 * 1024
                digest.update(data)
                n += len(data)
            assert digest.hexdigest() == x["info"]["sha256"]
            print(
                "PASS signed APK delivery in bounded chunks and rejection of wrong paths, offsets and identities"
            )
        bad = request(client, type="release_info", target="macos-arm64")
        bad["info"]["build"] += 1
        rejected(mac, type="release_offer", manifest=bad)
        rejected(mac, type="release_push", data="wrong", receipt="wrong", offset=0)
        until = time.monotonic() + 10
        while time.monotonic() < until:
            if request(mac, type="release_info", target="macos-arm64"):
                break
            time.sleep(0.2)
        assert app.read_bytes() == (updates / app.name).read_bytes()
        manifest = request(client, type="release_info", target="macos-arm64")
        assert request(mac, type="release_offer", manifest=manifest) == {
            "current": True
        }
        print(
            "PASS primary delivered signed update automatically to paired Mac, no remote installation"
        )
        term = {"type": "terminal", "chat": "chat-check", "profile": "shell"}
        request(mac, **term, open=True)
        assert not line(second, "prepare_update")["ready"]
        request(mac, **term, close=True)
        assert line(second, "prepare_update")["ready"]
        rejected(mac, type="snapshot")
        second.stdin.write("cancel_update\n")
        second.stdin.flush()
        assert line(second, "invite")["code"]
        assert "chats" in request(mac, type="snapshot")
        print(
            "PASS active terminal blocks restart, host pauses new work and resumes on cancel"
        )


if __name__ == "__main__":
    main()
