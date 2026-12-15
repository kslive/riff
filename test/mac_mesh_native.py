"""Exercise every synthetic Progress attachment in the actual shipped WKWebView.
The credential created by a disposable fixture is passed to the test over stdin only.
The signed-in user's workspace, app, and Keychain are never loaded.
"""

import argparse
import json
import os
import subprocess
import tempfile
from contextlib import ExitStack
from pathlib import Path
from mac_mesh import start
from mac_harness import build


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("core", type=Path)
    parser.add_argument("binary")
    parser.add_argument("aliases", nargs="*")
    parser.add_argument("--local", type=int)
    parser.add_argument(
        "--bounds",
        action="store_true",
        help="Exercise the 128 MiB limit on loopback only",
    )
    args = parser.parse_args()
    if args.bounds and not args.local:
        parser.error("--bounds requires --local")
    args.native = True
    assert bool(args.local) != bool(args.aliases)
    assert os.environ.get("RIFF_TEST_FFMPEG"), (
        "provide RIFF_TEST_FFMPEG to generate test media"
    )
    js = Path("test/mac_mesh_native.js").read_text() + "\nreturn await inspectFleet()"
    smoke = r'''
    guard let code = readLine(), code.hasPrefix("cove1/"), let expected = readLine() else { exit(8) }
    view.callAsyncJavaScript(
      #"""
SCRIPT
      """#, arguments:["invite":code,"inventory":expected], in:nil, in:.page
    ) { response in
      guard case .success(let value) = response, let result = value as? String else {
        print("WebKit rejected test")
        exit(6)
      }
      print(result.prefix(350))
      exit(result.hasPrefix("PASS") ? 0 : 7)
    }
'''.replace("SCRIPT", "\n".join("      " + line for line in js.splitlines()))
    with tempfile.TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp)
        exe = build(root, args.core, smoke, 230, verify_exports=True)
        _, info = start(stack, args)
        inventory = [
            {"mark": d["mark"], "key": d["meta"]["host"], "index": d["index"]}
            for d in info
        ]
        check = subprocess.run(
            [exe, "--self-test"],
            text=True,
            timeout=250,
            input=args.invite + "\n" + json.dumps(inventory) + "\n",
            capture_output=True,
            env={
                "PATH": "/usr/bin:/bin:/usr/sbin:/sbin",
                "HOME": tmp,
                "LANG": "en_US.UTF-8",
                "TMPDIR": tmp,
            },
        )
        print(check.stdout.replace(args.invite, "<temporary>")[:414], flush=True)
        if check.returncode:
            raise RuntimeError("WKWebView harness failed " + str(check.returncode))


if __name__ == "__main__":
    main()
