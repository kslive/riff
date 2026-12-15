"""Opt-in UI test. Keychain-free client with a strict read-only RPC allowlist.
Only pair through the product via discovered peers checked against independently
queried SSH addresses. Release any temporary server grants, even on UI failure.
"""

import json
import sys
from pathlib import Path
from mac_discovery import Client, server


def info(folder, alias):
    record = json.loads((folder / f"inventory-{alias}.json").read_text())
    tools = set(record["servers"])
    for item in record["scoped"]:
        tools.update(item["names"])
    return {"agents": sorted(set(record["agents"]) - {"shell"}), "mcp": sorted(tools)}


def run():
    lib, folder, *aliases = sys.argv[1:]
    client = Client(lib)
    assert not client.send(op="hosts")
    before = {name: server(name) for name in aliases}
    approved = {v["address"]: k for k, v in before.items()}
    assert len(approved) == len(aliases) and aliases
    assert all(not x["pending"] and not x["busy"] for x in before.values())
    print(
        json.dumps({addr: info(Path(folder), name) for addr, name in approved.items()}),
        flush=True,
    )
    paired = set()

    def call(command):
        if command["op"] in ("hosts", "peers"):
            return client.send(**command)
        if command["op"] == "join_server":
            address = command["address"]
            assert address in approved and command["host"] not in paired
            assert server(approved[address])["address"] == address
            peer = client.send(**command)
            paired.add(peer["host"])
            assert peer["host"] == command["host"]
            return peer
        if command["op"] == "call":
            assert command["host"] in paired
            assert command["request"]["type"] == "snapshot"
            assert command["request"]["simulators"] is False
            return client.send(**command)
        if command["op"].startswith("ota_"):
            return None
        raise AssertionError("Unexpected action")

    failures = []
    try:
        for line in sys.stdin:
            command = json.loads(line)
            try:
                reply = {"data": call(command)}
            except Exception as exc:
                failures.append(
                    (
                        command["op"],
                        command.get("request", {}).get("type"),
                        type(exc).__name__,
                    )
                )
                reply = {"error": "Unexpected UI request"}
            print(json.dumps(reply), flush=True)
    finally:
        for host in paired:
            try:
                client.disconnect(host)
            except Exception as exc:
                failures.append(("cleanup", type(exc).__name__))
        for name, old in before.items():
            current = server(name)
            assert all(old[field] == current[field] for field in ("paired", "pending"))
        assert not client.send(op="hosts")
        print(
            "Temporary connections revoked, original grant counts intact",
            file=sys.stderr,
        )
    assert not failures, failures[:4]


if __name__ == "__main__":
    run()
