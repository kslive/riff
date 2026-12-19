"""Delete an idle conversation over a real paired connection, on synthetic data."""

import json
import secrets
import subprocess
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from network import link, machine
from roundtrip import exe, rejected, request, until


def check():
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp).resolve()
        secret = secrets.token_bytes(32)
        sid = "chat-one"

        def connect():
            with patch("network.secrets.token_bytes", return_value=secret):
                _, env, codes = machine(stack, root, remember=True)
            return tuple(link(stack, env, code)[0] for code in codes)

        a, b = connect()

        def run(chat, msg, **options):
            request(
                a, type="turn", id=chat, nonce=msg, profile="codex", text=msg, **options
            )
            if msg != "slow":
                until(b, chat, "done")

        def deletion(chat):
            view = request(b, type="snapshot")
            assert view["chatDelete"]
            session = next((t for t in view["chats"] if t["id"] == chat), {})
            state = next((r for r in view["runs"] if r["id"] == chat), {})
            return {
                "type": "delete_chat",
                "id": chat,
                "rev": session.get("rev", 0),
                "progress": state.get("rev", 0),
            }

        def report(name, **args):
            subprocess.run(
                [exe, "report", "--state", root, "--run", sid, name, json.dumps(args)],
                check=True,
                stdout=subprocess.DEVNULL,
            )

        for invalid in ["chat-hub-0", "missing", "../file", "identity", ""]:
            rejected(a, type="delete_chat", id=invalid, rev=0, progress=0)
        run(sid, "first")
        run("chat-one-more", "second")
        old = deletion(sid)
        rejected(a, type="delete_chat", id=sid)
        run(sid, "attach")
        rejected(b, **old)
        newer = deletion(sid)
        report("progress_report", step=3, note="Checked")
        report("progress_finish", note="Complete")
        rejected(b, **newer)
        report("progress_start", title="More work", total=2, steps=["Read", "Check"], minutes=[2, 3])
        report("progress_report", step=2, note="Reviewed")
        report("progress_finish", note="Complete again")
        assert list(root.glob("history-8-chat-one-*.json"))
        copy = root / "snapshot-8-chat-one-D1"
        assert copy.is_file()
        project = root / "result.md"
        data = project.read_bytes()
        untouched = root / "snapshot-8-chat-one-D1-copy"
        untouched.write_text("unrelated")
        request(a, type="rename_chat", chat=sid, name="Keep private", previous="")
        request(a, type="pin", key="chats", item=sid, on=True)
        request(a, type="pin", key="chats", item="chat-one-more", on=True)
        folder = request(
            a,
            type="folder_save",
            id="",
            name="Shelf",
            kind="folder",
            color="#7554d9",
            icon="book",
            parent="",
        )["folders"][-1]
        request(a, type="file_chat", chat=sid, folder=folder["id"])

        cmd = deletion(sid)
        run("chat-fork", "separate", fork=sid, branchType="side", cutRev=cmd["rev"])
        shell = {"type": "terminal", "chat": sid, "profile": "shell"}
        request(a, **shell, open=True, rows=18, cols=80)
        rejected(b, **cmd)
        request(a, **shell, close=True)
        assert request(b, **cmd)["deleted"] == [sid]
        assert request(a, **cmd)["deleted"] == [sid]
        assert not copy.exists() and not list(root.glob("history-8-chat-one-*.json"))
        assert project.read_bytes() == data and untouched.read_text() == "unrelated"

        def check_absent():
            v = request(b, type="snapshot")
            assert not any(t["id"] == sid for t in v["chats"] + v["runs"])
            assert (
                sid not in v["organization"]["aliases"]
                and sid not in v["organization"]["chats"]
            )
            assert v["pins"]["chats"] == ["chat-one-more"]
            assert folder in v["organization"]["folders"]
            for other in ("chat-one-more", "chat-fork"):
                assert request(a, type="chat", id=other)["messages"]
            rejected(a, type="chat", id=sid)
            rejected(
                b, type="turn", id=sid, nonce="retry", profile="codex", text="first"
            )
            rejected(b, type="pin", key="chats", item=sid, on=True)
            rejected(a, type="rename_chat", chat=sid, name="Too late", previous="")
            rejected(b, type="artifact", id=sid, ref="D1", offset=0)

        check_absent()
        run("chat-busy", "slow")
        rejected(b, **deletion("chat-busy"))
        request(b, type="stop", id="chat-busy")
        until(b, "chat-busy", "error")
        request(b, **deletion("chat-busy"))

        run("chat-team", "delegate", delegate=True)
        team = request(a, type="snapshot")["chats"]
        children = [c["id"] for c in team if c.get("parent") == "chat-team"]
        # The delegation fixture finishes three workers, fails one at startup
        # and stops a full batch of three. Profiles can occupy multiple slots.
        from collections import Counter
        assert Counter((c["profile"], c["status"]) for c in team if c.get("parent") == "chat-team") == {
            ("claude", "done"): 1, ("omp", "done"): 2, ("claude", "error"): 2,
            ("omp", "error"): 1, ("kimi", "error"): 1,
        }
        for child in children:
            rejected(b, **deletion(child))
        assert set(request(b, **deletion("chat-team"))["deleted"]) == {
            "chat-team",
            *children,
        }

        draft = "chat-new"
        request(a, type="file_chat", chat=draft, folder=folder["id"])
        request(a, type="delete_chat", id=draft, draft=True, rev=0, progress=0)
        assert draft not in request(b, type="snapshot")["organization"]["chats"]
        stack.close()
        a, b = connect()
        check_absent()
        assert {t["id"] for t in request(a, type="snapshot")["chats"]} == {
            "chat-one-more",
            "chat-fork",
        }
        print(
            "PASS two clients, stale confirmations, running agent, PTY, workers, files, aliases, pins, progress, branch isolation, restart and late retries"
        )


if __name__ == "__main__":
    check()
