"""Opt-in real Mac LAN test. No grants on user servers, prompts, profiles, or stored user settings.

Independently verify expected endpoints through already trusted SSH aliases.
Then run a disposable server (no agent or terminal) with a single identity
across a disconnect and a changed port, observed through the live FFI.
"""

import argparse
import json
from pathlib import Path
import secrets
import subprocess
from tempfile import TemporaryDirectory
import time

from mac_discovery import Client, server


def peer_map(peers):
    return {p["address"]: p["host"] for p in peers if p.get("server") and p.get("host")}


def wait_for(check, seconds=12):
    start = time.monotonic()
    while time.monotonic() - start < seconds:
        if result := check():
            return result, round((time.monotonic() - start) * 1000)
        time.sleep(0.025)
    raise TimeoutError(check.__name__)


def restart(client, exe):
    with TemporaryDirectory() as tmp:
        base = Path(tmp).resolve()
        name = "Riff-check-" + secrets.token_hex(4)
        state = base / "state"
        env = dict(HOME=str(base), PATH="/usr/bin:/bin", COVE_CONFIG_DIR=str(base))

        def peers():
            return [p for p in client.send(op="peers") if p["name"] == name]

        previous = None
        for i in range(2):
            process = subprocess.Popen(
                [
                    exe,
                    "host",
                    "--service",
                    "--state",
                    state,
                    "--project",
                    base,
                    "--bind",
                    "lan:0",
                    "--name",
                    name,
                ],
                env=env,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            try:

                def started():
                    assert process.poll() is None, "test server exited"
                    if not (state / "riff.sock").exists():
                        return None
                    status = subprocess.run(
                        [exe, "status", "--state", state],
                        env=env,
                        capture_output=True,
                        timeout=3,
                    )
                    return json.loads(status.stdout) if not status.returncode else None

                status, _ = wait_for(started)
                assert (
                    not status["pending"]
                    and status["paired"] == i
                    and not status["profiles"]
                )
                address = status["address"]

                def resolved():
                    rows = peers()
                    return len(rows) == 1 and peer_map(rows).get(address)

                host, elapsed = wait_for(resolved)
                if previous:
                    assert previous[0] == host and previous[1] != address, (
                        "identity or endpoint"
                    )

                    # A stale socket can fail once. Only retry an idempotent read.
                    def reconnected():
                        try:
                            return client.rpc(host, type="snapshot", simulators=False)
                        except RuntimeError:
                            return None

                    data, retry_ms = wait_for(reconnected, 5)
                    assert data["revision"] == previous[2] and not data["runs"]
                    client.disconnect(host)
                    assert started()["paired"] == 0
                    print(
                        "Authenticated on new endpoint with original grant in",
                        retry_ms,
                        "ms",
                    )
                else:
                    invite = subprocess.check_output(
                        [exe, "invite", "--state", state], env=env, text=True, timeout=4
                    ).strip()
                    meta = client.send(op="join", code=invite)
                    assert meta["host"] == host
                    assert started()["paired"] == 1
                    data = client.rpc(host, type="snapshot", simulators=False)
                    assert data["revision"] and not data["runs"]
                previous = (host, address, data["revision"])
                print("Published" if not i else "Same key at new port", elapsed, "ms")
            finally:
                if process.poll() is None:
                    process.terminate()
                out, err = process.communicate(timeout=6)
                assert not out and b"cove1/" not in err

            def gone():
                return not peers()

            _, elapsed = wait_for(gone)
            print("Removed", elapsed, "ms")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("binary", type=Path)
    parser.add_argument("library", type=Path)
    parser.add_argument("hosts", nargs="*")
    parser.add_argument("--rounds", type=int, default=10)
    args = parser.parse_args()
    client = Client(args.library)
    exe = args.binary.resolve()
    assert not client.send(op="hosts")
    if args.hosts:
        addresses = {server(a)["address"] for a in args.hosts}
        assert len(addresses) == len(args.hosts)

        def all_servers():
            contents = peer_map(client.send(op="peers"))
            if addresses.issubset(contents):
                return {addr: contents[addr] for addr in addresses}

        expected, elapsed = wait_for(all_servers)
        assert len(set(expected.values())) == len(addresses)
        print(
            "Initial UI bridge discovery of", len(expected), "servers in", elapsed, "ms"
        )
        for i in range(args.rounds):
            rows = peer_map(
                json.loads(subprocess.check_output([exe, "peers"], timeout=6))
            )
            assert expected.items() <= rows.items(), (
                "incomplete cold scan",
                i + 1,
                len(expected.items() & rows.items()),
            )
            assert expected == all_servers(), ("live browser changed", i + 1)
            print("Fresh CLI", i + 1, "matched all", len(expected))
    restart(client, exe)
    assert not client.send(op="hosts")
    print("ok, zero client grants")


if __name__ == "__main__":
    main()
