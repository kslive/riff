import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { pilot } from './pilot.mjs'
const engine = process.argv[2] || 'webkit'
const phone = process.env.RIFF_ANDROID === '1'
await pilot(engine, async ({ page, goto }) => {
  await page.addInitScript((phone) => {
    if (window !== window.top) return
    if (phone) window.CoveAndroid = { appearance() {}, send() {} }
    else {
      const noop = { postMessage() {} }
      Object.defineProperty(window, 'webkit', {
        configurable: true,
        value: { messageHandlers: { host: noop, chrome: noop } },
      })
    }
  }, phone)
  await page.setViewportSize({ width: phone ? 390 : 1280, height: 840 })
  const old = process.env.RIFF_BASELINE
  const destination = process.env.RIFF_CAPTURE_PANEL
  if (old) await page.route('**/demo*',async(route) => route.fulfill({ contentType:'text/html',body:await readFile(old) }))
  page.setDefaultTimeout(6000)
  await goto('dark')
  await page.evaluate(() => {
    closePanel()
    const c = current(),
      host = hostOf(c)
    host.local = false
    host.profiles = [{ id: 'codex', label: 'Codex', tools: 'codex', models: ['demo'] }]
    host.snapshot = { assistant: { sessions: [], rooms: [] }, chats: [], runs: [] }
    ls.peers = [host]

    const at = Date.now() - 76000
    const events = [
      { type:'run.start', at, title:'Сверка интерфейса', itemLabel:'Шаг', estimates:'explicit' },
      { type:'ticket.add', at, id:'T01', title:'Проверить сборку', status:'done', estimateMin:2 },
      { type:'ticket.add', at, id:'T02', title:'Сравнить экраны', status:'working', estimateMin:8 },
      { type:'ticket.add', at, id:'T03', title:'Проверить архив', status:'not_started', estimateMin:4 },
    ]
    Object.assign(c,{
      live:true, local:false, agentChat:true, remote:'chat-test', title:'Riff', status:1,
      progressStatus:1,hasProgress:true,working:true,profile:'codex',offer:null,permission:null,
      question:'',loaded:1,turnRev:1,rev:9,firstPage:1,page:0,archived:0,older:[],draft:'',
      events,updated:at,thinkingSince:Date.now()-4000,
      skills:{version:'1',channel:'mcp',count:24,reads:['exercise-ui']},
      hostProgress:{state:'active',at,recent:[
        {kind:'command',status:'returned',at:at-100},
        {kind:'worker',status:'running',at,ticket:'T02'},
      ]},
      recentWorkers:[{title:'Проверить сборку',at,provider:'Codex',outcome:'completed'}],
      messages:[
        {role:'user',text:'Проверь экраны и сравни с макетом.\nRiff-Skills-Handoff.zip',nonce:'zip01'},
        {role:'assistant',text:'Сборка прошла. Сравниваю экраны с макетом.',thinking:{durationMs:4300,summary:'Сверка экрана с макетом.'}},
      ],
    })
    ls.runs=[c]
    Object.assign(s,{panel:'progress',live:true,popup:'',rightSize:353,left:false,dark:true,full:false,all:false,ask:false})
    refreshAll = () => {}
    draw()
    sendState(true)
  })
  const frame=page.frameLocator('#plugslot iframe')
  const strip=frame.locator('.riff-host-status')
  await frame.locator('.hero-pct').waitFor({state:'attached'})
  const picture=async(label) => {
    if (destination) await page.screenshot({path:destination+'/'+label+'-'+(phone?'phone':'mac')+'.png'})
  }
  if (old) {
    await picture('before')
    return
  }
  await strip.waitFor({state:'visible'})
  const read=async(text) => {
    await strip.filter({hasText:text}).waitFor({state:'visible'})
    assert(await strip.evaluate(el=>el.scrollWidth <= el.clientWidth+1))
  }
  await read('Последнее подтверждение')
  await read('1 мин назад')
  await read('T02')
  await read('exercise-ui')
  await picture('skills')
  const percent=await frame.locator('.hero-pct').innerText()
  const update=async(patch)=>page.evaluate((patch)=>{
    const c=current()
    const host=hostOf(c)
    host.offline=!!patch.offline
    Object.assign(c.hostProgress,patch)
    c.hostProgress.at=Date.now()-100
    c.rev++
    sendState(true)
  },patch)
  await update({offline:true})
  await read('Нет связи')
  await update({offline:false})
  await read('Операции в работе')
  await update({scopeChanged:true})
  await read('Уточнение доставлено')
  await update({state:'cancelled',scopeChanged:false,recent:[]})
  await read('прерваны')
  await update({failedDelivery:true})
  await read('Файл не доставлен')
  await update({failedDelivery:false,state:'ended'})
  await read('Итог не подтверждён')
  assert.equal(await frame.locator('.hero-pct').innerText(),percent)
  if (phone) {
    await page.evaluate(()=>{closePanel(); draw()})
    await picture('skills-chat')
  }
  assert.equal(await page.locator('.sent-file').count(),1)
  assert.equal(await page.locator('.worker-recent').count(),1)
  assert.equal(await page.locator('.thinking-note').count(),1)
  assert.match(await page.locator('.working-note').innerText(),/Думает/)
  await page.locator('details.thinking-note > summary').click()
  assert.match(await page.locator('.thinking-note').innerText(),/Сверка экрана с макетом/)
  await picture('summary-clean')
  if (!old) {
    const notes = page.locator('details.thinking-note')
    const liveNote = notes.nth(1)
    await page.evaluate(() => {
      const c = current()
      c.messages = c.messages.concat(
        {role:'tool', text:'legacy', thinking:{durationMs:10100}},
        {role:'tool', text:'legacy', thinking:{summary:' '}},
      )
      c.thinkingPreview = {summary:'Проверяю файл'}
      draw()
    })
    assert.equal(await page.locator('.thinking-note').count(),2)
    assert.equal(await page.locator('.tool-group').count(),1)
    await liveNote.locator('summary').click()
    await page.evaluate(() => {
      const c=current()
      c.thinkingPreview={summary:'Проверяю файл\nВторой абзац <img src=oops>.'}
      draw()
    })
    assert.match(await liveNote.innerText(),/Второй абзац/)
    assert.equal(await liveNote.locator('img').count(),0)
    await page.evaluate(() => {
      const c=current()
      c.messages=c.messages.concat(
        {role:'tool',text:'git status',thinking:{...c.thinkingPreview,durationMs:3270}},
        {role:'tool',text:'git diff'},
        {role:'assistant',text:'Проверил изменения.'}
      )
      c.thinkingPreview=null
      c.thinkingSince=null
      draw()
    })
    assert.equal(await page.locator('.thinking-note').count(),2)
    assert.equal(await page.locator('.tool-group').count(),2)
    assert.equal(await page.locator('.thinking-note[open]').count(),2)
    assert.match(await liveNote.innerText(),/Второй абзац/)
    await picture('summary-open')
    await liveNote.locator('summary').click()
    assert.equal(await liveNote.locator('div').isVisible(),false)
    await page.evaluate(()=>{
      current().messages=current().messages.slice(0,2)
      draw()
    })
  }
  // Optional signed-host integration. Preserve all host-issued IDs, states
  // and revisions. Only the timestamps move to the test's current clock.
  if (process.env.RIFF_SKILLS_SNAPSHOTS) {
    const snapshots = JSON.parse(await readFile(process.env.RIFF_SKILLS_SNAPSHOTS))
    for (const [i,record] of snapshots.entries()) {
      await page.evaluate(({record,i})=>{
        const c=current()
        const p=hostOf(c)
        p.offline=false
        p.snapshot=record
        const remote=liveChats(p,new Map())[0]
        if (remote.rev!==record.runs[0].rev || !remote.hostProgress || remote.skills.count!==24)
          throw Error('missing host data')
        const {id,remote:serverId,hostId,...fields}=remote
        Object.assign(c,fields,{loaded:remote.turnRev, messages:[],draft:''})
        c.hostProgress.at=Date.now()-50
        Object.assign(s,{panel:'progress',live:true,popup:'',full:false,all:false,ask:false})
        draw()
        sendState(true)
      },{record,i})
      if(i===0) {
        await read('Операции в работе')
        await read('verify-change')
        assert.match(await frame.locator('.hero-pct').innerText(),/^0%/)
      } else if (i===1) {
        await read('Итог не подтверждён')
        assert.match(await frame.locator('.hero-pct').innerText(),/^0%/)
      } else {
        await frame.locator('.hero-pct').filter({hasText:'100%'}).waitFor()
        await strip.waitFor({state:'hidden'})
      }
      await picture('revision-'+record.runs[0].rev)
    }
    console.log('PASS signed host replies → live chat → Progress panel, same run across three revisions')
  }
  console.log('PASS',engine,'receipts, disconnected state, scope, interruption, delivery, no fake progress, thinking, files, recent workers')
})
