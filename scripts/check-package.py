"""Verify distributable files contain no account paths, local keys or build inputs."""

import base64
import os
import re
import sys
import zipfile
from io import BytesIO
from pathlib import Path


def signing_markers():
    # Keep private material local to the publisher process. Diagnostics never
    # echo either the marker bytes or the source path.
    if root := os.environ.get("COVE_PUBLISHER"):
        channel = os.environ.get("COVE_CHANNEL", "preview")
        for fname in [f"{channel}.key", f"{channel}.jks", "apk.pass"]:
            file = Path(root) / fname
            if file.is_file():
                marker = file.read_bytes()
                if fname == "apk.pass":
                    marker = marker.strip()
                if len(marker) >= 20:
                    yield marker
                    yield base64.b64encode(marker).rstrip(b"=")
                    yield base64.urlsafe_b64encode(marker).rstrip(b"=")
                    yield marker.hex().encode()


markers = tuple(signing_markers())


def check(path: str, data: bytes):
    if any(v in data for v in markers):
        raise SystemExit("Publisher material found in output")
    if re.search(
        r"(^|/)(?:\.git|\._[^/]*|\.DS_Store|__pycache__|workspace\.sealed|\.cove-vault|"
        r"omp-imports\.json|profiles\.json|variants\.json|apk\.pass|\.env[^/]*)($|/)|"
        r"\.(?:jks|keystore|p12|pfx|pem|key|sqlite)$",
        path,
        re.I,
    ):
        raise SystemExit("Unexpected private file in package")
    for folder in (Path.home(), Path.cwd(), os.environ.get("COVE_PUBLISHER")):
        if not folder or len(str(folder)) < 5:
            continue
        for encoding in ("utf-8", "utf-16-le"):
            if str(folder).encode(encoding) in data:
                raise SystemExit("Local build path in " + Path(path).name)
    # native-tls embeds an isolated PKCS#8 prefix for identification.
    # Require evidence of an actual PEM body, including escaped JSON newlines.
    if re.search(
        rb"-----BEGIN (?:EC |OPENSSH |RSA |ENCRYPTED )?PRIVATE KEY-----(?:\s|\\[nr])*[A-Za-z0-9+/]{24}|Proc-Type: 4,ENCRYPTED|github_pat_[A-Za-z0-9_]{40,}|gh[pousr]_[A-Za-z0-9]{30,}|cove1/[a-fA-F0-9.:\[\]]+/[a-zA-Z0-9_-]{43}/[a-zA-Z0-9_-]{43}",
        data,
    ):
        raise SystemExit("Potential credential in " + Path(path).name)


def package(archive: zipfile.ZipFile):
    items = archive.infolist()
    if not items or len({i.filename for i in items}) != len(items):
        raise SystemExit("Empty package or duplicate entry")
    for info in items:
        if info.filename.startswith("/") or ".." in Path(info.filename).parts:
            raise SystemExit("Invalid path in package")
        data = archive.read(info)
        check(info.filename, data)
        if info.filename.endswith(".apk"):
            with zipfile.ZipFile(BytesIO(data)) as nested:
                package(nested)


if __name__ == "__main__":
    for argument in sys.argv[1:]:
        p = Path(argument)
        if p.suffix in (".apk", ".zip"):
            with zipfile.ZipFile(p) as archive:
                package(archive)
        else:
            check(p.name, p.read_bytes())
        print("Package privacy checks passed ·", p.name)
