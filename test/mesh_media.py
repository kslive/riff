"""Generate tiny local media fixtures with ffmpeg. Never use personal files."""

import os, subprocess, tempfile, hashlib, base64
from pathlib import Path


def media(mark):
    binary = os.environ.get("RIFF_TEST_FFMPEG")
    if not binary:
        return {}
    results = {}
    code = hashlib.sha256(mark.encode()).hexdigest()
    with tempfile.TemporaryDirectory() as work:

        def make(ext, source, options):
            path = Path(work) / ("video." + ext)
            subprocess.run(
                [
                    binary,
                    "-loglevel",
                    "error",
                    "-nostdin",
                    "-f",
                    "lavfi",
                    "-i",
                    source,
                    "-threads",
                    "1",
                    *options,
                    str(path),
                ],
                check=True,
                timeout=10,
            )
            results[ext] = base64.b64encode(path.read_bytes()).decode()

        paint = "color=c=0x" + code[:6] + ":s=192x128:r=12:d=1"
        for ext in ["jpg", "gif", "webp"]:
            make(ext, paint, ["-frames:v", "1"])
        results["jpeg"] = results["jpg"]
        for ext in ["mp4", "mov", "m4v"]:
            make(ext, paint, ["-c:v", "libx264", "-pix_fmt", "yuv420p"])
        make("webm", paint, ["-c:v", "libvpx", "-deadline", "realtime"])
        for ext in ["mp3", "ogg", "m4a"]:
            make(
                ext,
                "sine=frequency=" + str(360 + int(code[:3], 16) % 300) + ":duration=1",
                [],
            )
    return results
