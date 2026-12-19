"""Temporary fixture on an explicitly selected Mac. Protocol on stdin/stdout only."""

import base64, hashlib, json, sys, time, tempfile, subprocess
from contextlib import ExitStack
from pathlib import Path


def emit(value):
    print(json.dumps(value), flush=True)


def call(proc, value):
    raw = value if isinstance(value, str) else json.dumps(value)
    proc.stdin.write(raw + "\n")
    proc.stdin.flush()
    reply = json.loads(proc.stdout.readline())
    if isinstance(reply, dict) and "error" in reply:
        raise ValueError(reply["error"])
    return reply


def launch(stack, exe, base, env, *args):
    p = subprocess.Popen(
        [exe, *args],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
        env=env,
        cwd=base,
    )

    def end():
        p.stdin.close()
        try:
            p.wait(timeout=6)
        except subprocess.TimeoutExpired:
            p.terminate()
            p.wait(timeout=6)

    stack.callback(end)
    return p


def files(setup):
    module = {"__name__": "file_samples"}
    exec(setup["samples"], module)
    mark = setup["mark"]
    data = module["samples"](mark)
    data.update({ext: base64.b64decode(v) for ext, v in setup["media"].items()})
    for ext in setup["text"]:
        data.setdefault(ext, (mark + "\n").encode())
    data["htm"] = data["html"]
    data["apk"] = module["bundle"]({"assets/report.txt": mark})
    if "jpg" in data:
        for ext in ("pages", "numbers"):
            data[ext] = module["bundle"]({"preview.jpg": data["jpg"]})
    if setup["media"]:
        assert set(data) == set(setup["formats"])
    return data


def prepare(setup, exe, base, env, client):
    chat = "chat-same"

    def report(tool, **args):
        return json.loads(
            subprocess.check_output(
                [exe, "report", "--state", base, "--run", chat, tool, json.dumps(args)],
                env={**env, "COVE_PROJECT": str(base)},
                cwd=base,
                timeout=20,
                stderr=subprocess.PIPE,
            )
        )

    # Create a real persisted chat with an offline provider, using the exact same
    # run id, document names and refs on all hosts. Test contents differ per Mac.
    call(
        client,
        dict(type="turn", id=chat, profile="codex", text="first", nonce="initial"),
    )
    for _ in range(160):
        status = call(client, dict(type="chat", id=chat))["session"]["status"]
        if status == "done":
            break
        if status == "failed":
            raise RuntimeError("offline provider failed")
        time.sleep(0.08)
    assert status == "done"
    index = {}

    def publish(name, content, present):
        path = base / name
        path.write_bytes(content)
        report("progress_attach", title=name, path=name, present=present)
        path.write_bytes(b"Changed after publication.")
        ref = "D" + str(len(index) + 1)
        index[ref] = [name, hashlib.sha256(content).hexdigest(), len(content)]

    for ext, data in files(setup).items():
        publish("Результат 1." + ext, data, ext in ("md", "html"))
    publish("Результат 1.md", ("## Другая версия " + setup["mark"]).encode(), False)
    # Force multiple reads and cross UTF-8 boundaries, with no incompletely
    # published files or references to a user's home directory.
    publish("Большой файл.txt", (setup["mark"] + " 🌙\n").encode() * 140000, False)
    if setup.get("bounds"):
        # The ordinary media suite fills the first plan. A second plan must
        # preserve every earlier reference and assign a fresh one.
        if len(index) == 64:
            try:
                report("progress_attach", title="extra", path="Большой файл.txt")
            except subprocess.CalledProcessError as error:
                assert b"attachment limit" in error.stderr
            else:
                raise AssertionError("65 files in one plan were accepted")
        report("progress_report", step=3, note="Проверены файлы")
        report("progress_finish", note="Первая часть")
        report("progress_start", title="Размер файла", total=1, steps=["Сверить размер"], minutes=[2])
        # The second disposable Mac routes through the first, even on loopback.
        # Keep each text page identifiable, including the final one.
        limit = 128 * 1024 * 1024
        marker = (setup["mark"] + " 🌙\n").encode()
        block = (marker * (32768 // len(marker))).ljust(32768, b" ")
        publish("Проверка 128 МиБ.txt", block * (limit // len(block)), False)
        with (base / "oversize.txt").open("wb") as stream:
            stream.truncate(limit + 1)
        try:
            report("progress_attach", title="oversize", path="oversize.txt")
        except subprocess.CalledProcessError as error:
            assert b"exceeds 128 MiB" in error.stderr
        else:
            raise AssertionError("128 MiB + 1 was accepted")
    report("progress_report", step=1 if setup.get("bounds") else 3, note="Границы проверены")
    report("progress_finish", note="Проверено")
    return index


def verify(client, item):
    chat = "chat-same"

    def read(**body):
        return call(
            client,
            dict(type="route", host=item["host"], request=body)
            if item.get("host")
            else body,
        )

    snap = read(type="snapshot", simulators=False)
    assert [c["id"] for c in snap["chats"]] == [chat]
    run = next(c for c in snap["runs"] if c["id"] == chat)
    docs = {e["id"]: e for e in run["events"] if e["type"] == "deliverable.add"}
    assert set(docs) == set(item["index"])
    assert [r for r in docs if docs[r].get("present")] == ["D1", "D2"]
    for ref, kind in [("D1", "text"), ("D4", "image")]:
        preview = read(type="preview", ref=ref, id=chat)
        assert preview["kind"] == kind
        if kind == "text":
            assert item["mark"] in preview["text"]
    size = blocks = 0
    for ref, (name, sha, total) in item["index"].items():
        assert docs[ref]["path"] == name
        digest = hashlib.sha256()
        offset = 0
        while True:
            result = read(type="artifact", id=chat, ref=ref, offset=offset)
            assert (
                result["size"] == total
                and result["name"] == name
                and result["offset"] == offset
            )
            data = base64.b64decode(result["body"], validate=True)
            assert data or total == 0
            offset += len(data)
            size += len(data)
            blocks += 1
            digest.update(data)
            if offset >= total:
                break
        assert offset == total and digest.hexdigest() == sha, (ref, name)
    for wrong in [
        dict(id="missing", ref="D1", offset=0),
        dict(id=chat, ref="D1000", offset=0),
        dict(id=chat, ref="D1", offset=9999999),
    ]:
        try:
            read(type="artifact", **wrong)
        except ValueError:
            pass
        else:
            raise AssertionError("invalid result was accessible")
    return {"verified": len(docs), "bytes": size, "blocks": blocks}


def run():
    setup = json.loads(sys.stdin.readline())
    exe = Path(setup["exe"]).expanduser().resolve()
    assert hashlib.sha256(exe.read_bytes()).hexdigest() == setup["sha"]
    with tempfile.TemporaryDirectory(prefix="riff-qa-") as tmp, ExitStack() as stack:
        base = Path(tmp).resolve()
        fixture = base / "provider_fixture.py"
        fixture.write_text(setup["fixture"])
        (base / "mcp.json").write_text(
            json.dumps(
                {
                    "mcpServers": {
                        "fixture": {
                            "command": "/usr/bin/false",
                            "env": {"HEADER": "secret_marker"},
                        }
                    }
                }
            )
        )
        (base / "isolated").touch()
        profiles = [
            dict(
                id="codex",
                label="Codex",
                argv=[sys.executable, str(fixture), "codex"],
                tools="codex",
                model="demo/codex",
                appServer=False,
            ),
            dict(id="shell", label="zsh", argv=["/bin/sh", "-i"]),
        ]
        (base / "profiles.json").write_text(json.dumps(profiles))
        env = dict(
            PATH="/usr/bin:/bin",
            LANG="en_US.UTF-8",
            HOME=str(base),
            COVE_CONFIG_DIR=str(base),
        )
        n = setup["count"]
        host = launch(
            stack,
            exe,
            base,
            env,
            "host",
            "--name",
            setup["name"],
            "--state",
            base,
            "--project",
            base,
            "--profiles",
            base / "profiles.json",
            "--bind",
            setup["addr"] + ":0",
            "--clients",
            str(n),
            "--primary",
            "--json",
            "--control",
        )
        codes = [json.loads(host.stdout.readline())["code"] for _ in range(n)]
        client = launch(stack, exe, base, env, "client")
        meta = call(client, codes.pop())
        index = prepare(setup, exe, base, env, client)
        emit({"meta": meta, "codes": codes, "index": index, "mark": setup["mark"]})
        for raw in sys.stdin:
            cmd = json.loads(raw)
            if "link" in cmd:
                emit(call(host, "link " + cmd["link"]))
            elif "verify" in cmd:
                emit(verify(client, cmd["verify"]))
            elif "rpc" in cmd:
                try:
                    emit({"data": call(client, cmd["rpc"])})
                except ValueError as err:
                    emit({"error": str(err)})
            else:
                raise ValueError("unrecognized command")


if __name__ == "__main__":
    run()
