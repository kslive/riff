"""Exercise Riff's import tools through a paired client and an offline agent."""

import hashlib
import json
import secrets
import sqlite3
import sys
import uuid
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch


def key(n):
    return str(uuid.UUID(int=n))


def sources(root):
    db = root / "Library/Application Support/orca/agent-session-domain.db"
    db.parent.mkdir(parents=True)
    (root / "books").mkdir(exist_ok=True)
    with sqlite3.connect(db) as con:
        con.executescript("""
        CREATE TABLE agent_session_records(session_id, record_json);
        CREATE TABLE agent_session_tabs(session_id);
        CREATE TABLE journal_chat_state(session_id,epoch);
        CREATE TABLE journal_items(session_id,epoch,item_id,ordinal,sequence,sequence_index,
            root,hidden,subagent_row,kind,message_role,payload_json);
        """)
        for i in [1, 2, 3]:
            record = {
                "provider": "codex",
                "conversationName": "Archive" if i != 3 else "Busy",
                "providerHandleChain": [{"handle": {"threadId": key(10 + i)}}],
                "location": {"workspaceId": "repo::" + str(root / "books")},
                "updatedAt": 100 + i,
                "options": {"model": "demo/codex"},
                "lastTurn": {"state": "open" if i == 3 else "settled"},
                "permissionMode": "full-access",
                "lease": {"spawnToken": "never-from-source"},
            }
            con.execute(
                "INSERT INTO agent_session_records VALUES(?,?)",
                [key(i), json.dumps(record)],
            )
        con.execute("INSERT INTO agent_session_tabs VALUES(?)", [key(1)])
        con.execute("INSERT INTO journal_chat_state VALUES(?,1)", [key(1)])
        for i in reversed(range(85)):
            role = "assistant" if i % 2 else "user"
            body = "Orca note " + str(i) if i < 80 else "never-from-source"
            blocks = [
                {"type": "text", "text": body},
                {"type": "thinking", "text": "never-from-source"},
            ]
            con.execute(
                "INSERT INTO journal_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                [
                    key(1),
                    int(i != 80),
                    "item-" + str(i),
                    i,
                    i,
                    0,
                    int(i != 81),
                    int(i == 82),
                    int(i == 83),
                    "tool-call" if i == 84 else "message",
                    role,
                    json.dumps({"body": {"blocks": blocks}}),
                ],
            )
    cards = root / ".paseo/agents/sample"
    cards.mkdir(parents=True)
    logs = root / ".codex/sessions/2026/01/12"
    logs.mkdir(parents=True)
    for i, provider, name in [(4, "codex", "Notebook"), (5, "claude", "Sketch")]:
        (cards / (key(i) + ".json")).write_text(
            json.dumps(
                {
                    "id": key(i),
                    "title": name,
                    "cwd": str(root),
                    "provider": provider,
                    "lastStatus": "closed",
                    "persistence": {
                        "provider": provider,
                        "sessionId": key(10 + i),
                        "nativeHandle": "/private/untrusted",
                    },
                }
            )
        )
    for i in [1, 2, 4]:
        messages = [
            {
                "type": "session_meta",
                "payload": {
                    "id": key(10 + i),
                    "cwd": str(root if i == 4 else root / "books"),
                },
            }
        ]
        for kind, body in [
            ("UserMessage", "Paseo request"),
            ("AgentMessage", "Paseo reply"),
            ("Reasoning", "never-from-source"),
        ]:
            messages.append(
                {
                    "type": "event_msg",
                    "payload": {
                        "type": "item_completed",
                        "item": {
                            "type": kind,
                            "content": [{"type": "Text", "text": body}],
                        },
                    },
                }
            )
        messages.append(
            {
                "type": "event_msg",
                "payload": {"type": "agent_message", "message": "Paseo reply"},
            }
        )
        (logs / ("rollout-" + key(10 + i) + ".jsonl")).write_text(
            "".join(json.dumps(m) + "\n" for m in messages)
        )
    claude = root / ".claude/projects/sample" / (key(15) + ".jsonl")
    claude.parent.mkdir(parents=True)
    claude.write_text(
        "".join(
            json.dumps(
                {
                    "sessionId": key(15),
                    "cwd": str(root),
                    "type": role,
                    "message": {"content": [{"type": category, "text": txt}]},
                }
            )
            + "\n"
            for role, category, txt in [
                ("user", "text", "Sketch request"),
                ("user", "tool_result", "never-from-source"),
                ("assistant", "text", "Sketch reply"),
            ]
        )
    )
    return [db, claude, *logs.glob("*.jsonl"), *cards.glob("*.json")]


def exercise_tools(tool, text):
    # This function is called from a fixture agent over the private MCP socket.
    if text == "import-plan":
        tool("session_import", False, source="orca", id=key(1))
        return "plan respected"
    if text == "import-after-delete":
        r = tool("session_import", source="orca", id=key(1))
        assert r["status"] == "imported"
        return "new copy"
    if text == "import-again":
        r = tool("session_import", source="orca", id=key(1))
        assert r["status"] == "existing"
        return "existing"
    tool("sessions_list", False, source="elsewhere")
    tool("session_import", False, source="orca", id="not-a-session")
    # A native file exists for the second tab but there is no visible journal.
    tool("session_import", False, source="orca", id=key(2))
    tool("session_import", False, source="orca", id=key(3))
    tool("session_import", False, source="orca", id=key(1), path="/tmp")
    tool("session_import", False, source="orca", id=key(1), profile="claude")
    for source, query, index in [
        ("orca", "arch", 1),
        ("paseo", "notebook", 4),
        ("paseo", "sketch", 5),
    ]:
        result = tool("sessions_list", source=source, query=query)
        assert not any(
            token in str(result)
            for token in (
                "never-from-source",
                "Orca note",
                "Paseo reply",
                key(10 + index),
            )
        )
        rows = result["sessions"]
        if source == "orca":
            assert len(rows) == 2 and rows[0]["open"] and not rows[1]["open"]
        assert rows[0]["id"] == key(index)
        c = tool("session_import", source=source, id=rows[0]["id"])
        assert c["status"] == "imported" and c["folderRestored"]
        assert c["messages"] == (80 if index == 1 else 2)
        assert (
            tool("session_import", source=source, id=rows[0]["id"])["status"]
            == "existing"
        )
    return "Imported 3 sessions"


def check():
    from network import line, link, machine
    from roundtrip import config, request, until

    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp).resolve()
        folder = root / "Workspace"
        config(folder)
        files = sources(folder)

        def digests():
            return [hashlib.sha256(f.read_bytes()).digest() for f in files]

        before = digests()
        profiles = json.loads((folder / "profiles.json").read_text())
        profiles[0].update(
            appServer=True,
            argv=[
                sys.executable,
                str(Path(__file__).with_name("app_server.py").resolve()),
                "serve",
            ],
        )
        secret = secrets.token_bytes(32)
        devices = stack.enter_context(ExitStack())

        def connect(name):
            # Simulate the same key being restored from the keychain.
            with patch("network.secrets.token_bytes", return_value=secret):
                _, remote, inv = machine(
                    devices, folder, profiles=profiles, remember=True
                )
            primary, env, codes = machine(devices, root / name, True)
            phone, _ = link(devices, env, codes[0])
            desktop, meta = link(devices, remote, inv[0])
            assert line(primary, "link " + inv[1])["host"] == meta["host"]
            return phone, desktop, meta

        phone, desktop, meta = connect("Primary")

        def mobile(**body):
            return request(phone, type="route", host=meta["host"], request=body)

        def ask(text, plan=False, nonce=None):
            mobile(
                type="turn",
                id="chat-move",
                nonce=nonce or text,
                profile="claude",
                text=text,
                plan=plan,
            )
            return until(desktop, "chat-move", "done")[-1]["text"]

        assert "plan respected" in ask("import-plan", True)
        assert len(mobile(type="snapshot")["chats"]) == 1
        assert "Imported 3 sessions" in ask("import-chats")
        assert "existing" in ask("import-again")
        chats = mobile(type="snapshot")["chats"]
        assert len(chats) == 4 and "never-from-source" not in str(chats)
        assert key(11) not in str(chats)
        ids = {row["title"]: row["id"] for row in chats}
        chat = mobile(type="chat", id=ids["Archive"])
        session = chat["session"]
        assert session["permissionMode"] == "ask" and session["cwd"] == "books"
        older = mobile(
            type="chat", id=session["id"], page=session["pages"], history=True
        )
        rows = older["messages"] + chat["messages"]
        assert [r["text"] for r in rows] == ["Orca note " + str(n) for n in range(80)]
        assert all(
            r["role"] == ("assistant" if n % 2 else "user") for n, r in enumerate(rows)
        )
        assert before == digests()
        devices.close()
        phone, desktop, meta = connect("Restored")
        assert "existing" in ask("import-again", nonce="after-restart")
        assert len(mobile(type="snapshot")["chats"]) == 4
        saved = mobile(type="chat", id=ids["Archive"])
        assert saved["messages"] == chat["messages"]
        for title, action in [
            ("Archive", "from-branch"),
            ("Notebook", "from-copy"),
            ("Sketch", "from-claude"),
        ]:
            if action == "from-copy":
                file = next(folder.glob(".codex/sessions/*/*/*/*" + key(14) + ".jsonl"))
                with file.open("a") as f:
                    f.write('{"type":"never-from-source"}\n')
                before = digests()
            sid = ids[title]
            mobile(
                type="turn",
                id=sid,
                nonce=action,
                profile="claude" if title == "Sketch" else "codex",
                cwd="books" if title == "Archive" else "",
                text=action,
            )
            until(desktop, sid, "done")
            assert action in str(mobile(type="chat", id=sid)["messages"])
        assert before == digests()
        assert "existing" in ask("import-again", nonce="after-reply")
        assert "from-branch" in str(mobile(type="chat", id=ids["Archive"])["messages"])
        for f in (folder / ".cove-vault").iterdir():
            assert b"Orca note" not in f.read_bytes()
        # A device deletes only the Riff copy. A later explicit import has
        # its own ID and cannot accidentally receive an old queued message.
        first = ids["Archive"]
        old = mobile(type="chat", id=first)["session"]
        assert mobile(type="delete_chat", id=first, rev=old["rev"], progress=0)[
            "deleted"
        ] == [first]
        assert len(request(desktop, type="snapshot")["chats"]) == 3
        assert not any(first in f.name for f in (folder / ".cove-vault").iterdir())
        assert "new copy" in ask("import-after-delete")
        new = next(
            row["id"]
            for row in mobile(type="snapshot")["chats"]
            if row["title"] == "Archive"
        )
        assert new != first and "from-branch" not in str(mobile(type="chat", id=new))
        assert before == digests()
        print(
            "PASS read-only import, restart, duplicate names, retry, encrypted pages, two clients, native forks, text fallback, deletion and re-import"
        )


if __name__ == "__main__":
    check()
