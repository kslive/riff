// Synthetic conversation, real Riff renderer, self-contained diagram.
import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
const engine = process.argv[2] || 'webkit'
await pilot(engine, async ({ page, goto }) => {
  const requests = []
  page.on('request', (req) => {
    if (req.url().includes('invalid.invalid')) requests.push(req.url())
  })
  await page.setViewportSize({ width: 1150, height: 742 })
  await goto('')
  const view = {
    html: '<strong>Распознавание на Маке</strong>',
    css: `nav{display:flex;gap:6px;flex-wrap:wrap}
       button {background:transparent;color:var(--muted);border:0;font-size:12px}
       button[aria-pressed=true]{color:var(--text);background:var(--surface);box-shadow:inset 0 0 0 1px var(--line)}
       .path{display:grid;grid-template-columns:1fr 30px 1fr 30px 1fr;align-items:center;margin:15px 2px;gap:5px;text-align:center}
       .path span{display:grid;justify-items:center;gap:3px;padding:12px 0;border-radius:10px;background:var(--surface);font-size:13px;font-weight:550}
       .path svg{color:var(--accent)}
       .path small{font-weight:435;font-size:11px}
       i{height:1px;background:var(--line)}
       footer{color:var(--muted);padding:0 2px 6px;font-size:12px}
       @media(max-width:440px){.path{grid-template-columns:1fr;gap:2px}.path span{grid-template-columns:28px 1fr 1fr;align-items:center;padding:8px}.path i{display:none}}`,
    script: `
      if(typeof window!=='undefined'||typeof document!=='undefined'||typeof webkit!=='undefined')throw Error('privileged context')
      let offline=false,mode
      fetch('https://invalid.invalid/probe').then(()=>Riff.render('unexpected request'),()=>{offline=true;paint()})
      function paint(){
        if(!offline||!mode)return
        const direct=mode==='voice'
        const step=(title,label,path)=>'<span><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>'+title+'<small>'+label+'</small></span>'
        const a=step('Микрофон','16 кГц','M2 10v4m4-8v12m4-15v18m4-14v10m4-12v14m4-9v4')
        const b=step('TinyASR','На Маке','M7 3h10v4h4v10h-4v4H7v-4H3V7h4V3m2 6v6h6V9Z')
        const c=direct?step('Ассистент','Поручение','M4 5h16v12H9l-5 4zm4 4h8m-8 4h5'):step('Черновик','Текст','m5 15 11-11 4 4L9 19l-5 1Z M14 6l4 4')
        const tab=(v,name)=>'<button data-action="'+v+'" aria-pressed="'+(v===mode)+'">'+name+'</button>'
        Riff.render('<nav>'+tab('draft','Диктовка')+tab('voice','Голосовое поручение')+'</nav><div class="path">'+a+'<i></i>'+b+'<i></i>'+c+'</div><footer>'+(direct?'Ассистент получает текст, звук остаётся на Маке.':'Сначала проверь текст. Его можно изменить перед отправкой.')+'</footer>')
      }
      Riff.onState((v)=>{mode=v||'draft';paint()})
      Riff.onAction(k=>Riff.save(k))
    `,
  }
  await page.evaluate((view) => {
    Object.defineProperty(window, 'webkit', {
      configurable: true,
      value: { messageHandlers: { host: { postMessage() {} }, chrome: { postMessage() {} } } },
    })
    document.body.classList.add('mac-mode')
    s.leftSize = 226
    closePanel()
    s.popup = ''
    const p = hostOf(current()),
      c = current()
    ls.peers = [p]
    ls.runs = [c]
    s.live = true
    p.local = true
    p.snapshot = { panels: [], runs: [] }
    c.title = 'Голосовой ввод'
    c.remote = 'chat-visualtest'
    c.local = false
    c.status = 3
    c.live = true
    c.agentChat = true
    c.permission = null
    c.messages = [
      { role: 'user', text: 'Как распознаётся речь в Riff?' },
      {
        role: 'assistant',
        text: 'Звук обрабатывает TinyASR прямо на Маке. Выбери режим, чтобы посмотреть, куда попадает текст.',
      },
      { role: 'notice', text: 'От голоса к тексту', visual: 'a'.repeat(32) },
    ]
    refreshAll = async () => {}
    loadBody = () => {}
    window.calls = []
    rpc = async (_, msg) => {
      window.calls.push(msg)
      if (!msg.visual) throw Error('Wrong request')
      return view
    }
    draw()
  }, view)
  const frame = page.frameLocator('.visual-canvas iframe')
  await frame.getByText('Черновик', { exact: false }).first().waitFor()
  assert.equal(await page.locator('.chat-visual').count(), 1)
  await frame.getByText('Голосовое поручение').click()
  await frame.locator('footer').filter({ hasText: 'звук остаётся' }).waitFor()
  await page.evaluate(() => {
    for (let i = 0; i < 5; i++) draw()
  })
  await frame.locator('footer').filter({ hasText: 'звук остаётся' }).waitFor()
  assert.equal(await page.evaluate(() => window.calls.length), 1)
  if (process.env.COVE_VISUAL_SHOT) await page.screenshot({ path: process.env.COVE_VISUAL_SHOT })
  await page.evaluate(() => {
    const c = current()
    c.messages.push({ role: 'assistant', text: 'Продолжение\n\n'.repeat(115) })
    liveMessages(c)
    $('.transcript').scrollTop = 99999
  })
  await page.locator('.visual-canvas iframe').waitFor({ state: 'detached' })
  await page.evaluate(() => ($('.transcript').scrollTop = 0))
  await frame.locator('footer').filter({ hasText: 'звук остаётся' }).waitFor()
  assert.equal(await page.evaluate(() => window.calls.length), 2)
  assert.deepEqual(requests, [])
  console.log(
    engine,
    '· blocked network, lazy viewer restored and controls retained without extra requests',
  )
})
