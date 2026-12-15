"""Package the stand-alone, pinned TinyASR helper and its offline weights on Mac."""

import gzip
import hashlib
import os
from pathlib import Path
import shutil
import sys
import urllib.request

REVISION = "5ee3fa3c24119d34ef9789da3b27111e1c1d40c8"
UPSTREAM = f"https://raw.githubusercontent.com/dkaraush/tinyasr/{REVISION}/models"
HELPER = "ember-tinyasr-macos-arm64"
FILES = {
    HELPER: ("0f5513a9956ffb990626f98aec442d690c1a0f965a8a6fa8c874ca831bf5ca4b", None),
    "en-ru-uk.tzf": (
        "78ab8bfdf294829dcc804ec9403283bb9ce4e69483ea59812c49ea5934b7ee69",
        "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53",
    ),
    "silero_vad.onnx": (
        "f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31",
        "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13",
    ),
}


def asset(name):
    cache = Path("out/tinyasr")
    expected, compressed = FILES[name]
    sources = [cache]
    if os.getenv("COVE_TINYASR_DIR"):
        sources.insert(0, Path(os.environ["COVE_TINYASR_DIR"]))
    for root in sources:
        file = root / name
        if file.is_file() and hashlib.sha256(file.read_bytes()).hexdigest() == expected:
            return file
    url = (
        f"{UPSTREAM}/{name}.gz"
        if compressed
        else f"https://github.com/kslive/ember/releases/download/v1.7.1/{HELPER}"
    )
    with urllib.request.urlopen(url, timeout=90) as response:
        data = response.read(45 * 1024 * 1024)
    if compressed:
        if hashlib.sha256(data).hexdigest() != compressed:
            raise SystemExit(f"TinyASR compressed checksum mismatch: {name}")
        data = gzip.decompress(data)
    if hashlib.sha256(data).hexdigest() != expected:
        raise SystemExit(f"TinyASR checksum mismatch: {name}")
    cache.mkdir(parents=True, exist_ok=True)
    (cache / name).write_bytes(data)
    return cache / name


def package(contents):
    models = contents / "Resources/TinyASR"
    helpers = contents / "Helpers"
    models.mkdir(parents=True, exist_ok=True)
    helpers.mkdir(parents=True, exist_ok=True)
    for name in FILES:
        to = helpers / "cove-tinyasr" if name == HELPER else models / name
        shutil.copyfile(asset(name), to)
        to.chmod(0o755 if name == HELPER else 0o644)
    for file in ("Silero.txt", "TinyASR.txt"):
        shutil.copyfile(Path("LICENSES") / file, models / file)
    (models / "Sources.txt").write_text(
        "TinyASR (GPL-3.0-or-later) and en-ru-uk model\n"
        f"https://github.com/dkaraush/tinyasr/tree/{REVISION}\n"
        "Ember stand-alone TinyASR helper https://github.com/kslive/ember/releases/tag/v1.7.1\n"
        "Silero VAD (MIT) https://github.com/snakers4/silero-vad\n"
        "YODAS v3 (ESPnet, CC BY 3.0) https://huggingface.co/datasets/espnet/yodas3\n"
    )


if __name__ == "__main__":
    package(Path(sys.argv[1]) / "Contents")
