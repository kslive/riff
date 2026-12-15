"""Build a hidden macOS app with the shipping bridge and a test-only smoke script."""

import os
import subprocess
from pathlib import Path


def build(root, core, smoke, timeout=30, verify_exports=False):
    src = Path("mac/main.swift").read_text()
    where = src.index("    view.callAsyncJavaScript(")
    src = (
        (
            src[:where]
            + smoke
            + src[src.index("\n  }\n  func userContentController", where) :]
        )
        .replace("WebKit smoke timeout", "Riff harness timeout")
        .replace("deadline: .now() + 20)", f"deadline: .now() + {timeout})")
    )
    test = root / "main.swift"
    test.write_text(
        src.replace(
            "if !smoke { handleSharing(message.body) }", "handleSharing(message.body)"
        )
    )
    app = root / "Harness.app"
    exe = app / "Contents/MacOS/Riff"
    exe.parent.mkdir(parents=True)
    (app / "Contents/Resources").mkdir(parents=True)
    resource = Path(os.environ.get("COVE_HTML", "out/native.html"))
    (app / "Contents/Resources/cove.html").write_bytes(resource.read_bytes())
    (app / "Contents/Info.plist").write_text(
        Path("mac/Info.plist")
        .read_text()
        .replace("app.cove.workspace", "app.cove.macqaprobe")
    )
    cmd = next(
        line
        for line in Path("scripts/mac.sh").read_text().splitlines()
        if line.startswith("swiftc -swift-version")
    )
    import shlex

    compile = shlex.split(cmd)
    compile[compile.index("mac/main.swift")] = str(test)
    compile[-1] = str(exe)
    compile[compile.index("-O")] = "-Onone"
    compile[compile.index("target/release/libcove_core.a")] = str(core.resolve())
    if verify_exports:
        # Keep the actual byte-transfer checks. Replace only the UI destination
        # with a private temporary file and return the final bytes' hash.
        source = Path("mac/WorkspaceFiles.swift")
        handler = source.read_text()
        marker = "      let file = try exports.receive(cmd)\n"
        assert handler.count(marker) == 1
        probe = r"""      if smoke, let file, cmd["op"] as? String == "file_save" {
        defer { file.remove() }
        let dest = file.url.deletingLastPathComponent().appendingPathComponent("copy")
        let bytes = try Data(contentsOf: file.url, options: .mappedIfSafe)
        try bytes.write(to: dest, options: .atomic)
        let saved = try Data(contentsOf: dest)
        let hash = SHA256.hash(data: saved).map { String(format: "%02x", $0) }.joined()
        let response = try JSONSerialization.data(withJSONObject: [
          "data": ["digest":hash,"name":file.url.lastPathComponent]
        ])
        reply(id,String(decoding:response,as:UTF8.self))
        return
      }
"""
        bridge = root / source.name
        bridge.write_text(
            "import CryptoKit\n" + handler.replace(marker, marker + probe)
        )
        compile[compile.index(str(source))] = str(bridge)
    subprocess.run(compile, check=True)
    return exe
