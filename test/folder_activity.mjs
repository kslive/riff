// Exercise the sidebar and the incremental snapshot path with synthetic chats.
import assert from 'node:assert/strict'
import { pilot } from './pilot.mjs'
const engine = process.argv[2] || 'webkit'
const mobile = process.env.RIFF_ANDROID === '1'
await pilot(engine, async ({ page, goto, click, a }) => {
  await page.setViewportSize(mobile ? {width:360,height:800} : {width:1150,height:745})
  await goto('dark')
  await page.evaluate((mobile) => {
    if (!mobile) {
      Object.defineProperty(window,'webkit',{configurable:true,value:{messageHandlers:{host:{postMessage(){}},chrome:{postMessage(){}}}}})
      document.body.classList.add('mac-mode')
    } else document.body.classList.add('phone')
    s.leftSize = 201
    closePanel()
    s.popup = ''
    s.search = ''
    s.nav = mobile
    const base = demos[0]
    const main=demoMacs[0], other=demoMacs[1]
    demos.length = 0
    const add=(id,status,extra={})=>demos.push({...base, hostId:main.host, title:'Test '+id, updated:Date.now()-demos.length*60000, id, remote:id, status, questionPending:false, permission:null, failed:false, offer:null, parent:null, nativeWorkers:[], activeCommands:[], ...extra})
    for(let i=0;i<8;i++) add('root'+i,i===7?1:3)
    add('child',3,{nativeWorkers:[{status:1},{status:1}]})
    add('worker',1,{parent:'child'})
    add('wait',0,{parent:'child'})
    add('other',1,{hostId:other.host})
    s.id = demos[0].id
    const folders = [{id:'parent',parent:'',name:'Project with a very long name',icon:'folder',pinned:true},{id:'nested',parent:'parent',name:'Team',icon:'folder'}]
    applyOrg(main,{folders,chats:Object.fromEntries(demos.filter((c)=>!c.parent&&c.hostId===main.host).map((c)=>[c.id,c.id==='child'?'nested':'parent']))})
    applyOrg(other,{folders,chats:{other:'parent'}})
    draw()
  },mobile)
  const parent='lib-fold:0:parent', child='lib-fold:0:nested'
  const signals=(k)=>a(k).locator('.branch-activity')
  assert.equal(await signals(parent).count(),0)
  await click(child)
  assert.equal(await signals(child).locator('.run').count(),1)
  assert.equal(await signals(child).locator('.wait').count(),1)
  assert.equal(await signals(child).textContent(),'')
  await click(parent)
  assert.equal(await a(child).count(),0)
  assert.equal(await signals(parent).textContent(),'2')
  assert.equal(await signals(parent).locator('.wait').count(),1)
  assert.match(await a(parent).getAttribute('aria-label'), /В работе 2.*Ждёт ответа 1/)
  assert.ok(await a(parent).evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  assert.equal(await a(parent).locator(':scope > .icon').count(),2)
  if (process.env.RIFF_FOLDER_SCREEN) await page.locator('#tree:visible').first().screenshot({path:process.env.RIFF_FOLDER_SCREEN})
  await page.evaluate(()=>{
    for(const c of demos) if(c.hostId===demoMacs[0].host) { c.status=3; c.nativeWorkers=[] }
    uiTree.patch($('#tree'),macs().map(macList).join(''))
  })
  assert.equal(await signals(parent).count(),0)
  await page.evaluate(()=>{
    demos[7].status=1
    demos[7].questionPending=true
    uiTree.patch($('#tree'),macs().map(macList).join(''))
  })
  assert.equal(await signals(parent).locator('.run').count(),1)
  assert.equal(await signals(parent).locator('.wait').count(),1)
  await click('fold:0')
  assert.equal(await signals('fold:0').locator('.run').count(),1)
  await click('fold:0')
  assert.equal(await signals('fold:0').count(),0)
  await page.evaluate(()=>changeLanguage('en'))
  assert.match(await a(parent).getAttribute('aria-label'), /Running 1.*Waiting 1/)
  // Two unread replies, including a row beyond the five recent chats.
  // Keep the worker, question and error states independent of the dot.
  await page.evaluate(()=>{
    const p = demoMacs[0]
    p.seenResults = new Map()
    for (const n of [1, 2, 3, 4, 5, 6, 7]) demos[n].completedTurn = 'reply-' + n
    demos[2].permission = {id:'request'}
    demos[3].nativeWorkers = [{status:1}]
    demos[4].failed = true
    demos[5].queued = 1
    draw()
  })
  assert.equal(await signals(parent).locator('.unread-result').count(),1)
  assert.match(await a(parent).getAttribute('aria-label'), /New result 2/)
  await click(parent)
  assert.equal(await a('chat:root6').locator('.unread-result').count(),1)
  assert.equal(await page.locator('.chat-row:visible .unread-result').count(),2)
  // Compare the same row before and after the incremental list update.
  const positions = await page.evaluate(() => {
    const p = demoMacs[0], c = demos[1]
    c.title = 'Длинное название чата для проверки положения индикатора'
    function measure(status) {
      c.status = status
      uiTree.patch($('#tree'), macs().map(macList).join(''))
      const el = $('[data-a="chat:root1"]')
      const title = el.querySelector('.grow').getBoundingClientRect()
      const mark = el.querySelector(status === 1 ? '.run' : '.unread-result')
      const box = mark.getBoundingClientRect(), row = el.getBoundingClientRect()
      return {
        left: title.left, width: title.width, x: box.left + box.width / 2,
        y: box.top - row.top + box.height / 2, last: el.lastElementChild === mark,
        pin: !!el.querySelector('.tiny-pin'), time: !!el.querySelector('.hint'),
      }
    }
    return [false, true].map((pinned) => {
      remember('chats.' + p.host, pinned ? [c.remote] : [])
      return [measure(1), measure(3)]
    })
  })
  console.log(engine, mobile ? 'phone' : 'Mac', 'running → unread', JSON.stringify(positions))
  for (const [running, unread] of positions) {
    assert.ok(unread.last && !unread.time)
    assert.deepEqual(unread, running, 'unread indicator must replace the spinner without moving the title')
  }
  assert.ok(positions[1][1].pin)
  if (!mobile) {
    const row = a('chat:root1')
    await row.hover()
    await a('lib-chat:root1').waitFor()
    assert.equal(await row.locator('.unread-result').isVisible(), false)
    await page.mouse.move(0, 0)
    await row.locator('.unread-result').waitFor()
  }
  await click(parent)
  await page.evaluate(()=>{demoMacs[0].offline=true;draw()})
  assert.equal(await signals(parent).count(),0)
  console.log(engine,mobile?'phone':'Mac','collapsed nested folders, pins, workers, hidden chats, refresh, locale and offline')
})
