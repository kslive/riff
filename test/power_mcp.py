"""Isolated primary, secondary, CLI and offline agent adapters on loopback.
Production LAN checks must reject this address, even for an allowed request.
"""
import json
import struct
import tempfile
import zlib
from contextlib import ExitStack
from pathlib import Path
from network import line, link, machine
from roundtrip import request, rejected, until


def chunk(name, body):
    return struct.pack(">I", len(body)) + name + body + struct.pack(">I", zlib.crc32(name + body))


with tempfile.TemporaryDirectory() as work, ExitStack() as stack:
    root = Path(work).resolve()
    project = root / "Project"
    primary, env, codes = machine(stack, project, True, remember=True)
    owner, _ = link(stack, env, codes[0])
    other, _ = link(stack, env, codes[1])
    leaf, _, pairings = machine(stack, root / "Helper", remember=True)
    helper, _ = link(stack, env, pairings[0])
    line(primary, "link " + pairings[1])["host"]
    assert request(owner, type="power_status")["manage"]
    assert request(helper, type="power_permission", enabled=True)["enabled"]
    assert request(helper, type="power_status")["helper"]["enabled"]
    assert not request(helper, type="power_permission", enabled=False)["enabled"]
    rejected(other, type="power_permission", enabled=True)
    rejected(other, type="power_peer", op="probe", v=1)
    rejected(owner, type="power_start", kind="png")
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(b"\0\xff\0\xff")) + chunk(b"IEND", b"")
    for f in ["a.png","b.png"]:
        (project / f).write_bytes(png)
    (project / "batch.json").write_text(json.dumps(["a.png","b.png"]))
    cases = [
        ("Собери проект", "denied", False, "codex"),
        ("Не используй другие Маки.", "denied", False, "claude"),
        ("«Распредели по Макам»", "denied", False, "codex"),
        ("Подключи другие Маки к Riff", "denied", False, "omp"),
        ("Используй мощности этого Мака", "denied", False, "kimi"),
        ("Распредели по свободным Макам", "denied", True, "codex"),
        ("Проверь свободные Маки", "lookup", False, "codex"),
        ("Распредели обработку PNG между свободными Маками", "start", False, "codex"),
        ("Use idle Macs to process PNG files", "start", False, "claude"),
        ("Распредели по Макам", "start", False, "omp"),
        ("Distribute PNG thumbnail processing across idle Macs.", "start", False, "codex"),
        ("Check if we can use idle Macs to build the files", "lookup", False, "claude"),
        ("We use spare Macs for compilation", "denied", False, "omp"),
        ("Use compute shaders to render these PNGs", "denied", False, "codex"),
        ("Check idle Macs", "lookup", False, "kimi"),
    ]
    for i, (text, mode, plan, profile) in enumerate(cases):
        chat = "chat-compute-" + str(i)
        request(owner, type="turn", id=chat, nonce="n"+str(i), profile=profile,
                text=text+"\npower-check-"+mode, plan=plan)
        messages = until(owner, chat, "done")
        assert messages[-1]["text"] == {"denied":"denied","lookup":"assessed","start":"done"}[mode]
        if mode=="start":
            assert any(m.get("panel",{}).get("key")=="power" for m in messages)
        assert not request(helper,type="power_status")["helper"]["helping"]
    assert len(list(project.glob("riff-power-*/index.json"))) == sum(mode=="start" for _,mode,_,_ in cases)
    assert request(owner,type="power_status")["job"]["phase"] == "assessed"
    assert "result" not in request(owner,type="power_status")["job"]
    print("Riff Compute · MCP scope, owner consent, read-only assessment, single start and local outputs passed")
