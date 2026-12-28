"""Real Riff processes with offline adapters and isolated encrypted vaults."""
import json
import secrets
import sys
import time
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory

RULE = "Check legibility at 2 m. <tag> & details"
EDIT = "Check the date first."
NAME = "poster-proof"


def inspect_prompt(text, full_input, send, allowed):
    def call(tool, success=True, **args):
        reply = send([dict(id=11, method="tools/call", params={"name": tool, "arguments": args})])[0]
        assert reply["isError"] != success, (tool, reply["content"][0]["text"][:150])
        if success:
            return json.loads(reply["content"][0]["text"])

    catalog = call("skill_read")
    assert NAME not in [s["name"] for s in catalog["skills"] if not s.get("custom")]
    assert "instruction" not in catalog["skills"][0]
    assert call("skill_read", name="verify-change")["instruction"]
    base = dict(name=NAME, description="Review concert poster", scope="mac", instruction=RULE)
    if text == "/skill poster-proof child":
        assert "skill_propose" not in allowed and "worker_start" not in allowed
        assert call("skill_read", name=NAME)["instruction"] == RULE and RULE in full_input
        call("skill_propose", False, **base)
        return "Child read rule"
    assert "skill_propose" in allowed
    if text == "local-check-team":
        child = call("worker_start", nonce="proof1", profile="kimi", task="/skill poster-proof child")
        for _ in range(90):
            report = call("worker_read", id=child["id"])
            if report["worker"]["status"] == "done":
                assert report["latest"] == "Child read rule"
                return "Child verified"
            time.sleep(.04)
        raise AssertionError("worker did not finish")
    if text == "local-check-create":
        call("skill_propose", False, **{**base, "name": "verify-change"})
        call("skill_propose", False, **base, cwd="elsewhere")
        assert call("skill_propose", **base)["active"] is False
        assert call("skill_propose", **base)["proposed"]
        call("skill_read", False, name=NAME)
        return "Draft created"
    if text == "local-check-plan":
        call("skill_propose", False, **base)
        return "Plan remained read-only"
    if text == "local-check-hidden":
        assert RULE not in full_input and EDIT not in full_input
        assert not any(s.get("custom") for s in catalog["skills"])
        call("skill_read", False, name=NAME)
        return "Hidden"
    details = call("skill_read", name=NAME)
    assert details["custom"] and any(s["name"] == NAME and "instruction" not in s for s in catalog["skills"])
    call("skill_read", False, name=NAME, cwd="elsewhere")
    if text == "local-check-update":
        call("skill_propose", **{**base, "instruction": EDIT, "expectedVersion": details["version"],
                                  "scope": details["scope"]})
        assert call("skill_read", name=NAME)["instruction"] == RULE
        return "Review changes"
    expected = EDIT if text.endswith("edited") else RULE
    assert details["instruction"] == expected
    assert expected in full_input and "Riff user skill" in full_input
    return "Rule received" + (" again" if expected == EDIT else "")


def verify():
    from network import machine, link
    from roundtrip import request, until, rejected, adapters

    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp).resolve()
        primary = root / "Main"
        key = secrets.token_bytes(32)

        def open_host(folder, resources, key=None):
            _, env, codes = machine(resources, folder, remember=True, vault_key=key)
            return link(resources, env, codes[0])[0]

        def send(client, msg, expected, profile="codex", cwd="", **kwargs):
            chat = f"chat-{profile}-{cwd or 'root'}"
            request(client, type="turn", id=chat, profile=profile, text=msg, cwd=cwd,
                    nonce="turn-" + secrets.token_hex(5), **kwargs)
            messages = until(client, chat, "done")
            assert messages[-1]["text"] == expected, (msg, messages[-1]["text"][:120])
            assert RULE not in str(messages) and EDIT not in str(messages)
            return [m["skill_offer"] for m in messages if "skill_offer" in m]

        with ExitStack() as resources:
            client = open_host(primary, resources, key)
            for path in ["posters", "other"]:
                (primary / path).mkdir()
            (primary / "other" / "SKILL.md").write_text(RULE)
            send(client, "local-check-plan", "Plan remained read-only", plan=True)
            receipts = send(client, "local-check-create", "Draft created")
            assert len(receipts) == 1
            base = dict(type="skill_settings", cwd="")
            assert request(client, **base, action="list")["items"][0]["pending"]
            send(client, "local-check-hidden", "Hidden", "kimi")
            accepted = dict(name=NAME, description="Review concert poster", scope="mac",
                            instruction=RULE, expectedVersion=receipts[0]["version"])
            updated = request(client, **base, action="save", edit=accepted)["items"][0]
            assert updated["enabled"] and not updated["pending"]
            rejected(client, **base, action="save", edit=accepted)
            for adapter in adapters:
                send(client, "/skill poster-proof first", "Rule received", adapter)
                send(client, "Review concert poster for tomorrow", "Rule received", adapter, "posters")
            send(client, "local-check-team", "Child verified", "codex", delegate=True)
            send(client, "local-check-update", "Review changes", "claude")
            send(client, "/skill poster-proof still-active", "Rule received", "kimi")
            new = request(client, **base, action="list")["items"][0]
            assert new["pending"] and new["enabled"]
            draft = request(client, **base, action="view", name=NAME, expectedVersion=new["version"])
            assert draft["active"]["instruction"] == RULE and draft["draft"]["instruction"] == EDIT
            request(client, type="skill_settings", cwd="posters", action="save",
                    edit={**accepted, "scope":"project", "instruction":EDIT, "expectedVersion":new["version"]})
            send(client, "/skill poster-proof edited", "Rule received again", "kimi", "posters")
            send(client, "local-check-hidden", "Hidden", "omp", "other")
            rejected(client, type="turn", id="chat-codex-other", profile="codex", cwd="other",
                     text="/skill poster-proof blocked", nonce="turn-blocked")
            assert "localSkills" in request(client, type="snapshot")
            assert RULE not in str(request(client,type="snapshot"))
            print("PASS local drafts, plans, explicit and automatic delivery, updates across", *adapters)
        client = open_host(primary, stack, key)
        peer = open_host(root / "Peer", stack)
        send(client, "/skill poster-proof edited", "Rule received again", "codex", "posters")
        send(client, "local-check-hidden", "Hidden", "claude")
        send(peer, "local-check-hidden", "Hidden")
        print("PASS persisted after restart, absent from other project and host")
        profile = dict(id="codex", tools="codex", label="Codex", model="demo/codex",
                       argv=[sys.executable, str(Path(__file__).with_name("chat_queue.py").resolve()), "serve"])
        _, env, codes = machine(stack, root / "Queue", profiles=[profile], remember=True)
        chat = link(stack, env, codes[0])[0]
        request(chat, type="skill_settings", action="save", cwd="",
                edit=dict(name=NAME, description="Review concert poster", scope="mac", instruction=RULE))
        task = dict(type="turn", id="chat-steer", profile="codex")
        request(chat, **task, text="block", nonce="first")
        start = time.monotonic()
        while time.monotonic() - start < 5:
            row = request(chat, type="chat", id="chat-steer")
            if row["messages"] and row["messages"][-1]["text"] == "working":
                break
            time.sleep(.02)
        request(chat, **task, text="/skill poster-proof steer", nonce="second", now="first")
        messages = until(chat, "chat-steer", "done")
        assert messages[-1]["text"] == "steered-/skill poster-proof steer"
        assert RULE not in str(messages)
        print("PASS read-only worker and Codex in-turn steering")


if __name__ == "__main__":
    verify()
