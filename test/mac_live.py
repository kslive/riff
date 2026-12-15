from pathlib import Path
import tempfile, sys, subprocess
from contextlib import ExitStack

sys.path.insert(0, str(Path("test").resolve()))
from network import line, link, machine, request
from roundtrip import until
from file_samples import samples
from mesh_media import media
import base64
import json

from mac_harness import build

smoke = """
    guard let invite = readLine(), invite.hasPrefix("cove1/127.0.0.1:") else { exit(8) }
    guard window.styleMask.contains(.fullSizeContentView),window.titleVisibility == .hidden,window.titlebarAppearsTransparent,
       window.frame.height == web.bounds.height,let close=window.standardWindowButton(.closeButton) else { exit(9) }
    let buttons=close.convert(close.bounds,to:web)
    print("Riff window top",web.bounds.height,buttons.midX,buttons.midY)
    showCode("Riff-layout-probe-no-credentials")
    // The sample invite expires when the mock owner timer first fires.
    let renderedQR=sharing.qr
    view.callAsyncJavaScript(
      #\"\"\"
      const waitFor = async (label, check) => {
        for(let i=0;i<60;i++) {
          if(check())return
          await new Promise(resolve=>setTimeout(resolve,70))
        }
        throw new Error('failed at '+label)
      }
      try {
        await waitFor('qr',()=>document.querySelector('.share-qr-space'))
        await new Promise(resolve=>setTimeout(resolve,300))
        await window.coveHostStarted()
        if (!document.querySelector('.intro'))return 'missing first run'
        nativeGo('pair')
        await waitFor('form',()=>document.getElementById('join-code'))
        document.getElementById('join-code').value=invite
        await pairHost()
        await refreshAll()
        await waitFor('machines',()=>ls.peers.length===2 && ls.runs.length===2)
        const r = ls.runs.find(x=>x.remote==='chat-shared')
        switchChat(r.id);draw()
        if(document.querySelector('.sidebar-top').getBoundingClientRect().height>43)return 'large bar'
        await action('menu:settings')
        await waitFor('settings',()=>document.querySelector('.preferences>header .btn'))
        if(document.querySelector('.preferences>header .btn').getBoundingClientRect().left<trafficEnd+5)return 'settings under traffic lights'
        await action('back')
        await loadBody(current())
        await waitFor('message',()=>document.querySelector('.real-thread')?.textContent.includes('ok-first'))
        await action('lib-chat:'+r.id,document.querySelector('[data-chatid]'))
        await waitFor('menu',()=>document.querySelector('[data-a="lib-title"]'))
        await action('lib-title')
        await waitFor('edit',()=>document.getElementById('chat-name'))
        document.getElementById('chat-name').value='Лёша · Android'
        await action('lib-name-save')
        await waitFor('renamed',()=>current().title==='Лёша · Android')
        current().draft='check-alias'
        await sendTurn(current())
        for(let i=0;i<22;i++){
          await refreshAll()
          await loadBody(current())
          if(document.querySelector('.real-thread')?.textContent.includes('ok-check-alias'))break
          await new Promise(resolve=>setTimeout(resolve,80))
        }
        if(!document.querySelector('.real-thread')?.textContent.includes('ok-check-alias'))return 'no ack'
        const others=ls.runs.filter(x=>x.remote==='chat-main' && x.title!=='Лёша · Android')
        if(others.length!==1||!peer().via)return 'crossed identity'
        if(!document.querySelector('.title').textContent.includes('Лёша · Android'))return 'title'
        await waitFor('published',()=>resultList(current()).length>=4)
        const pdf=presentDoc(current(),'D1')
        const image=()=>document.querySelector('#docslot .doc-paper img')
        await waitFor('raster',()=>pdf.pages===2 && image()?.naturalWidth>0)
        const first=image().src
        await action('doc-next:D1')
        await waitFor('page 2',()=>pdf.page===2 && image()?.naturalWidth>0 && image().src!==first)
        const second=image().src
        await action('doc-zoom:D1')
        if(!document.querySelector('#docslot .doc-paper.page-width'))return 'zoom failed'
        presentDoc(current(),'D2')
        await waitFor('markdown',()=>document.querySelector('#docslot article strong') && !pdf.pdf)
        await action('doc-focus:D1')
        await waitFor('restore',()=>pdf.page===2 && image()?.src===second)
        await action('doc-close:D1')
        await waitFor('released',()=>!pdf.pdf && !pdf.blob)
        presentDoc(current(),'D3')
        await waitFor('image',()=>document.querySelector('#docslot img')?.naturalWidth===180)
        presentDoc(current(),'D4')
        await waitFor('Office',()=>document.querySelector('#docslot .doc-sheet td')?.textContent==='native-test')
        const player=()=>document.querySelector('#docslot audio,#docslot video')
        await waitFor('sound file',()=>resultList(current()).length>=5)
        for(const [idx,file] of resultList(current()).entries()){
          const ext=file.path.split('.').pop()
          if(!['wav','mp4','m4v','mov','webm','ogg','m4a','mp3','gif','jpg','webp','jpeg'].includes(ext))continue
          const d=presentDoc(current(),file.id)
          if(['gif','jpg','webp','jpeg'].includes(ext)){
            await waitFor(ext,()=>document.querySelector('#docslot img')?.naturalWidth===192)
            continue
          }
          await waitFor(ext,()=>!!document.querySelector('#docslot .save-agent')||player()?.duration>0)
          if(!player()){
            if(!['ogg','webm'].includes(ext))return 'codec failure '+ext
            continue
          }
          player().muted=true
          if(!player().paused||Math.abs(player().duration-1)>.25)return 'media timing '+ext
          if(ext==='mp4'){
            const original=player()
            if(original.videoWidth!==192||original.videoHeight!==128)return 'video dimensions'
            original.currentTime=.5
            await waitFor('seek',()=>Math.abs(original.currentTime-.5)<.12 && !original.seeking)
            presentDoc(current(),'D2')
            await waitFor('suspend',()=>!player()&&!original.isConnected&&original.paused)
            if(!d.time || Math.abs(d.time-.5)>.12)return 'lost video position'
            await action('doc-focus:'+file.id)
            await waitFor('resume',()=>player()?.readyState>0 && Math.abs(player().currentTime-.5)<.12)
          }
        }
        return 'ok'
      } catch(e) {return e.message?.slice(0,84)}
      \"\"\"#, arguments:["invite":invite,"trafficEnd":window.standardWindowButton(.zoomButton)!.convert(window.standardWindowButton(.zoomButton)!.bounds,to:web).maxX], in:nil, in:.page
    ) { response in
      guard let qr=renderedQR,!qr.isHidden,qr.frame.width>125,self.web.bounds.contains(qr.frame) else {print("QR layout failed",renderedQR?.frame.width ?? -1,String(describing:response).prefix(124));exit(10)}
      print("QR width",qr.frame.width)
      if case .success(let value) = response, let result = value as? String {
          print("WebKit result", result.prefix(84))
          exit(result=="ok" ? 0 : 7)
      } else {
          print("WebKit rejected test")
          exit(6)
      }
    }
"""
with tempfile.TemporaryDirectory() as tmp, ExitStack() as stack:
    root = Path(tmp)
    exe = build(root, Path(sys.argv[1]).parent / "libcove_core.a", smoke, 60)
    primary, env, codes = machine(stack, root / "Hub", True)
    secondary, env2, others = machine(stack, root / "Leaf")
    c, meta = link(stack, env, codes[0])
    leaf, meta2 = link(stack, env2, others[0])
    assert line(primary, "link " + others[1])["host"] == meta2["host"]
    for p, id, profile in [(c, "chat-main", "claude"), (leaf, "chat-shared", "codex")]:
        request(p, type="turn", id=id, profile=profile, text="first", nonce="start1")
        until(p, id, "done")
    fixtures = samples("native-test")
    clips = media("native-test")
    fixtures.update({ext: base64.b64decode(body) for ext, body in clips.items()})
    for ext in ["pdf", "md", "png", "xlsx", "wav", *clips]:
        file = root / "Leaf" / ("Мой отчёт." + ext)
        file.write_bytes(fixtures[ext])
        subprocess.check_output(
            [
                str(Path(sys.argv[1]).resolve()),
                "report",
                "--state",
                file.parent,
                "--run",
                "chat-shared",
                "progress_attach",
                json.dumps({"path": file.name, "title": file.name}),
            ],
            env={**env2, "COVE_PROJECT": str(file.parent)},
            cwd=file.parent,
        )
    child = subprocess.run(
        [exe, "--self-test"],
        input=codes[1] + "\n",
        text=True,
        timeout=65,
        capture_output=True,
        env={**env, "TMPDIR": str(root)},
    )
    print(child.stdout.replace(codes[1], "<temporary>")[:310], flush=True)
    if child.returncode:
        print("Harness exit", child.returncode)
        sys.exit(1)
    assert until(leaf, "chat-shared", "done")[-1]["text"] == "ok-check-alias"
    assert (
        request(leaf, type="snapshot")["organization"]["aliases"]["chat-shared"]
        == "Лёша · Android"
    )
    assert not request(c, type="snapshot")["organization"]["aliases"]
    print(
        "PASS macOS WebKit, actual Cocoa message handlers and Rust C bridge, alias, follow-up, real PDF pages and zoom, Markdown, PNG and XLSX"
    )
