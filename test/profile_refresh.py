"""An existing chat must see the same saved profiles at lookup and dispatch."""
import time
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from network import machine, link
from roundtrip import request, until


with ExitStack() as stack:
    root = Path(stack.enter_context(TemporaryDirectory())).resolve()
    _, env, codes = machine(stack, root)
    a, b = [link(stack, env, c)[0] for c in codes]
    for phase in ("profile-added", "profile-removed"):
        sid = "chat-" + phase
        request(a, type="turn", id=sid, profile="codex", text=phase, nonce=phase, delegate=True)
        for _ in range(160):
            if (root / phase).exists():
                break
            time.sleep(0.025)
        assert (root / phase).exists(), "coordinator did not start"
        if phase == "profile-added":
            profiles = request(b, type="profile_save", tools="codex", base="codex",
                               separate=True, model="demo/codex", label="Codex 2")
            pid = next(p["id"] for p in profiles if p.get("separate"))
        else:
            request(b, type="profile_remove", id=pid)
        (root / (phase + ".go")).write_text(pid)
        result = until(a, sid, "done")[-1]["text"]
        assert result == "checked-" + phase, result
        print("PASS", phase, "while the coordinator is running")
