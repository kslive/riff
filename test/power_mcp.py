"""Isolated primary, secondary, CLI and offline agent adapters on loopback.
Production LAN checks must reject this address, even for an allowed request.
"""
import json
import struct
import subprocess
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
    for name in (".gitignore", "setup", "riff.compute.json"):
        (project / name).touch()
    (project / ".gitignore").write_text("*\n!.gitignore\n!setup\n!riff.compute.json\n")
    (project / "setup").write_text("#!/bin/sh\nexit 1\n")
    (project / "setup").chmod(0o700)
    (project / "riff.compute.json").write_text(json.dumps({
        "version": 1, "prepare": {"program": "setup", "seconds": 60},
        "tasks": [{"id":"site", "runner":"web", "target":"build", "seconds":90, "memoryMiB":1024}]}))
    for argv in (["init","--quiet"],["add","--",".gitignore","riff.compute.json","setup"],
                 ["commit","--quiet","-m","fixture"]):
        subprocess.run(["/usr/bin/git","-c","user.name=Test","-c","user.email=test@localhost.invalid",*argv],
                       cwd=project, check=True, env={"PATH":"/usr/bin:/bin","GIT_CONFIG_NOSYSTEM":"1","GIT_CONFIG_GLOBAL":"/dev/null"})
    grant = dict(type="power_project",path=str(project))
    rejected(other, **grant, action="inspect")
    info = request(owner, **grant, action="inspect")
    assert info["tasks"][0]["id"] == "site" and info["setupKey"]
    rejected(owner, **grant, action="allow", key="wrong")
    rejected(owner, **grant, action="allow", key=info["key"], setupKey="wrong")
    assert not request(owner, **grant, action="allow", key=info["key"])[0]["setup"]
    assert request(owner, **grant, action="allow", key=info["key"], setupKey=info["setupKey"])[0]["setup"]
    assert not request(owner, type="power_status")["helper"]["enabled"]
    assert not request(other, type="power_status")["projects"]
    assert request(owner, type="power_project", action="remove", key=info["key"]) == []
    rejected(other, type="power_storage", action="inspect")
    assert request(owner, type="power_storage", action="inspect")["outputs"] == 0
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
        ("Собери сайт на свободном Маке", "project", False, "codex"),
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
        assert messages[-1]["text"] == {"denied":"denied","lookup":"assessed","start":"done","project":"failed"}[mode]
        if mode=="start":
            assert any(m.get("panel",{}).get("key")=="power" for m in messages)
        assert not request(helper,type="power_status")["helper"]["helping"]
    assert len(list(project.glob("riff-power-*/index.json"))) == sum(mode=="start" for _,mode,_,_ in cases)
    assert request(owner,type="power_status")["job"]["phase"] == "assessed"
    assert "result" not in request(owner,type="power_status")["job"]
    usage=request(owner, type="power_storage", action="inspect")
    assert usage["outputs"] > 0 and "snapshot" in usage
    rejected(owner, type="power_storage", action="clear", kind="outputs", snapshot="old")
    cleared=request(owner, type="power_storage", action="clear", kind="outputs", snapshot=usage["snapshot"])
    assert cleared["cleared"] == usage["outputs"]
    assert not list(project.glob("riff-power-*/index.json"))
    assert (project/"a.png").exists() and (project/"riff.compute.json").exists()
    print("Riff Compute · MCP scope, owner consent, read-only assessment, single start and local outputs passed")
