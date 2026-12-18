"""Transfer and queue checks on an isolated host, with two encrypted clients."""

import base64
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory

from network import line, link, machine, rejected, request
from roundtrip import until


def encoded(data):
    return base64.b64encode(data).decode()


with TemporaryDirectory() as tmp, ExitStack() as stack:
    root = Path(tmp).resolve()
    host, env, codes = machine(stack, root)
    a, _ = link(stack, env, codes[0])
    b, _ = link(stack, env, codes[1])
    (root / "doc.md").write_text("workspace")
    ident = dict(id="chat-files", nonce="batch")
    begin = dict(**ident, type="upload_begin", files=[dict(name="тест.txt", size=11)])
    for invalid in (
        [],
        [dict(name=".env", size=2)],
        [dict(name="../file", size=2)],
        [dict(name="bad", size=-1)],
        [dict(name="seven", size=1)] * 7,
        [dict(name="one", size=104857600), dict(name="two", size=1)],
    ):
        rejected(a, **dict(begin, files=invalid))

    old = request(a, **begin)["upload"]
    batch = request(a, **begin)
    token = batch["upload"]
    assert token != old and batch["chunkSize"] == 1024 * 1024
    assert not line(host, "prepare_update")["ready"]
    chunk = dict(type="upload_chunk", upload=token, offset=0, index=0, body=encoded(b"sent "))
    rejected(b, **chunk)
    request(b, type="upload_cancel", upload=token)
    for invalid in (
        dict(upload=old),
        dict(index=1),
        dict(offset=1),
        dict(body=encoded(b"too many bytes")),
    ):
        rejected(a, **dict(chunk, **invalid))
    assert request(a, **chunk)["offset"] == 5
    rejected(a, **chunk)
    turn = dict(
        **ident, type="turn", profile="codex", text="with-files", upload=token,
        files=[dict(name="тест.txt"), dict(name="doc.md", path="doc.md")],
    )
    rejected(a, **turn)
    assert request(a, **dict(chunk, offset=5, body=encoded(b"safely")))["offset"] == 11
    rejected(a, **dict(turn, id="chat-other"))
    rejected(a, **dict(turn, nonce="other"))
    rejected(b, **turn)

    request(a, type="turn", id=ident["id"], profile="codex", nonce="first", text="before-upload")
    request(a, **turn)
    queued = request(b, type="chat", id=ident["id"])["queue"]
    assert [entry["files"] for entry in queued] == [["тест.txt", "doc.md"]]
    assert token not in str(queued) and str(root) not in str(queued)
    messages = until(b, ident["id"], "done")
    assert messages[-1]["text"] == "ok-with-files"
    assert "sent safely" not in str(messages) and str(root) not in str(messages)
    rejected(a, **chunk)
    print("PASS upload sizes, owner, retry, offsets, incomplete files and mixed queued turn")

    token = request(a, **begin)["upload"]
    assert request(a, **dict(chunk, upload=token))["offset"] == 5
    request(a, type="upload_cancel", upload=token)
    rejected(a, **dict(chunk, upload=token))
    assert line(host, "prepare_update")["ready"]
    host.stdin.write("cancel_update\n")
    host.stdin.flush()
    print("PASS cancel frees staging and releases update guard")
