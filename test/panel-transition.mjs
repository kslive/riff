// Wait for the child document as a slow WebView would. A painted panel may
// replace the loading view, but a bare sheet must never cover the chat.
import { pilot } from './pilot.mjs'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const engine = process.argv[2] || 'webkit'
const old = process.env.RIFF_BASELINE
const snaps = process.env.RIFF_TEST_CAPTURE
await pilot(engine, async ({page, goto, click}) => {
  // Install ahead of the shell. On Chromium, listeners on Window can
  // otherwise receive the event before a later capture listener.
  await page.addInitScript(() => {
    if (window !== window.top) return
    window.addEventListener('message',e=>{
      if (e.data?.covePanel !== 1 || e.data.op !== 'painted' || !window.holdPanel) return
      e.stopImmediatePropagation()
      window.didHoldPanel = true
      if (window.holdPanel === 'drop') return
      const {source,data} = e
      setTimeout(()=>window.dispatchEvent(new MessageEvent('message',{source,data})),600)
    },true)
  })
  if (old) await page.route('**/demo*',async(route)=>route.fulfill({ contentType:'text/html',body:await readFile(old) }))
  for (const phone of [true,false]) {
    const tag = engine + (phone ? '-phone' : '-mac')
    const picture = async (label) => {
      if (snaps) await page.screenshot({path:snaps+'/'+tag+'-'+label+'.png'})
    }
    await page.setViewportSize(phone ? {width:390,height:820} : {width:1240,height:840})
    await goto('dark')
    await page.evaluate(() => {
      closePanel()
      s.nav = false
      s.popup = ''
      const c = current()
      const at = Date.now()
      c.recentWorkers = Array.from({length: 16}, (_,i) => ({
        title:'Сверка экрана '+(i+1),at:at-i*60000,provider:'Claude',model:'sonnet',outcome:'completed',
      }))
      c.nativeWorkers = []
      draw()
    })
    await click('menu:workers')
    const menu=page.locator('.menu-workers')
    await menu.waitFor()
    const offset=await menu.evaluate(el => {
      el.scrollTop=el.scrollHeight
      return el.scrollTop
    })
    assert(offset>0)
    const gaps=await page.evaluate(async () => {
      const gaps=[]
      for(let i=0;i<5;i++){
        await new Promise(resolve=>setTimeout(resolve,i===1?1010:45))
        const c = current()
        if (i===1) c.nativeWorkers=[{native:true,status:1,provider:'Claude',model:'opus',title:'Проверка экрана',note:'Приложение'}]
        if (i===2) c.nativeWorkers[0].note='Проверяю переход при изменении границ окна приложения и раскрытии вложений.'
        if (i===3) c.nativeWorkers=[]
        if (i===4) draw()
        else refreshWorkers(c)
        await new Promise(requestAnimationFrame)
        const box=document.querySelector('.menu-workers')
        gaps.push(box.scrollHeight-box.scrollTop-box.clientHeight)
      }
      return gaps
    })
    console.log(tag,'bottom gap px',gaps)
    await picture('bottom')
    if (!old) {
      const shifts=await page.evaluate(() => {
        const box = document.querySelector('.menu-workers')
        box.scrollTop = Math.round((box.scrollHeight - box.clientHeight) / 2)
        const anchor = [...box.querySelectorAll('[data-worker]')].find(row => row.offsetTop > box.scrollTop)
        const title = anchor.dataset.worker
        const first = anchor.offsetTop - box.scrollTop
        const shifts = []
        for (let i=0;i<5;i++) {
          const chat = current()
          chat.nativeWorkers = i % 2 ? [] : [{status:1,provider:'Claude',title:'Проверяю новый экран'}]
          refreshWorkers(chat)
          positionPopup()
          const now=[...document.querySelectorAll('[data-worker]')].find(r=>r.dataset.worker===title)
          shifts.push(now.offsetTop - now.closest('.menu-workers').scrollTop - first)
        }
        return shifts
      })
      console.log(tag,'anchor shift px',shifts)
      assert(shifts.every(v=>Math.abs(v)<=2))
    }
    if(!old) assert(gaps.every(x=>Math.abs(x)<=2))
    await page.evaluate(()=>{
      s.popup=''
      overlay()
      s.dark=true
      const node=document.getElementById('plugslot')
      node.replaceChildren()
      frameKind=panelSignature=''
      frameLoaded=false
    })
    for(const kind of ['progress','tasks','progress']){
      const busy = await page.evaluate((kind)=>{
        window.holdPanel=true
        window.didHoldPanel=false
        s.panel=kind
        s.nav=false
        s.full=false
        draw()
        const frame=document.querySelector('#plugslot iframe')
        const pending=document.querySelector('#plugslot .panel-loading')
        return [!!frame,frame?.getAttribute('aria-busy'),getComputedStyle(frame).opacity, !!pending && pending.getBoundingClientRect().height>0, document.getElementById('plugslot').getBoundingClientRect().width]
      },kind)
      console.log(tag,kind,'first frame',busy)
      await page.waitForFunction(()=>window.didHoldPanel)
      await picture(kind+'-loading')
      if(!old)assert(busy[3] || busy[2]==='1')
      await page.evaluate(()=>{window.holdPanel=false})
      await page.locator('#plugslot iframe:not([aria-busy])').waitFor({timeout:5000})
      await picture(kind+'-ready')
      if(!old)assert.equal(await page.locator('#plugslot .panel-loading:visible').count(),0)
    }
    if (!old) {
      // Switch away before "ready", then return while the old frame is
      // parked. An acknowledgement for a different request must not uncover it.
      const cold = await page.evaluate(() => {
        s.panel='tasks'
        draw()
        const frame=document.querySelector('#plugslot iframe')
        const fake = {covePanel:1,op:'painted',theme:'dark',ticket:-1}
        window.dispatchEvent(new MessageEvent('message',{source:frame.contentWindow,data:fake}))
        const covered = frame.inert && !!document.querySelector('.panel-loading')
        closePanel()
        draw()
        return covered && document.getElementById('plugslot').hidden
      })
      assert(cold)
      await page.evaluate(()=>{s.panel='tasks';draw()})
      const ready=page.locator('#plugslot iframe:not([aria-busy])')
      await ready.waitFor({timeout:5000})
      const parked=await page.evaluate(()=>{
        const frame=document.querySelector('#plugslot iframe')
        closePanel()
        draw()
        s.panel='tasks'
        draw()
        return document.querySelector('#plugslot iframe') === frame && !frame.inert
      })
      assert(parked)
      // Withhold the first paint until the watchdog offers a retry.
      await page.evaluate(()=>{
        window.holdPanel='drop'
        s.panel='progress'
        draw()
      })
      await page.locator('#plugslot .panel-retry').waitFor({timeout:12000})
      await page.evaluate(()=>{window.holdPanel=false})
      await click('retry-panel')
      await ready.waitFor({timeout:5000})
      assert.equal(await page.locator('#plugslot .panel-loading').count(),0)
    }
  }
})
