"""Opt-in Mac fleet test through the same Rust interface as the UI.
No user keychain or settings are loaded. SSH verifies the addresses of intended
machines independently, after the client has finished its own discovery.
"""

import base64, ctypes, json, secrets, subprocess, time, argparse
from pathlib import Path


class Client:
    def __init__(self, path):
        self.lib = ctypes.CDLL(str(Path(path).resolve()))
        self.lib.cove_call.argtypes = [ctypes.c_char_p]
        self.lib.cove_call.restype = ctypes.c_void_p
        self.lib.cove_release.argtypes = [ctypes.c_void_p]
        self.lib.cove_release.restype = None

    def send(self, **body):
        ptr = self.lib.cove_call(json.dumps(body).encode())
        try:
            result = json.loads(ctypes.string_at(ptr))
        finally:
            self.lib.cove_release(ptr)
        if "error" in result:
            raise RuntimeError(result["error"])
        return result["data"]

    def rpc(self, remote, **request):
        return self.send(op="call", host=remote, request=request)

    def discover(self, seconds=6):
        until = time.monotonic() + seconds
        peers = []
        while time.monotonic() < until:
            peers = self.send(op="peers")
            time.sleep(0.25)
        return [v for v in peers if v.get("server") and v.get("host")]

    def disconnect(self, remote):
        assert self.rpc(remote, type="forget") is True
        assert self.send(op="forget", host=remote) is True


def server(alias):
    assert not alias.startswith("-")
    return json.loads(
        subprocess.check_output(
            [
                "/usr/bin/ssh",
                "-T",
                "-oBatchMode=yes",
                "-oStrictHostKeyChecking=yes",
                "-oUpdateHostKeys=no",
                "-oConnectTimeout=6",
                alias,
                '"$HOME/Library/Application Support/Riff Server/bin/riff-host" status',
            ],
            timeout=10,
        )
    )


def shell(client, remote):
    chat = "chat-test-" + secrets.token_hex(7)

    def term(**body):
        return client.rpc(remote, type="terminal", profile="shell", chat=chat, **body)

    try:
        term(
            open=True,
            rows=18,
            cols=80,
            input=" unset HISTFILE; printf 'riff-ok=%s\\n' \"$COVE_RUN\"\n",
            seq=1,
        )
        for _ in range(36):
            if ("riff-ok=" + chat).encode() in base64.b64decode(term()["output"]):
                return
            time.sleep(0.12)
        raise TimeoutError("PTY acknowledgement")
    finally:
        term(close=True)


def inventory(raw):
    agents = {
        v["id"]: len(v.get("models") or [])
        for v in raw["profiles"]
        if v["id"] != "shell"
    }
    assert all("argv" not in p for p in raw["profiles"])
    servers = set(raw["mcp"])
    for row in raw.get("mcpProjects", []):
        servers.update(row["names"])
    return agents, servers


def verify(client, alias, peer, folder):
    remote = peer["host"]
    meta = client.send(op="join_server", host=remote, address=peer["address"])
    try:
        assert meta["host"] == remote
        found = client.rpc(remote, type="snapshot", simulators=False)
        agents, servers = inventory(found)
        print(
            alias,
            "agents",
            len(agents),
            agents,
            "MCP",
            len(servers - {"Riff"}),
            "restricted",
            len(found.get("mcpRestricted", [])),
            flush=True,
        )
        assert not found["simulators"]
        if folder:
            original = json.loads(
                (folder / ("inventory-" + alias + ".json")).read_text()
            )
            expected = set(original["servers"])
            for item in original["scoped"]:
                expected.update(item["names"])
            assert set(agents) == set(original["agents"]) - {"shell"}, (
                "profile list changed"
            )
            assert expected == servers, "MCP list changed"
        assert all(agents.values()), "model list empty"
        shell(client, remote)
        print(alias, "PASS shell matched its own session", flush=True)
    finally:
        client.disconnect(remote)


def run():
    parser = argparse.ArgumentParser()
    parser.add_argument("library")
    parser.add_argument("aliases", nargs="+")
    parser.add_argument("--compare", type=Path)
    parser.add_argument("--list-only", action="store_true")
    args = parser.parse_args()
    client = Client(args.library)
    assert not client.send(op="hosts")
    peers = client.discover()
    print("New client found", len(peers), "server(s)", flush=True)
    errors = []
    for alias in args.aliases:
        before = server(alias)
        try:
            match = [v for v in peers if v["address"] == before["address"]]
            assert len(match) == 1, "missing or duplicate service"
            print(
                alias, "found", match[0]["name"], "build", before["build"], flush=True
            )
            if args.list_only:
                continue
            assert not before["pending"] and not before["busy"], (
                "pending invitation or busy"
            )
            verify(client, alias, match[0], args.compare)
        except Exception as e:
            errors.append((alias, type(e).__name__, str(e)[:150]))
        finally:
            after = server(alias)
            assert (
                after["paired"] == before["paired"]
                and after["pending"] == before["pending"]
            ), "grant cleanup"
    assert not client.send(op="hosts")
    if errors:
        raise RuntimeError(errors)
    print(
        "PASS clean discovery without saving client state or changing server grants",
        flush=True,
    )


if __name__ == "__main__":
    run()
