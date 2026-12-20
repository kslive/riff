"""Cross-client sidebar preferences with isolated Macs on loopback."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory

from network import line, link, machine, route
from roundtrip import request, rejected


def folder(parent=""):
    return dict(type="folder_save", id="", name="Studio", parent=parent,
                kind="project" if parent else "folder", color="#337bea", icon="folder")


def fold(key, rev, closed, event):
    return dict(type="folder_fold", id=key, rev=rev, collapsed=closed, change=f"{event:024x}")


def check(base):
    with ExitStack() as stack:
        primary, env, codes = machine(stack, base / "Primary", True)
        phone, _ = link(stack, env, codes[0])
        desktop, _ = link(stack, env, codes[1])
        _, remote_env, invites = machine(stack, base / "Other")
        host = line(primary, "link " + invites[0])["host"]
        owner, _ = link(stack, remote_env, invites[1])
        request(desktop, **folder())
        parent = route(phone, host, **folder())["folders"][0]
        child = request(owner, **folder(parent["id"]))["folders"][1]
        assert "fold" not in parent and "fold" not in child
        before = route(desktop, host, type="snapshot")
        assert before["folderSync"]
        first = fold(child["id"], 0, True, 1)
        result = route(phone, host, **first)
        assert result["fold"] == dict(rev=1, collapsed=True, change=first["change"])
        assert route(phone, host, **first) == result
        after = route(desktop, host, type="snapshot", since=before["revision"],
                      runsRevision=before["runsRevision"])
        assert after["runsSame"] and after["revision"] != before["revision"]
        assert after["organization"]["folders"][1]["fold"] == result["fold"]
        assert "fold" not in request(phone, type="snapshot")["organization"]["folders"][0]
        rejected(phone, **first)
        for change in (dict(id=""), dict(change="x"), dict(collapsed=1),
                       dict(rev=-1), dict(rev=2**53), dict(collapsed=False)):
            rejected(owner, **{**first, **change})
        # Client that has not loaded the new field yet changes only metadata.
        edited = request(owner, **{**child, "type":"folder_save", "name":"New", "pinned":True})
        assert edited["folders"][1]["fold"] == result["fold"]
        request(owner, type="file_chat", chat="chat-sample", folder=child["id"])
        # Independent folders must both survive concurrent, routed edits.
        with ThreadPoolExecutor(max_workers=2) as pool:
            a = pool.submit(route, phone, host, **fold(parent["id"], 0, True, 2))
            b = pool.submit(route, desktop, host, **fold(child["id"], 1, False, 3))
            assert a.result()["fold"]["rev"] == 1
            reopened = b.result()["fold"]
        assert reopened["rev"] == 2 and not reopened["collapsed"]
        stale = route(phone, host, **fold(child["id"], 0, True, 4))
        assert stale == {"conflict":True, "fold":reopened}
        assert request(owner, **first) == stale
        saved = request(owner, type="snapshot")["organization"]
        assert saved["folders"][0]["fold"]["collapsed"]
        assert saved["folders"][1]["pinned"] and saved["folders"][1]["name"] == "New"
        assert saved["chats"]["chat-sample"] == child["id"]
        assert saved["folders"][1]["fold"] == reopened
        print("PASS direct and routed updates, stale edits, retries, moves, pins and host isolation")
    with ExitStack() as stack:
        _, env, codes = machine(stack, base / "Other")
        phone, _ = link(stack, env, codes[0])
        assert request(phone, type="snapshot")["organization"] == saved
        rows = request(phone, type="folder_remove", id=parent["id"])["folders"]
        assert len(rows) == 1 and not rows[0]["parent"] and rows[0]["fold"] == reopened
        rejected(phone, **fold(parent["id"], 1, False, 5))
        created = request(phone, **{**folder(), "fold":reopened})["folders"][-1]
        assert "fold" not in created and created["id"] != parent["id"]
        print("PASS server restart, folder dissolution and same-name recreation")


if __name__ == "__main__":
    with TemporaryDirectory() as work:
        check(Path(work).resolve())
