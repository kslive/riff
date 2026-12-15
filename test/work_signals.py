"""Two concurrent local jobs share one wake assertion, with no GUI polling."""

from pathlib import Path
from contextlib import ExitStack
from tempfile import TemporaryDirectory
import json
import select
import subprocess
from roundtrip import config, exe, request, until
from network import link

with TemporaryDirectory() as tmp, ExitStack() as stack:
    root = Path(tmp)
    config(root)
    env = {
        "COVE_CONFIG_DIR": tmp,
        "HOME": tmp,
        "RIFF_WORK_SIGNALS": "1",
        "LANG": "en_US.UTF-8",
        "PATH": "/usr/bin:/bin",
    }
    host = stack.enter_context(
        subprocess.Popen(
            [
                exe,
                "host",
                "--bind",
                "127.0.0.1:0",
                "--state",
                root,
                "--project",
                root,
                "--profiles",
                root / "profiles.json",
                "--clients",
                "2",
                "--json",
                "--control",
            ],
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            bufsize=0,
        )
    )

    def expect(word):
        assert select.select([host.stderr], [], [], 4)[0]
        assert host.stderr.readline().strip() == b"riff:work:" + word

    try:
        a, b = [
            link(stack, env, json.loads(host.stdout.readline())["code"])[0]
            for _ in range(2)
        ]
        request(a, type="turn", profile="kimi", id="chat-k", nonce="slow", text="slow")
        expect(b"on")
        request(
            b, type="turn", profile="omp", id="chat-o", nonce="normal", text="hello"
        )
        until(a, "chat-o", "done")
        assert not select.select([host.stderr], [], [], 0.1)[0]
        request(b, type="stop", id="chat-k")
        until(a, "chat-k", "error")
        expect(b"off")
        request(a, type="turn", profile="omp", id="chat-o", nonce="again", text="hi")
        until(b, "chat-o", "done")
        expect(b"on")
        expect(b"off")
    finally:
        host.stdin.close()
        host.wait(timeout=6)
    print("PASS native activity edges across two simultaneous jobs, stop and follow-up")
