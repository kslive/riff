"""Opt-in cross-Mac test. Use --local for loopback only, or pass trusted SSH
aliases with the same Riff Server build already installed. No user app is opened.
All hosts and clients use throwaway state, projects and offline providers.
"""

import argparse, concurrent.futures, hashlib, json, re, secrets, shlex, socket, subprocess, sys
from pathlib import Path
from contextlib import ExitStack
from mac_discovery import server
from mesh_media import media


def exchange(p, body=None):
    if body is not None:
        p.stdin.write(json.dumps(body) + "\n")
        p.stdin.flush()
    line = p.stdout.readline()
    if not line:
        raise RuntimeError("fleet fixture closed")
    return json.loads(line)


def address(first):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect((first, 48376))
        return s.getsockname()[0]


def start(stack, args):
    binary = Path(args.binary).resolve()
    root = Path(__file__).parent
    fmt = (
        (root.parent / "src/host/artifacts.rs")
        .read_text()
        .split("fn format(")[-1]
        .split("pub fn kind")[0]
    )

    def exts(text):
        return re.findall(r'"([a-z0-9]+)"', text)

    common = dict(
        samples=(root / "file_samples.py").read_text(),
        fixture=(root / "provider_fixture.py").read_text(),
        text=exts(fmt.split('"text/plain"')[0]),
        formats=exts(fmt),
        sha=hashlib.sha256(binary.read_bytes()).hexdigest(),
    )
    if args.local:
        aliases = [None] * args.local
        ips = ["127.0.0.1"] * args.local
    else:
        aliases = [None, *args.aliases]
        ips = [server(alias)["address"].rsplit(":", 1)[0] for alias in args.aliases]
        ips.insert(0, address(ips[0]))
        assert len(set(ips)) == len(ips)
    assert 2 <= len(aliases) <= 8
    nodes = []
    source = (root / "mac_mesh_node.py").read_text()

    def close(p):
        p.stdin.close()
        try:
            p.wait(timeout=12)
        except subprocess.TimeoutExpired:
            p.terminate()
            p.wait(timeout=10)
        assert p.returncode == 0

    for i, alias in enumerate(aliases):
        if alias:
            cmd = [
                "ssh",
                "-T",
                "-oStrictHostKeyChecking=yes",
                "-oBatchMode=yes",
                "-oConnectTimeout=6",
                "-oUpdateHostKeys=no",
                alias,
                "/usr/bin/python3 -u -c " + shlex.quote(source),
            ]
            exe = "~/Library/Application Support/Riff Server/bin/riff-host"
        else:
            cmd = [sys.executable, "-u", "-c", source]
            exe = str(binary)
        p = subprocess.Popen(
            cmd, text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE
        )
        stack.callback(close, p)
        mark = "M" + str(i) + "-" + secrets.token_hex(4)
        setup = dict(
            **common,
            name="Riff QA " + str(i),
            addr=ips[i],
            exe=exe,
            mark=mark,
            count=len(aliases) + int(i == 0 and getattr(args, "native", False)),
            media=media(mark),
            bounds=bool(getattr(args, "bounds", False) and args.local and i == 1),
        )
        p.stdin.write(json.dumps(setup) + "\n")
        p.stdin.flush()
        nodes.append(p)
    info = [exchange(p) for p in nodes]
    for i, p in enumerate(nodes):
        for j, item in enumerate(info):
            if i == j:
                continue
            peer = exchange(p, {"link": item["codes"].pop()})
            assert peer["host"] == item["meta"]["host"]
    if getattr(args, "native", False):
        args.invite = info[0]["codes"].pop()
    assert all(not x["codes"] for x in info)
    print(
        "READY",
        len(nodes),
        "Macs,",
        [len(item["index"]) for item in info],
        "files/Mac, offline test projects",
        file=sys.stderr,
        flush=True,
    )
    return nodes, info


def matrix(nodes, info):
    def one(i):
        result = []
        for j, item in enumerate(info):
            data = dict(
                index=item["index"],
                mark=item["mark"],
                host=item["meta"]["host"] if i != j else None,
            )
            v = exchange(nodes[i], {"verify": data})
            print("PASS", j, "→", i, v, file=sys.stderr, flush=True)
            result.append(v)
        return result

    with concurrent.futures.ThreadPoolExecutor(max_workers=len(nodes)) as pool:
        results = sum(pool.map(one, range(len(nodes))), [])
    print(
        "PASS",
        len(results) - len(nodes),
        "directions plus",
        len(nodes),
        "local reads · SHA-256",
        sum(v["verified"] for v in results),
        "files",
        sum(v["bytes"] for v in results),
        "bytes",
        file=sys.stderr,
        flush=True,
    )


def bridge(nodes, info):
    print(
        json.dumps(
            [
                {
                    "name": item["meta"]["name"],
                    "host": item["meta"]["host"],
                    "mark": item["mark"],
                    "index": item["index"],
                }
                for item in info
            ]
        ),
        flush=True,
    )
    for raw in sys.stdin:
        v = json.loads(raw)
        op = v.get("op")
        if op == "hosts":
            reply = {"data": [info[0]["meta"]]}
        elif op == "peers":
            reply = {"data": []}
        elif op == "ota_check":
            reply = {"data": {"version": "local", "current": 1, "disabled": True}}
        elif op == "call" and v["host"] == info[0]["meta"]["host"]:
            reply = exchange(nodes[0], {"rpc": v["request"]})
        else:
            reply = {"error": "unexpected bridge operation"}
        print(json.dumps(reply), flush=True)


def run():
    parser = argparse.ArgumentParser()
    parser.add_argument("binary")
    parser.add_argument("aliases", nargs="*")
    parser.add_argument("--local", type=int)
    parser.add_argument("--bridge", action="store_true")
    args = parser.parse_args()
    assert bool(args.local) != bool(args.aliases)
    with ExitStack() as stack:
        nodes, info = start(stack, args)
        if args.bridge:
            bridge(nodes, info)
        else:
            matrix(nodes, info)


if __name__ == "__main__":
    run()
