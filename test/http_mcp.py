"""Local-only fixture for the HTTP to stdio MCP bridge. No model or external endpoint."""

import json
import os
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from collections import Counter

binary = Path(sys.argv[1] if len(sys.argv) > 1 else "target/debug/cove").resolve()
calls = Counter()
initialized = threading.Event()


class Endpoint(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, code, body=b"", content="application/json", **extra):
        self.send_response(code)
        self.send_header("Content-Type", content)
        self.send_header("Content-Length", str(len(body)))
        for k, v in extra.items():
            self.send_header(k, v)
        self.end_headers()
        if body:
            self.wfile.write(body)

    def common(self):
        assert self.headers["Authorization"] == "Bearer fixture-local"
        assert self.headers["X-Group"] == "example"
        assert self.headers["X-Action"] == "preview"
        assert self.path == "/mcp"

    def do_DELETE(self):
        self.common()
        assert self.headers["MCP-Session-Id"] == "local-2"
        calls["delete"] += 1
        self.reply(204)

    def do_POST(self):
        self.common()
        item = json.loads(self.rfile.read(int(self.headers["content-length"])))
        method = item.get("method", "")
        calls[method] += 1
        reply = dict(jsonrpc="2.0", id=item.get("id"), result={})
        if method == "initialize":
            assert not self.headers["MCP-Session-Id"]
            initialized.clear()
            reply["result"] = {
                "protocolVersion": "2025-11-25",
                "capabilities": {"tools": {}},
            }
            self.reply(
                200,
                json.dumps(reply).encode(),
                **{"MCP-Session-Id": "local-" + str(calls[method])},
            )
            return
        assert self.headers["MCP-Protocol-Version"] == "2025-11-25"
        assert self.headers["MCP-Session-Id"] == "local-" + str(calls["initialize"])
        if method == "notifications/initialized":
            initialized.set()
            return self.reply(202)
        assert initialized.is_set()
        if method == "tools/list":
            reply["result"] = {"tools": [{"name": "hidden"}, {"name": "peek"}]}
            return self.reply(
                200, json.dumps(reply).encode(), "application/json; charset=utf-8"
            )
        if method == "tools/call":
            name = item["params"]["name"]
            calls[name] += 1
            if name == "expired":
                return self.reply(404, b"private error")
            if name == "redirect":
                return self.reply(307, b"", Location="/other")
            if name == "wrong-id":
                reply["id"] = 999
                return self.reply(200, json.dumps(reply).encode())
            reply["result"] = {"content": [{"type": "text", "text": "готово"}]}
            notify = dict(
                jsonrpc="2.0", method="notifications/progress", params={"progress": 6}
            )
            stream = (
                ": ping\r\n\r\nevent: message\r\ndata: "
                + json.dumps(notify)
                + "\r\n\r\ndata: "
                + json.dumps(reply, ensure_ascii=False)
                + "\n\n"
            ).encode()
            return self.reply(200, stream, "text/event-stream; charset=utf-8")
        raise AssertionError(method)


def run():
    with (
        TemporaryDirectory() as home,
        ThreadingHTTPServer(("127.0.0.1", 0), Endpoint) as server,
    ):
        threading.Thread(target=server.serve_forever, daemon=True).start()
        path = Path(home)
        (path / "isolated").touch()
        endpoint = dict(
            url=f"http://127.0.0.1:{server.server_port}/mcp",
            type="http",
            toolFilter={"include": ["peek", "expired", "redirect", "wrong-id"]},
            http_headers={"X-Group": "example"},
            env_http_headers={"X-Action": "FIXTURE_ACTION"},
            bearer_token_env_var="FIXTURE_MCP",
        )
        bad = [
            dict(url="file:///tmp/no"),
            dict(url="http://example.test/mcp"),
            dict(url="https://name:password@example.test/mcp"),
            dict(url="https://example.test/", headers={"Host": "x"}),
            dict(url="https://example.test/", type="sse"),
        ]
        catalogue = {
            "check": endpoint,
            **{"bad-" + str(i): row for i, row in enumerate(bad)},
        }
        (path / "mcp.json").write_text(json.dumps({"mcpServers": catalogue}))
        env = {
            "HOME": home,
            "COVE_CONFIG_DIR": home,
            "PATH": "/usr/bin:/bin",
            "FIXTURE_ACTION": "preview",
            "FIXTURE_MCP": "fixture-local",
        }
        check = json.loads(subprocess.check_output([binary, "catalog"], env=env))
        assert check["http"] == 1 and check["unavailable"] == len(bad)
        with subprocess.Popen(
            [binary, "attach", "check"],
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        ) as p:

            def send(method, seq=None, **args):
                obj = dict(jsonrpc="2.0", method=method, params=args)
                if seq is not None:
                    obj["id"] = seq
                p.stdin.write(json.dumps(obj) + "\n")
                p.stdin.flush()
                if seq is None:
                    return

                def get():
                    data = p.stdout.readline()
                    assert "fixture-local" not in data and "private error" not in data
                    return json.loads(data)

                answer = get()
                if method == "tools/call" and args.get("name") == "peek":
                    assert answer["method"] == "notifications/progress"
                    answer = get()
                assert answer["id"] == seq
                return answer

            assert (
                send("initialize", 1, protocolVersion="2025-11-25")["result"][
                    "protocolVersion"
                ]
                == "2025-11-25"
            )
            send("notifications/initialized")
            assert send("tools/list", 2)["result"]["tools"][0]["name"] == "peek"
            assert "error" in send("tools/call", "blocked", name="hidden")
            assert calls["hidden"] == 0
            for i, key in enumerate(["expired", "redirect", "wrong-id"]):
                assert "error" in send("tools/call", 3 + i, name=key)
            assert (
                send("tools/call", 8, name="peek")["result"]["content"][0]["text"]
                == "готово"
            )
            p.stdin.close()
            assert p.wait(4) == 0 and not p.stderr.read()
        server.shutdown()
        assert calls["initialize"] == calls["notifications/initialized"] == 2
        assert calls["peek"] == calls["delete"] == calls["expired"] == 1
        print(
            "PASS local Streamable HTTP MCP. JSON, SSE, auth, expiry without duplicate tool call, redirects, request IDs and cleanup"
        )


if __name__ == "__main__":
    run()
