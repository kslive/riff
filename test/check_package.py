"""Synthetic fixtures. No actual user files, invitations or signing keys."""

import os
import runpy
import tempfile
import zipfile
import base64
from pathlib import Path
from io import BytesIO


def rejected(fn, *args):
    try:
        fn(*args)
    except SystemExit as error:
        assert "fixture-" not in str(error)
        return
    raise AssertionError("unsafe package was accepted")


with tempfile.TemporaryDirectory() as temp:
    root = Path(temp)
    marker = b"fixture-" + os.urandom(24)
    (root / "local.key").write_bytes(marker)
    os.environ.update(COVE_PUBLISHER=temp, COVE_CHANNEL="local")
    checkers = runpy.run_path("scripts/check-package.py")
    check = checkers["check"]
    pem = b"-----BEGIN " + b"PRIVATE KEY-----"
    check("Cove", b"key.pem" + pem + b"chain.pem")
    for data in [
        pem + b"\n" + b"a" * 64,
        pem + b"\\n" + b"a" * 64,
        marker,
        base64.urlsafe_b64encode(marker),
        marker.hex().encode(),
        str(Path.home()).encode(),
        str(Path.cwd()).encode("utf-16-le"),
    ]:
        rejected(check, "binary", data)
    for name in [
        "config/private.pem", "app/secret.jks", ".env.local", "apk.pass",
        "app/Resources/omp-imports.json", "profiles.json", "config/variants.json",
    ]:
        rejected(check, name, b"example")
    apk = BytesIO()
    with zipfile.ZipFile(apk, "w") as z:
        z.writestr("lib/arm64-v8a/libcove.so", marker)
    zipfile_with_apk = BytesIO()
    with zipfile.ZipFile(zipfile_with_apk, "w") as z:
        z.writestr("Cove.app/Contents/Resources/Releases/Cove.apk", apk.getvalue())
    with zipfile.ZipFile(zipfile_with_apk) as z:
        rejected(checkers["package"], z)
print(
    "PASS reject key material, nested packages and local paths, allow isolated TLS prefix"
)
