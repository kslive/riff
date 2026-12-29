"""Restart the Rust server, keeping the very same encrypted client process."""

import base64, json, os, struct, subprocess, zlib
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from network import line, link, app
from roundtrip import config, request, rejected, until, exe


def picture():
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">2I5B", 800, 600, 8, 2, 0, 0, 0))
        + chunk(b"tEXt", b"Comment\0private-image-probe")
        + chunk(b"IDAT", zlib.compress((b"\0" + b"\x23\x45\xab" * 800) * 600))
        + chunk(b"IEND", b"")
    )


def run():
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp).resolve()
        panels = root / "panels"
        panels.mkdir()
        config(root)
        state = root / "state"
        env = {
            "COVE_CONFIG_DIR": str(root),
            "HOME": str(root),
            "LANG": "en_US.UTF-8",
            "PATH": "/usr/bin:/bin",
        }
        key = os.urandom(32)
        address = "127.0.0.1:0"

        def start(secret=key, fail=False):
            args = [
                "host",
                "--state",
                state,
                "--project",
                root,
                "--bind",
                address,
                "--panels",
                panels,
                "--profiles",
                root / "profiles.json",
                "--clients",
                "2",
                "--json",
                "--control",
                "--primary",
                "--remember",
            ]
            if fail:
                bad = subprocess.run(
                    [exe, *args], input=secret, capture_output=True, env=env, timeout=6
                )
                assert (
                    bad.returncode != 0
                    and not bad.stdout
                    and b"wrong workspace" in bad.stderr
                )
                return
            host = app(stack, args, env)
            host.stdin.buffer.write(secret)
            host.stdin.buffer.flush()
            return host, [json.loads(host.stdout.readline())["code"] for i in range(2)]

        def stop(process):
            process.stdin.close()
            assert process.wait(6) == 0

        server, codes = start()
        address = codes[0].split("/")[1]
        owner, m = link(stack, env, codes[0])
        client, _ = link(stack, env, codes[1])
        sid = "chat-restore"
        request(client, type="turn", profile="codex", text="one", id=sid, nonce="n1")
        until(client, sid, "done")
        photo_id = "chat-photo"
        png = base64.b64encode(picture()).decode()
        (root / "workspace.png").write_bytes(picture())
        request(
            client, type="turn", profile="codex", text="gallery", id=photo_id, nonce="photos",
            files=[
                {"name": "sample.png", "body": png},
                {"name": "workspace.png", "path": "workspace.png"},
                {"name": "bad.jpg", "body": "YQ=="},
            ],
        )
        sent = until(owner, photo_id, "done")[0]
        assert sent["text"] == "gallery\nsample.png · workspace.png · bad.jpg"
        uploaded, project, bad = sent["attachments"]
        assert project == {"name": "workspace.png", "size": len(picture())}
        assert bad == {"name": "bad.jpg", "size": 1}
        link_ref = uploaded["photo"]
        assert (link_ref["width"], link_ref["height"]) == (800, 600)
        token = link_ref["key"]
        assert len(token) == 32 and png not in str(sent) and "/9j/" not in str(sent)
        thumb = request(owner, type="chat", id=photo_id, photo=token)["jpeg"]
        full = request(client, type="chat", id=photo_id, photo=token, full=True)["jpeg"]
        assert len(thumb) < len(full)
        for data in (thumb, full):
            decoded = base64.b64decode(data, validate=True)
            assert decoded.startswith(b"\xff\xd8\xff") and b"private-image-probe" not in decoded
        rejected(owner, type="chat", id=sid, photo=token)
        rejected(owner, type="chat", id=photo_id, photo="../grants")
        assert token not in str(request(owner, type="snapshot"))
        request(
            client,
            type="turn",
            profile="codex",
            text="a private message",
            id=sid,
            nonce="n2",
            replyTo={"chat": sid, "role": "assistant", "index": 1},
        )
        until(client, sid, "done")
        for agent in ("kimi", "omp"):
            request(
                client,
                type="turn",
                profile=agent,
                text="prior-message",
                id="chat-" + agent,
                nonce="before",
            )
            assert (
                until(client, "chat-" + agent, "done")[-1]["text"] == "ok-prior-message"
            )
        request(
            client,
            type="turn",
            profile="codex",
            text="long-history",
            id="chat-long",
            nonce="page",
        )
        until(client, "chat-long", "done")
        request(
            client,
            type="turn",
            profile="codex",
            text="deep-history",
            id="chat-deep",
            nonce="deep",
        )
        until(client, "chat-deep", "done")
        request(
            client,
            type="turn",
            profile="codex",
            text="slow",
            id="chat-interrupted",
            nonce="n3",
        )
        until(client, "chat-interrupted", "working")
        view_sid = "chat-fig"
        request(
            client,
            type="turn",
            profile="codex",
            text="visual",
            id=view_sid,
            nonce="illustration",
        )
        history = until(client, view_sid, "done")
        visual = next(m["visual"] for m in history if m.get("visual"))
        assert "private-visual-probe" not in str(history)
        assert (
            "private-visual-probe"
            in request(client, type="chat", id=view_sid, visual=visual)["html"]
        )
        rejected(client, type="chat", id=sid, visual=visual)
        rejected(client, type="chat", id=view_sid, visual="../grants")
        request(client, type="pin", key="chats", item=sid, on=True)
        proof = request(client, type="snapshot")
        assert proof["pins"]["chats"] == [sid]
        row = next(r for r in proof["chats"] if r["id"] == sid)
        selected = request(
            client,
            type="chat_choice",
            id=sid,
            profile=row["profile"],
            model=row["model"],
            effort="high",
            serviceTier="",
            choiceRev=row["choice"]["rev"],
        )["choice"]
        stop(server)
        for file in (state / ".cove-vault").iterdir():
            assert file.stat().st_mode & 0o077 == 0
            raw = file.read_bytes()
            assert thumb.encode() not in raw and full.encode() not in raw and png.encode() not in raw
            assert b"private-visual-probe" not in raw
            assert b"a private message" not in raw and codes[0].encode() not in raw
        start(os.urandom(32), True)
        server, codes = start()
        assert codes[1].split("/")[2] == m["host"]

        # Short-lived transports from the old host may close before their idle deadline.
        def recover(c):
            answer = line(c, json.dumps({"type": "snapshot"}))
            if "error" in answer:
                answer = line(c, json.dumps({"type": "snapshot"}))
            return answer

        snap = recover(client)
        assert snap["pins"] == proof["pins"]
        restored = next(r for r in snap["chats"] if r["id"] == sid)
        assert restored["choice"] == selected and selected["effort"] == "high"
        assert restored["rev"] == row["rev"] and restored["effort"] == "high"
        actual = request(client, type="chat", id=sid)["session"]
        assert actual["effort"] == row["effort"] and actual["choice"] == selected
        restored_rows = request(client, type="chat", id=sid)["messages"]
        assert restored_rows[2]["text"] == "a private message"
        assert restored_rows[2]["replyTo"] == {"role": "assistant", "index": 1, "text": restored_rows[1]["text"]}
        print("PASS reply link and preview survive an encrypted host restart")
        print("PASS next effort survives an encrypted host restart without a new turn")
        assert "error" in recover(owner)
        restored_photo = request(client, type="chat", id=photo_id)
        assert restored_photo["messages"][0] == sent
        rejected(owner, type="chat", id=photo_id, photo=token)
        assert request(client, type="chat", id=photo_id, photo=token, full=True)["jpeg"] == full
        records = list((state / ".cove-vault").glob("photo-*-" + token))
        assert len(records) == 1
        run_rev = next((r["rev"] for r in snap["runs"] if r["id"] == photo_id), 0)
        request(client, type="delete_chat", id=photo_id, rev=restored_photo["session"]["rev"], progress=run_rev)
        assert not records[0].exists()
        rejected(client, type="chat", id=photo_id, photo=token)
        print("PASS private photo previews on two clients, restart, scope, revocation and deletion")
        assert (
            "private-visual-probe"
            in request(client, type="chat", id=view_sid, visual=visual)["html"]
        )
        assert any(
            m.get("visual") == visual
            for m in request(client, type="chat", id=view_sid)["messages"]
        )
        print("PASS inline visual scoped to conversation, encrypted and restored")
        recent = request(client, type="chat", id="chat-long")
        pages = recent["session"]["pages"]
        assert pages >= 2
        old = []
        for i in range(1, pages + 1):
            old += request(client, type="chat", id="chat-long", page=i)["messages"]
        # A new client gets the whole ordinary chat in the opening response.
        # Old clients can still request exactly one page. Cursor polling must
        # not resend the archived portion of an unchanged conversation.
        opened = request(client, type="chat", id="chat-long", history=True)
        assert opened["messages"] == recent["messages"]
        assert opened["history"] == {
            "page": pages, "fromPage": 1, "messages": old,
        }
        assert request(
            client, type="chat", id="chat-long", page=pages, history=True
        ) == opened["history"]
        tail = request(client, type="chat", id="chat-long", page=pages)
        delta = request(
            client, type="chat", id="chat-long", history=True,
            cursor=opened["cursor"], afterPage=pages - 1,
        )
        assert delta["history"] == {**tail, "fromPage": pages}
        assert not delta["messages"]
        for after in (pages, 2**64 - 1):
            assert "history" not in request(
                client, type="chat", id="chat-long", history=True,
                cursor=opened["cursor"], afterPage=after,
            )
        assert "history" not in recent
        assert request(
            client, type="chat", id="chat-long", since=opened["session"]["rev"], history=True
        ) == {"same": True}
        rejected(client, type="chat", id="chat-long", page=pages + 1, history=True)
        rejected(client, type="chat", id=sid, page=1, history=True)
        print("PASS archived pages in one opening response, compatible with single-page readers")
        deep = request(client, type="chat", id="chat-deep", history=True)
        assert deep["session"]["pages"] > 128
        block = deep["history"]
        assert block["page"] == deep["session"]["pages"]
        rows = block["messages"] + deep["messages"]
        batches = 1
        while block["fromPage"] > deep["firstPage"]:
            page = block["fromPage"] - 1
            block = request(client, type="chat", id="chat-deep", page=page, history=True)
            assert block["page"] == page and 1 <= block["fromPage"] <= page
            rows = block["messages"] + rows
            batches += 1
        assert 1 < batches < 8
        assert rows[0]["text"] == "deep-history" and rows[-1]["text"] == "ok-deep-history"
        assert [int(r["text"].split()[0]) for r in rows[1:-1]] == list(range(3200))
        print("PASS 3,202 rows after restart, ordered without gaps or duplicates")
        # This row is far outside the recent window and identical source
        # indices on a different chat must never grant access to that chat.
        original = {"chat": "chat-deep", "index": 0, "role": "user"}
        follow = dict(type="turn", id="chat-deep", profile="codex", text="again", nonce="deep-reply")
        for invalid in (
            {**original, "chat": sid}, {**original, "text": "supplied by the client"},
            {**original, "role": "assistant"}, {**original, "index": -1},
            {**original, "index": 3202}, {**original, "index": 1, "role": "tool"},
        ):
            rejected(client, **follow, replyTo=invalid)
        request(client, **follow, replyTo=original)
        replied = until(client, "chat-deep", "done")
        assert replied[-2]["text"] == "again"
        assert replied[-2]["replyTo"] == {"role": "user", "index": 0, "text": "deep-history"}
        assert request(client, **follow, replyTo=original)["duplicate"]
        print("PASS old reply, source validation and duplicate acknowledgement")
        seq = [v["text"] for v in old + recent["messages"]]
        assert seq[0] == "long-history" and seq[1:91] == [
            f"item-{i}" for i in range(90)
        ]
        assert "".join(seq[91:-1]) == "Тест 👋" * 8000
        assert seq[-1] == "ok-long-history"
        for pg in [0, -1, pages + 1, "../grants"]:
            rejected(client, type="chat", id="chat-long", page=pg)
        rejected(client, type="chat", id=sid, page=1)
        print(
            "PASS paged history survives restart, retains UTF-8 and ordered records, rejects other chat and unknown page"
        )
        for agent in ("kimi", "omp"):
            request(
                client,
                type="turn",
                profile=agent,
                text="try-restore",
                id="chat-" + agent,
                nonce="after",
            )
            history = until(client, "chat-" + agent, "done")
            assert [m["text"] for m in history if m["role"] == "assistant"] == [
                "ok-prior-message",
                "ok-try-restore",
            ]
        print(
            "PASS ACP loadSession and public transcript continuity without duplicate replay"
        )
        assert (
            request(client, type="chat", id="chat-interrupted")["session"]["status"]
            == "error"
        )
        assert (
            request(client, type="chat", id=sid)["messages"][-1]["text"]
            == "ok-a private message"
        )
        assert request(
            client, type="turn", profile="codex", text="one", id=sid, nonce="n1"
        )["duplicate"]
        request(client, type="turn", profile="codex", text="two", id=sid, nonce="n4")
        assert until(client, sid, "done")[-1]["text"] == "ok-two"
        print(
            "PASS same mobile grant and provider conversation after restart, replay fenced, interrupted work paused"
        )
        assert line(server, "revoke")["revoked"]
        rejected(client, type="snapshot")
        stop(server)
        server, codes = start()
        assert "error" in recover(client)
        fresh, _ = link(stack, env, codes[1])
        assert request(fresh, type="chat", id=sid)["messages"][-1]["text"] == "ok-two"
        request(fresh, type="forget")
        stop(server)
        server, _ = start()
        assert "error" in recover(fresh)
        stop(server)
        print(
            "PASS revocation and individual unpair persist, owner rejoin required, wrong storage key rejected"
        )


if __name__ == "__main__":
    run()
