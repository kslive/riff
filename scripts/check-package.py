"""Verify distributable files contain no account paths, local keys or build inputs."""

import os
import re
import sys
import zipfile
from io import BytesIO
from pathlib import Path


def check(path: str, data: bytes):
    if re.search(
        r"(^|/)(?:\.git|\.DS_Store|__pycache__|workspace\.sealed|\.cove-vault|apk\.pass|\.env[^/]*)($|/)|\.(?:jks|keystore|p12|pfx|pem|key|sqlite)$",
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
    if re.search(
        rb"-----BEGIN (?:EC |OPENSSH |RSA |ENCRYPTED )?PRIVATE KEY-----|github_pat_[A-Za-z0-9_]{40,}|gh[pousr]_[A-Za-z0-9]{30,}|cove1/[a-fA-F0-9.:\[\]]+/[a-zA-Z0-9_-]{43}/[a-zA-Z0-9_-]{43}",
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
