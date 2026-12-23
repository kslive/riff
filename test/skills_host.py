"""Real Riff host, encrypted clients, MCP and disposable local processes.
Optional RIFF_OLD_HOST tests an upgrade without using a personal vault.
"""
import json
import os
import secrets
import subprocess
import sys
import time
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory

MODELS = ["sandbox/new-engine-feb", "sandbox/new-engine-mar"]


def tool(name, /, expect=True, **args):
    msg = {"method": "tools/call", "params": {"name": name, "arguments": args}, "id": 1}
    reply = json.loads(subprocess.check_output([os.environ["COVE_CLI"], "mcp"],
                                               input=json.dumps(msg)+"\n", text=True, timeout=6))
    result = reply["result"]
    assert bool(result["isError"]) != expect, (name, result["content"][0]["text"][:150])
    if expect:
        return json.loads(result["content"][0]["text"])


def emit(**item):
    print(json.dumps(item), flush=True)


def worker():
    # A protocol fixture, not an external account or a model.
    prompt = sys.stdin.read().strip()
    user = prompt.splitlines()[-1]
    emit(type="thread.started", thread_id="11111111-2222-4333-8444-555555555555")
    short = "short"
    if user == "Prepare baseline":
        tool("progress_start", title="Upgrade", total=2, steps=["Read", "Check"], minutes=[2, 4])
        tool("progress_report", note="Read", updates=[dict(id="T01", status="done")])
        short = "baseline"
    elif user == "Continue after restart":
        assert "Riff active task rev" in prompt
        assert tool("progress_read")["step"] == 1
        assert tool("skill_read")["count"] == 24
        assert "instruction" in tool("skill_read", name="continue-task")
        tool("progress_report", note="Verified", updates=[dict(id="T02", status="done")])
        tool("progress_finish", note="Verified")
        short = "resumed"
    elif user == "Fix the layout":
        assert "Riff Skills v1" in prompt and "verify-change" in prompt
        # Two operations with no calls to Progress.
        for i in range(2):
            spec = dict(type="command_execution", id="cmd-"+str(i), command="wc -c example.txt")
            emit(type="item.started", item=spec)
            if i == 1:
                Path("entered").touch()
                limit = time.monotonic() + 100
                while not Path("complete").exists():
                    assert time.monotonic() < limit
                    time.sleep(.025)
            data = subprocess.check_output(["wc", "-c", "example.txt"], text=True)
            emit(type="item.completed", item={**spec,"status":"completed","exit_code":0,
                                              "aggregated_output":data})
        short = "done"
    elif user == "Recover interrupted work":
        assert "Riff active task rev" in prompt and "recover-progress" in prompt
        assert MODELS[1] in sys.argv
        assert "instruction" in tool("skill_read",name="recover-progress")
        state = tool("progress_read")
        assert state["hostFallback"] and state["step"] == 0
        data = dict(title="Verify a result", total=2, steps=["inspect", "deliver"], minutes=[3, 5],
                    eventId="refine", expectedRev=state["rev"])
        fixed = tool("progress_start", **data)
        assert tool("progress_start", **data)["rev"] == fixed["rev"]
        tool("progress_start", False, **{**data,"total":3})
        tool("progress_report", False, expectedRev=state["rev"], note="stale")
        update = dict(note="verified", updates=[dict(id="T01",status="done"),dict(id="T02",status="working")],
                      add=[dict(title="reopen",minutes=2)], eventId="event2")
        tool("progress_report", **update)
        assert tool("progress_report", **update)["total"]==3
        tool("progress_attach", False, path="missing.txt", title="File")
        assert tool("progress_read")["hostProgress"]["failedDelivery"]
        tool("progress_finish", False, note="done")
        Path("missing.txt").write_text("reopened")
        attach = dict(path="missing.txt",title="File",eventId="event3")
        tool("progress_attach", **attach)
        assert tool("progress_attach", **attach)["results"] == 1
        # A lost copy must prevent false delivery even after explicit completion.
        tool("progress_report", note="checked", updates=[
            dict(id="T02",status="done"), dict(id="T03",status="done")])
        snapshot = next(Path(".").glob("snapshot-*-chat-silent-D1"))
        snapshot.unlink()
        tool("progress_finish", False, note="done")
        tool("progress_attach", **{**attach,"eventId":"repair"})
        assert tool("progress_finish", note="done", eventId="finish")["status"]=="done"
        short = "verified"
    elif user == "ну что?":
        assert tool("progress_read")["step"]==0
    emit(type="item.completed",item={"type":"agent_message","text":short})
    emit(type="turn.completed")


def main():
    import network
    from roundtrip import request, until
    profiles = [dict(id="codex", label="Disposable", tools="codex", appServer=False,
                     argv=[sys.executable,str(Path(__file__).resolve()),"stub"],
                     model=MODELS[0],models=MODELS)]
    binary=network.exe
    old=os.getenv("RIFF_OLD_HOST")
    key=secrets.token_bytes(32)
    with TemporaryDirectory() as name:
        base=Path(name).resolve()
        (base/"example.txt").write_text("ok")
        def connect(stack, program):
            _,env,codes=network.machine(stack,base,profiles=profiles,remember=True,
                                        vault_key=key,program=Path(program))
            return [network.link(stack,env,c)[0] for c in codes]
        def turn(client,key,text,nonce,**extra):
            return request(client,type="turn",id=key,profile="codex",text=text,nonce=nonce,**extra)
        snapshots = []
        def capture(client,run):
            chat=next(x for x in request(client,type="snapshot")["chats"] if x["id"]==run["id"])
            snapshots.append(dict(runs=[run],chats=[{k:chat[k] for k in (
                "id","title","agent","model","profile","status","skills","updated","rev",
                "progressStoppedAt","permissionMode") if k in chat}]))
        def run(client,key):
            return next(row for row in request(client,type="snapshot")["runs"] if row["id"]==key)
        try:
            with ExitStack() as stack:
                a,b=connect(stack,old or binary)
                turn(a,"chat-before","Prepare baseline","base")
                assert until(b,"chat-before","done")[-1]["text"]=="baseline"
                before=run(a,"chat-before")
                profile=request(a,type="chat",id="chat-before")["session"]
            with ExitStack() as stack:
                a,b=connect(stack,binary)
                assert run(b,"chat-before")["rev"] == before["rev"]
                turn(b,"chat-before","Continue after restart","upgrade")
                assert until(a,"chat-before","done")[-1]["text"]=="resumed"
                restored=request(a,type="chat",id="chat-before")["session"]
                for field in ("model","profile","permissionMode"):
                    assert profile.get(field)==restored.get(field)
                assert restored["skills"]["discovered"] and restored["skills"]["reads"]==["continue-task"]
                assert run(b,"chat-before")["status"]=="done"
                print("PASS", "upgrade" if old else "restart", before["rev"],run(a,"chat-before")["rev"],"same profile and permissions")
                turn(a,"chat-simple","What is a directory?","simple")
                until(b,"chat-simple","done")
                assert not any(x["id"]=="chat-simple" for x in request(a,type="snapshot")["runs"])
                key_id="chat-silent"
                started=time.monotonic()
                turn(a,key_id,"Fix the layout","first")
                while True:
                    snap=request(b,type="snapshot")
                    live=next((x for x in snap["runs"] if x["id"]==key_id),None)
                    if live and live.get("hostProgress",{}).get("recent",[])[-1:]:
                        break
                    assert time.monotonic()-started<6
                    time.sleep(.02)
                latency=round(1000*(time.monotonic()-started))
                capture(b,live)
                ops=live["hostProgress"]["recent"]
                assert live["hostFallback"] and [o["status"] for o in ops]==["returned","running"]
                assert not any("example.txt" in str(e) for e in live["events"])
                if os.getenv("RIFF_STALE_CASE"):
                    time.sleep(61)
                    assert run(b,key_id)["rev"]==live["rev"]
                (base/"complete").touch()
                assert until(b,key_id,"done")[-1]["text"]=="done"
                ended=run(b,key_id)
                capture(b,ended)
                assert ended["step"]==0 and ended["status"]=="working"
                assert ended["hostProgress"]["state"]=="ended"
                turn(a,key_id,"ну что?","status")
                assert until(b,key_id,"done")[-1]["text"]=="short"
                assert run(a,key_id)["rev"]==ended["rev"]
                turn(b,key_id,"Recover interrupted work","switch",model=MODELS[1])
                assert until(a,key_id,"done")[-1]["text"]=="verified"
                final=run(a,key_id)
                capture(a,final)
                if output:=os.environ.get("RIFF_SKILLS_SNAPSHOTS"):
                    Path(output).write_text(json.dumps(snapshots))
                assert final["status"]=="done" and final["total"]==final["step"]==3
                assert len([e for e in final["events"] if e["type"]=="run.start"])==1
                assert not final.get("writeReceipts")
                assert "reopened" in request(b,type="preview",id=key_id,ref="D2")["text"]
                assert run(b,key_id)["rev"]==final["rev"]
                print("PASS",key_id,"ms",latency,"revisions",live["rev"],ended["rev"],final["rev"],
                      "delivery repaired, duplicate ignored, model switch, status, no false completion")
        finally:
            if (base/"fixture-error").exists():
                print((base/"fixture-error").read_text())


if __name__=="__main__":
    if len(sys.argv)>1 and sys.argv[1]=="stub":
        try:
            worker()
        except BaseException:
            import traceback
            Path("fixture-error").write_text(traceback.format_exc())
            raise
    else:
        main()
