"""Package the stand-alone, pinned TinyASR helper and its offline weights for Mac and Android."""

import gzip
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

REVISION = "5ee3fa3c24119d34ef9789da3b27111e1c1d40c8"
UPSTREAM = f"https://raw.githubusercontent.com/dkaraush/tinyasr/{REVISION}/models"
HELPER = "ember-tinyasr-macos-arm64"
SOURCE = "tinyasr-cli-source.tar.gz"
SOURCE_URL = f"https://github.com/kslive/riff/releases/download/v0.1.11/{SOURCE}"
FILES = {
    SOURCE: ("2654d144e535ab20ac37a1bdd7f74f994732e067e99d2c4c184034eaf6c546f2", None),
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
    if name == SOURCE:
        url = SOURCE_URL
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


def weights(models, embedded=None):
    models.mkdir(parents=True, exist_ok=True)
    for name in ("en-ru-uk.tzf", "silero_vad.onnx"):
        to = models / name
        if embedded:
            # One identical copy can serve the Mac decoder and offline Android updates.
            with zipfile.ZipFile(embedded) as apk:
                if hashlib.sha256(apk.read("assets/TinyASR/" + name)).hexdigest() != FILES[name][0]:
                    raise SystemExit("Unexpected embedded Android speech model")
            to.unlink(missing_ok=True)
        else:
            shutil.copyfile(asset(name), to)
            to.chmod(0o644)
    for file in ("Silero.txt", "TinyASR.txt"):
        shutil.copyfile(Path("LICENSES") / file, models / file)
    (models / "Sources.txt").write_text(
        "TinyASR (GPL-3.0-or-later) and en-ru-uk model\n"
        f"https://github.com/dkaraush/tinyasr/tree/{REVISION}\n"
        "Ember stand-alone TinyASR helper https://github.com/kslive/ember/releases/tag/v1.7.1\n"
        "Silero VAD (MIT) https://github.com/snakers4/silero-vad\n"
        "YODAS v3 (ESPnet, CC BY 3.0) https://huggingface.co/datasets/espnet/yodas3\n"
    )


def package(contents):
    apk = contents / "Resources/Releases/Cove-arm64.apk"
    weights(contents / "Resources/TinyASR", apk if apk.is_file() else None)
    helpers = contents / "Helpers"
    helpers.mkdir(parents=True, exist_ok=True)
    to = helpers / "cove-tinyasr"
    shutil.copyfile(asset(HELPER), to)
    to.chmod(0o755)


def android(build):
    # The helper is an independent executable, not linked to Riff. Build from
    # the exact source archive supplied with the APK. No runtime downloader.
    models = build / "assets/TinyASR"
    weights(models)
    source = asset(SOURCE).resolve()
    shutil.copyfile(source, models / SOURCE)
    with (models / "Sources.txt").open("a") as notes:
        notes.write(f"Source: {SOURCE} (included)\nAndroid build: https://github.com/kslive/riff/blob/main/scripts/tinyasr.py\n")
    target = "aarch64-linux-android"
    compiler = os.environ["CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER"]
    output = build / "lib/arm64-v8a/libtinyasr.so"
    output.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=build) as temp:
        subprocess.run(["tar", "-xzf", str(source), "-C", temp], check=True)
        subprocess.run([
            "cargo", "build", "--locked", "--offline", "--release", "--features", "c-api",
            "--manifest-path", "tinyasr/Cargo.toml", "--target", target,
            "--target-dir", "target",
        ], cwd=temp, check=True)
        subprocess.run([
            compiler, "-std=c17", "-D_GNU_SOURCE", "-Itinyasr/include", "-Wall", "-Wextra",
            "-Werror", "-O3", "-Wl,-z,max-page-size=16384", "-Wl,-z,common-page-size=16384",
            "-Wl,--gc-sections", "-s", "-o", str(output.resolve()), "ember-tinyasr.c",
            f"target/{target}/release/libtinyasr.a", "-lm", "-ldl", "-llog",
        ], cwd=temp, check=True)


if __name__ == "__main__":
    if sys.argv[1] == "--android":
        android(Path(sys.argv[2]))
    else:
        package(Path(sys.argv[1]) / "Contents")
