"""Launch a real background host twice. No external tools, credentials or user files."""

from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
import stat, time, os, json, subprocess
from network import link, line
from roundtrip import request, rejected, exe, config, until

with TemporaryDirectory() as tmp, ExitStack() as stack:
    root = Path(tmp).resolve()
    env = dict(
        HOME=str(root),
        PATH="/usr/bin:/bin",
        LANG="en_US.UTF-8",
        COVE_CONFIG_DIR=str(root),
    )
    config(root)
    state = root / "state"
    args = [
        exe,
        "host",
        "--service",
        "--state",
        state,
        "--project",
        root,
        "--profiles",
        root / "profiles.json",
        "--bind",
        "127.0.0.1:0",
    ]

    def control(op):
        return subprocess.check_output(
            [exe, op, "--state", state],
            env=env,
            text=True,
            timeout=5,
            stderr=subprocess.PIPE,
        ).strip()

    def status():
        data = json.loads(control("status"))
        assert "cove1" not in str(data) and set(data) == {
            "server",
            "build",
            "name",
            "busy",
            "address",
            "paired",
            "pending",
            "profiles",
        }
        return data

    def start():
        process = subprocess.Popen(
            args,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=env,
        )

        def stop():
            if process.poll() is None:
                process.terminate()
            out, err = process.communicate(timeout=6)
            assert not out and b"cove1/" not in err

        stack.callback(stop)
        for _ in range(120):
            if process.poll() is not None:
                raise RuntimeError(process.stderr.read()[:512])
            if (state / "riff.sock").exists():
                try:
                    return stop, status()
                except subprocess.CalledProcessError:
                    pass
            time.sleep(0.025)
        raise TimeoutError("service start")

    def invalid(extra=()):
        p = subprocess.run(
            [*args, *extra],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            timeout=5,
            env=env,
        )
        assert p.returncode != 0 and not p.stdout

    for extra in (["--json"], ["--primary"], ["--clients", "2"], ["--remember"]):
        invalid(extra)
    stop, meta = start()
    assert (
        meta["server"] == "Riff"
        and meta["profiles"] == 4
        and not meta["pending"]
        and not meta["paired"]
    )
    for path, bits in [
        (state, 0o700),
        (state / "owner.key", 0o600),
        (state / "riff.sock", 0o600),
    ]:
        assert stat.S_IMODE(path.stat().st_mode) == bits
    assert (state / "owner.key").stat().st_size == 32
    invalid()
    assert not status()["pending"]
    print("PASS private key, owner-only socket, no startup invites or competing host")
    if os.uname().sysname == "Darwin":
        assert not json.loads(control("power-status"))["enabled"]
        assert json.loads(control("power-on"))["enabled"]
    old = control("invite")
    code = control("invite")
    assert old != code and status()["pending"]

    def denied(invitation):
        p = subprocess.run(
            [exe, "client"],
            env=env,
            input=(invitation + "\n").encode(),
            timeout=6,
            capture_output=True,
        )
        assert p.returncode and not p.stdout

    denied(old)
    client, m = link(stack, env, code)
    denied(code)
    assert status()["paired"] == 1 and not status()["pending"]
    rejected(client, type="power_permission", enabled=False)
    for op in ("invite", "status", "prepare_update", "revoke", "power-on", "power-off"):
        rejected(client, type=op)
    request(
        client,
        type="turn",
        id="chat-service",
        profile="omp",
        text="prior-message",
        nonce="N1",
    )
    assert until(client, "chat-service", "done")[-1]["text"] == "ok-prior-message"
    request(client, type="turn", id="chat-busy", profile="omp", text="slow", nonce="N2")
    assert status()["busy"] and not json.loads(control("prepare_update"))["ready"]
    request(client, type="stop", id="chat-busy")
    for _ in range(140):
        if not status()["busy"]:
            break
        time.sleep(0.04)
    assert json.loads(control("prepare_update"))["ready"]
    rejected(client, type="snapshot")
    control("cancel_update")
    request(client, type="snapshot")
    print(
        "PASS one-use replacement, no network control, running work blocks service replacement"
    )
    stop()
    args[-1] = meta["address"]
    stop, restarted = start()
    assert restarted["paired"] == 1 and not restarted["pending"]
    if os.uname().sysname == "Darwin":
        assert json.loads(control("power-status"))["enabled"]
        assert not json.loads(control("power-off"))["enabled"]
        assert not json.loads(control("power-status"))["enabled"]
        print("PASS local Compute policy defaults off, persists and can be revoked")
    reply = line(client, json.dumps(dict(type="snapshot")))
    if reply.get("error"):
        reply = request(client, type="snapshot")
    assert reply["chats"]
    assert (
        request(client, type="chat", id="chat-service")["messages"][-1]["text"]
        == "ok-prior-message"
    )
    control("revoke")
    rejected(client, type="snapshot")
    assert not status()["paired"]
    stop()
    print(
        "PASS same identity and encrypted session on restart, explicit local revocation"
    )
    (state / "owner.key").chmod(0o644)
    invalid()
    (state / "owner.key").chmod(0o600)
    key = state / "owner.key"
    key.rename(root / "key")
    invalid()
    assert not key.exists()
    key.symlink_to(root / "key")
    invalid()
    print(
        "PASS reject unreadable, missing or linked keys without replacing the existing identity"
    )
