"""An encrypted watch across Macs. No online provider or real credentials."""
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory

from network import line, link, machine
from roundtrip import request, rejected, until


def check():
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp).resolve()
        primary, env, codes = machine(stack, root / "Studio", True)
        leaf, other, inv = machine(stack, root / "Laptop")
        phone, owner = link(stack, env, codes[0])
        tablet, _ = link(stack, env, codes[1])
        direct, peer = link(stack, other, inv[0])
        laptop = peer["host"]
        studio = owner["host"]
        assert line(primary, "link " + inv[1])["host"] == laptop
        seen = {}
        rows = {}
        sid = "chat-shared"

        def watch(wait=3):
            data = request(phone, type="notification_watch", since=seen, wait=wait)
            raw = json.dumps(data, ensure_ascii=False)
            for private in [tmp, "Где проверить", "Проверка сессии", "secret_marker",
                            "unpublished", "git status", "private", "permission", "access", "nonce"]:
                assert private not in raw
            for node in data["nodes"]:
                host, state = node["host"], node["state"]
                assert host in data["online"] and host in data["hosts"] and seen.get(host) != state["rev"]
                seen[host] = state["rev"]
                rows[host] = {r["chat"]: r for r in state["rows"]}
                for row in rows[host].values():
                    assert not set(row) - {"chat", "agent", "profile", "alias", "status", "event"}
            return data

        def detail(host, preview=True, row=None, **changes):
            row = row or rows[host][sid]
            query = dict(type="notification_detail", id=row["chat"], status=row["status"],
                         event=row["event"], profile=row.get("profile", ""), preview=preview)
            query.update(changes)
            if host == studio:
                return request(phone, **query)
            return request(phone, type="route", host=host, request=query)

        def expect(condition):
            end = time.monotonic() + 8
            while not condition():
                assert time.monotonic() < end, rows
                watch(2)

        def turn(client, text, nonce, key=sid):
            request(client, type="turn", id=key, profile="codex", text=text, nonce=nonce)

        def status(key, chat=sid):
            return rows.get(key, {}).get(chat, {}).get("status")

        expect(lambda: set(seen) == {laptop, studio})
        assert not watch(0)["nodes"]
        rejected(phone, type="route", host=laptop, request={"type":"notification_watch"})
        rejected(phone, type="route", host=laptop, request={"type":"notification_state"})
        turn(tablet, "unpublished", "unpublished-1")
        turn(direct, "question", "unpublished-2")
        until(tablet, sid, "done")
        until(direct, sid, "done")
        expect(lambda: status(studio) == "done" and status(laptop) == "question")
        assert set(watch(0)["online"]) == {studio, laptop}
        first, question = rows[studio][sid], rows[laptop][sid]
        completed = next(c for c in request(tablet, type="snapshot")["chats"] if c["id"] == sid)
        assert completed["completedTurn"] == first["event"] and "unpublished" not in first["event"]
        assert "preview" not in detail(studio, False)
        assert "preview" not in detail(laptop, False)
        assert detail(studio)["preview"] == "ok-unpublished"
        assert detail(laptop)["preview"] == "Где проверить следующий шаг?"
        assert detail(laptop, False) == {"choices": 2}
        assert detail(laptop)["options"] == ["Fold", "Планшет"]
        assert detail(laptop, event="obsolete") == {"stale": True}
        assert detail(studio, profile="other") == {"stale": True}
        assert detail(studio, row=question) == {"stale": True}
        print("PASS opt-in detail, correct linked source, no text by default")
        # A read changes the shared finished-chat index, never the chat itself
        # or the notification stream. The same chat ID on a peer is independent.
        before = request(tablet, type="snapshot", chatPaging=True)
        assert before["resultSync"] and completed["resultSeen"] is False
        ack = dict(type="result_seen", id=sid, completedTurn=first["event"])
        rejected(phone, type="result_seen", id=sid)
        rejected(phone, **{**ack, "id": "chat-hub-reserved"})
        assert request(phone, **{**ack, "completedTurn": "obsolete"}) == {"stale": True}
        assert request(phone, **ack) == {"seen": True}
        after = request(tablet, type="snapshot", chatPaging=True, since=before["revision"],
                        pastRevision=before["pastRevision"], runsRevision=before["runsRevision"])
        assert after["pastRevision"] != before["pastRevision"] and after["runsSame"]
        row = next(c for c in before["past"] if c["id"] == sid)
        assert next(c for c in after["past"] if c["id"] == sid) == {**row, "resultSeen": True}
        assert request(tablet, **ack) == {"seen": True}
        assert not watch(0)["nodes"]
        remote_row = next(c for c in request(direct, type="snapshot")["chats"] if c["id"] == sid)
        assert remote_row["resultSeen"] is False
        remote_ack = {**ack, "completedTurn": remote_row["completedTurn"]}
        assert request(phone, type="route", host=laptop, request=remote_ack) == {"seen": True}
        assert next(c for c in request(direct, type="snapshot")["chats"] if c["id"] == sid)["resultSeen"]
        assert not watch(0)["nodes"]
        print("PASS direct and relayed reads, unchanged body cursors, progress and notification stream")
        # A settings-only write must not alert a phone. Equal IDs on two
        # hosts still refer to independent conversations.
        current = request(direct, type="chat", id=sid)["session"]
        same_id = request(tablet, type="chat", id=sid)["session"]
        selected = request(
            direct, type="chat_choice", id=sid, profile="codex", model=current["model"],
            choiceRev=current["choice"]["rev"], effort="high", serviceTier="",
        )
        assert selected["choice"]["effort"] == "high"
        assert request(tablet, type="chat", id=sid)["session"] == same_id
        assert not watch(0)["nodes"]
        print("PASS model changes stay on the selected host without new notifications")
        token = rows[studio][sid]["event"]
        run = next(r for r in request(direct, type="snapshot")["runs"] if r["id"] == sid)
        request(direct, type="answer", id=sid, rev=run["rev"], answer="Fold")
        expect(lambda: status(laptop) == "idle")
        assert detail(laptop, row=question) == {"stale": True}
        assert detail(laptop) == {"stale": True}
        turn(tablet, "unpublished", "unpublished-3")
        until(tablet, sid, "done")
        expect(lambda: status(studio) == "done" and rows[studio][sid]["event"] != token)
        assert request(phone, **ack) == {"stale": True}
        latest = next(c for c in request(tablet, type="snapshot")["chats"] if c["id"] == sid)
        assert latest["completedTurn"] != token and latest["resultSeen"] is False
        assert detail(studio, row=first) == {"stale": True}
        request(tablet, type="assistant_turn", profile="codex", text="assistant-list", nonce="assistant1")
        expect(lambda: any(r.get("profile") == "codex" and r["status"] == "done"
                           for r in rows[studio].values()))
        request(tablet, type="assistant_turn", profile="codex", text="assistant-question", nonce="assistant2")
        expect(lambda: any(r.get("profile") == "codex" and r["status"] == "approval"
                           for r in rows[studio].values()))
        proposal = next(r for r in rows[studio].values() if r.get("profile") == "codex")
        assert "preview" not in detail(studio, row=proposal)
        assert detail(studio, row=proposal, profile="") == {"stale": True}
        print("PASS identical chat IDs, remote question and answer, instant second turn, Assistant, private fields")

        # Closing the newest decision reveals an older one in the legacy
        # header, but is not a new ask. Never retarget a held preview.
        batch = "chat-decisions"
        turn(tablet, "Собери варианты оформления и навигации", "batch", batch)
        until(tablet, batch, "done")
        expect(lambda: status(studio, batch) == "question")
        original = rows[studio][batch]
        assert detail(studio, row=original)["preview"] == "На чём завершить проверку?"
        run = next(r for r in request(tablet, type="snapshot")["runs"] if r["id"] == batch)
        assert len(run["pendingQuestions"]) == 12
        for q in reversed(run["pendingQuestions"]):
            request(tablet, type="answer", id=batch, rev=run["rev"], questionId=q["id"],
                    askedAt=q["asked"], answer=q["options"][0])
            watch(0)
            if q["id"] != "Q1":
                assert rows[studio][batch] == original, "older question produced another notification"
            assert detail(studio, row=original) == {"stale": True}
        expect(lambda: status(studio, batch) == "idle")
        print("PASS one alert for a batch, no repeated notifications or mismatched preview")

        plan = "chat-progress"
        for i, (action, outcome) in enumerate([
            ("partial", "idle"), ("parallel", "idle"), ("blocked", "error"), ("finish", "done")
        ]):
            turn(tablet, "notify-" + action, "run-" + str(i), plan)
            try:
                until(tablet, plan, "done")
            except RuntimeError as err:
                raise AssertionError(action) from err
            watch(0)
            assert status(studio, plan) == outcome, rows[studio][plan]
            row = rows[studio][plan]
            if outcome == "idle":
                assert detail(studio, row=row) == {"stale": True}
            elif outcome == "done":
                project = detail(studio, row=row)
                assert project["preview"] == "Собрал приложение и проверил обновление."
                assert project["topic"] == "Notification check"
                private = detail(studio, False, row)
                assert private["step"] == private["total"] == 2
                assert not {"topic", "preview"}.intersection(private)
            else:
                assert detail(studio, row=row)["action"] == "blocked"
                assert detail(studio, row=row)["preview"] == "Cannot continue"
        print("PASS partial replies and concurrent work stay quiet, genuine blocker and final result notify")

        coordinator = "chat-team"
        request(tablet, type="turn", id=coordinator, profile="codex", delegate=True,
                text="Попроси кими написать ок как саб агента", nonce="team1")
        until(tablet, coordinator, "done")
        children = [c["id"] for c in request(tablet, type="snapshot")["chats"]
                    if c.get("parent") == coordinator]
        assert len(children) == 1
        expect(lambda: status(studio, coordinator) == "done")
        assert children[0] not in rows[studio]
        run = next(r for r in request(tablet, type="snapshot")["runs"] if r["id"] == coordinator)
        assert run["hostFallback"] and run["hostProgress"]["state"] == "ended"
        assert run["status"] == "working" and run["step"] < run["total"]
        parent = rows[studio][coordinator]
        for preview in (False, True):
            reply = detail(studio, preview=preview, row=parent)
            assert not {"topic", "step", "total", "stale"}.intersection(reply)
            assert reply.get("preview") == ("ok-kimiAsk" if preview else None)
        assert not watch(0)["nodes"]
        assert detail(studio, row=rows[studio][coordinator], id=children[0]) == {"stale": True}
        print("PASS child results and child plans do not produce separate alerts")

        terminal = "chat-interactive"
        turn(tablet, "interactive", "offer", terminal)
        until(tablet, terminal, "done")
        expect(lambda: status(studio, terminal) == "terminal")
        offer = request(tablet, type="chat", id=terminal)["session"]["terminal"]
        request(tablet, type="terminal_decline", id=terminal, offer=offer["id"])
        watch(0)
        assert status(studio, terminal) == "idle"
        turn(tablet, "unpublished", "next-turn", terminal)
        until(tablet, terminal, "done")
        expect(lambda: status(studio, terminal) == "done")
        print("PASS terminal offer, no result on decline, next turn can still finish")

        queued = "chat-queue"
        turn(tablet, "notify-queue", "queue-first", queued)
        expect(lambda: status(studio, queued) == "working")
        turn(tablet, "unpublished", "queue-last", queued)
        watch(0)
        assert status(studio, queued) == "working"
        (root / "Studio" / "release-queue").touch()
        until(tablet, queued, "done")
        expect(lambda: status(studio, queued) == "done")
        assert detail(studio, row=rows[studio][queued])["preview"] == "ok-unpublished"
        assert not watch(0)["nodes"]
        print("PASS a queue of two requests produces only the final reply")

        profiles = [{"id": "codex", "tools": "codex", "label": "Codex", "model": "demo/codex",
                     "argv": [sys.executable, str(Path(__file__).with_name("app_server.py").resolve()), "serve"]}]
        _, _, more = machine(stack, root / "Mini", profiles=profiles)
        mini = line(primary, "link " + more[0])["host"]
        expect(lambda: mini in rows)
        request(tablet, type="route", host=mini, request={
            "type":"turn", "id":sid, "profile":"codex", "text":"stop","nonce":"request1"})
        expect(lambda: status(mini) == "approval")
        assert detail(mini) == {"action":"command"}
        request(tablet, type="route", host=mini, request={"type":"stop", "id":sid})
        expect(lambda: status(mini) == "stopped")
        assert "preview" not in detail(mini)
        print("PASS notification for permission, cancellation, no shell command in feed")

        with ThreadPoolExecutor(max_workers=1) as pool:
            leaf.terminate()
            leaf.wait(3)
            waiting = pool.submit(watch, 5)
            time.sleep(0.25)
            turn(tablet, "unpublished", "four", "chat-next")
            assert waiting.result(3)["nodes"]
            expect(lambda: status(studio, "chat-next") == "done")
            primary.stdin.write('links {"v":1,"clients":[]}\n')
            primary.stdin.flush()
            assert watch()["hosts"] == [studio]
            seen.clear()
            watch()
            waiting = pool.submit(rejected, phone, type="notification_watch", since=seen, wait=6)
            time.sleep(0.25)
            assert line(primary, "revoke")["revoked"]
            waiting.result(3)
            rejected(tablet, **{**ack, "completedTurn": latest["completedTurn"]})
        print("PASS offline isolation, wait interrupt, host removal and grant revocation during watch")


if __name__ == "__main__":
    check()
