"""Disposable Riff host with two paired clients, mock ACP agents, no provider accounts."""
import base64
import json
import sys
import time
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory


def fixture(driver):
    current = "default"
    for line in sys.stdin:
        msg = json.loads(line)
        p = msg["params"]
        method = msg["method"]
        if method == "initialize":
            result = {"protocolVersion": 1, "agentCapabilities": {"promptCapabilities": {"image": True}}}
        elif method in ("session/new", "session/set_config_option"):
            if method == "session/set_config_option":
                assert driver == "kimi" and p["configId"] == "mode"
                assert p["sessionId"] == "fixture"
                current = p["value"]
            values = ["default", "yolo", "auto"] if driver == "kimi" else ["default"]
            result = {"sessionId": "fixture", "configOptions": [
                {"id": "mode", "category": "mode", "currentValue": current,
                 "options": [{"value": i} for i in values]}
            ]}
        elif method == "session/prompt":
            assert p["sessionId"] == "fixture"
            payload = p["prompt"]
            if len(payload) > 1:
                assert payload[1] == {"type": "image", "mimeType": "image/jpeg", "data": "YWJj"}
            text = payload[0]["text"].splitlines()[-1]
            if driver == "omp" and text in ["read", "other", "ask"]:
                print(json.dumps({"jsonrpc":"2.0","id":208,"method":"session/request_permission","params":{
                    "sessionId":"fixture","toolCall":{"title":"fixture","kind":"other" if text=="other" else "read"},
                    "options":[{"optionId":"forever","kind":"allow_always"},{"optionId":"once","kind":"allow_once"}]
                }}), flush=True)
                answer = json.loads(sys.stdin.readline())["result"]["outcome"]
                assert answer == ({"outcome":"selected","optionId":"once"} if text=="read" else {"outcome":"cancelled"})
            for audience, summary in [(["assistant"], "fixture-internal"), (["user"], "Reviewed "), (["user"], "the screen")]:
                print(json.dumps({"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"fixture","update":{
                    "sessionUpdate":"agent_thought_chunk","content":{"type":"text","text":summary,"annotations":{"audience":audience}}
                }}}),flush=True)
            print(json.dumps({"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"fixture","update":{
                "sessionUpdate":"agent_message_chunk","content":{"type":"text","text":current+"-"+str(len(payload))}
            }}}), flush=True)
            result = {"stopReason": "end_turn"}
        else:
            raise AssertionError(method)
        print(json.dumps({"jsonrpc": "2.0", "id": msg["id"], "result": result}), flush=True)


if __name__ == "__main__" and sys.argv[-1] == "acp":
    fixture(sys.argv[1])
    sys.exit(0)

from network import machine, link
from roundtrip import request, rejected, until


def run():
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        profiles = [{"id": a, "label": a, "tools": a, "argv": [sys.executable, str(Path(__file__).resolve()), a]} for a in ["kimi", "omp"]]
        for enabled in (False, True):
            root = Path(tmp) / ("owner" if enabled else "limited")
            _, env, codes = machine(stack, root, profiles=profiles, extra=["--terminal"] if enabled else [])
            a, _ = link(stack, env, codes[0])
            b, _ = link(stack, env, codes[1])
            exposed = {p["id"]:p.get("permissions") for p in request(a,type="snapshot")["profiles"]}
            if not enabled:
                for d in ("kimi", "omp"):
                    assert exposed[d] == ["ask"]
                    rejected(a,type="turn",id="new",profile=d,text="hi",nonce=d,permissionMode="full-access")
        assert exposed["kimi"] == ["ask","auto","full-access"]
        assert exposed["omp"] == ["ask","full-access"]

        def send(sid, driver, text, mode, expect, decline=False):
            request(a,type="turn",id=sid,profile=driver,text=text,nonce="n"+text,permissionMode=mode,
                    files=[{"name":"Итог.JPEG","body":base64.b64encode(b"abc").decode()}])
            if decline:
                end = time.monotonic()+3
                while True:
                    question = request(b,type="chat",id=sid)["session"].get("permission")
                    if question: break
                    assert time.monotonic()<end
                    time.sleep(.025)
                request(b,type="decision",id=sid,request=question["id"],approve=False)
            if expect is None:
                until(b,sid,"error")
                assert request(b,type="chat",id=sid)["session"]["permissionMode"]=="ask"
            else:
                rows = until(b,sid,"done")
                assert rows[-1]["text"]==expect+"-2"
                assert rows[-1]["thinking"]["summary"] == "Reviewed the screen"
                assert "fixture-internal" not in json.dumps(rows)

        for text, mode, expected in [("first","ask","default"),("second","full-access","auto"),("third","auto","yolo"),("fourth","ask","default")]:
            send("chat-k","kimi",text,mode,expected)
        send("chat-o","omp","first","ask","default")
        send("chat-o","omp","read","full-access","default")
        send("chat-o","omp","other","full-access","default",True)
        send("chat-o","omp","ask","ask","default",True)
        send("chat-old","kimi","old","full-access",None,True)
        print("PASS ACP · two clients, Kimi modes, OMP scoped once, inline JPEG, legacy and limited profiles")


if __name__ == "__main__":
    run()
