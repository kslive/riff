"""Opt-in Mac LAN discovery in the native window. No pairing or app settings."""

import argparse
import json
import subprocess
import tempfile
from pathlib import Path
from mac_harness import build
from mac_discovery import server

SMOKE = r'''
    guard let expected = readLine() else { exit(8) }
    view.callAsyncJavaScript(
      #"""
      const start = Date.now()
      await window.coveHostStarted()
      const wanted = JSON.parse(inventory)
      const matched = (root) => wanted.every(({address, name}) => {
        const peer = ls.nearby.find(v => v.server && v.address === address && v.host)
        if (!peer || peer.name !== name) return false
        const buttons = document.querySelectorAll(root+' [data-a="join-server:'+peer.host+'"]')
        return buttons.length===1 && buttons[0].textContent.includes(name) &&
          buttons[0].getBoundingClientRect().height>0 && !buttons[0].disabled
      })
      for (let i=0;i<100 && !matched('.intro');i++) await new Promise(r=>setTimeout(r,50))
      if (!matched('.intro')) return "Missing server in welcome"
      const elapsed=Date.now()-start
      nativeGo('pair')
      for (let i=0;i<50 && !matched('.pair');i++) await new Promise(r=>setTimeout(r,50))
      if (!matched('.pair')) return "Missing server in pairing"
      if (!document.querySelector('[data-pair-hint]')?.textContent.includes('SSH')) return "Missing SSH help"
      if (ls.peers.length || (await bridge({op:'hosts'})).length) return "Unexpected pairing"
      return "PASS native UI "+wanted.length+" servers in "+elapsed+" ms, both menus, no grants"
      """#, arguments:["inventory":expected], in:nil, in:.page
    ) { response in
      guard case .success(let value) = response, let result = value as? String else {
        print("WebKit rejected discovery test")
        exit(6)
      }
      print(result.prefix(160))
      exit(result.hasPrefix("PASS") ? 0 : 7)
    }
'''


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("core", type=Path)
    parser.add_argument("aliases", nargs="+")
    parser.add_argument("--rounds", type=int, default=3)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        exe = build(Path(tmp), args.core, SMOKE, 35)
        saved = [server(a) for a in args.aliases]
        inventory = [
            dict(address=r["address"], name=" ".join(r["name"].split())) for r in saved
        ]
        assert len({r["address"] for r in inventory}) == len(args.aliases)
        for _ in range(args.rounds):
            check = subprocess.run(
                [exe, "--self-test"],
                text=True,
                timeout=44,
                input=json.dumps(inventory) + "\n",
                capture_output=True,
                env={
                    "PATH": "/usr/bin:/bin:/usr/sbin:/sbin",
                    "HOME": tmp,
                    "LANG": "en_US.UTF-8",
                    "TMPDIR": tmp,
                },
            )
            print(check.stdout[:200], flush=True)
            assert check.returncode == 0, ("discovery harness", check.returncode)
        for alias, initial in zip(args.aliases, saved):
            after = server(alias)
            assert (after["paired"], after["pending"]) == (
                initial["paired"],
                initial["pending"],
            )


if __name__ == "__main__":
    main()
