// Simulated transport, actual streaming scheduler, long formatted responses.
import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
await pilot(process.argv[2] || 'webkit', async ({ page, goto }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await goto('dark')
  await page.evaluate(() => {
    Object.defineProperty(window, 'webkit', {
      configurable: true,
      value: { messageHandlers: { host: { postMessage() {} }, chrome: { postMessage() {} } } },
    })
    document.body.classList.add('mac-mode')
    closePanel()
    s.popup = ''
    const c = current(),
      p = hostOf(c)
    p.local = true
    p.primary = true
    p.profiles = [{ id: 'codex', label: 'Codex', tools: 'codex', models: ['demo'] }]
    p.snapshot = { assistant: { sessions: [], rooms: [] }, chats: [], runs: [] }
    ls.peers = [p]
    ls.runs = [c]
    Object.assign(c, {
      live: true,
      local: false,
      agentChat: true,
      remote: 'chat-qa',
      working: true,
      status: 1,
      profile: 'codex',
      question: '',
      permission: null,
      cursor: { count: 2 },
      loaded: 1,
      turnRev: 1,
      draft: '',
      messages: [
        { role: 'user', text: 'Проверь код' },
        {
          role: 'assistant',
          text:
            '**Заметка**\n\nПроверка длинного ответа, пользователь читает предыдущую страницу. '.repeat(
              225,
            ) + 'Начало текста',
        },
      ],
    })
    s.live = true
    refreshAll = () => {}
    draw()
    const block = $('.real-thread .agent-text')
    const view = $('.transcript')
    view.scrollTop = Math.floor(view.scrollHeight * 0.35)
    window.source = block.firstElementChild
    window.anchor = view.scrollTop
    window.counts = { starts: [], cost: [], pending: 0, peak: 0, highlight: false }
    window.steps = [
      ' один',
      ' два',
      ' три',
      ' 4',
      ' тыс',
      ' большой',
      ' ещё',
      ' 🥑',
      ' ответ',
      ' заканчивается',
      ' **верно**',
      '\n\n```html\n<img src=x>\n```',
    ]
    window.raw = c.messages[1].text
    const renderNow = liveMessages
    liveMessages = (...args) => {
      const start = performance.now()
      renderNow(...args)
      counts.cost.push(performance.now() - start)
    }
    rpc = async (_, q) => {
      if (q.type !== 'chat') throw Error('Unexpected refresh')
      const i = counts.starts.length
      counts.starts.push(performance.now())
      counts.peak = Math.max(counts.peak, ++counts.pending)
      await new Promise((resolve) => setTimeout(resolve, i === 4 ? 83 : 3))
      counts.pending--
      const more = i < steps.length
      const append = steps[i] || ''
      raw += append
      return {
        skip: 2,
        cursor: { count: 2 },
        append,
        messages: [],
        session: { id: c.remote, rev: i + 2, status: more ? 'working' : 'done' },
      }
    }
    const check = () => {
      if (CSS.highlights?.size > 0) counts.highlight = true
      if (c.working) requestAnimationFrame(check)
    }
    requestAnimationFrame(check)
    streamTick()
  })
  await page.waitForFunction(() => !current().working)
  const metrics = await page.evaluate(() => {
    const { starts, cost, peak, highlight } = counts
    const median = (list) => list.sort((a, b) => a - b)[Math.floor(list.length / 2)]
    const t = starts.slice(1).map((v, i) => v - starts[i])
    return {
      period: median(t),
      peak,
      updates: starts.length,
      cost: median(cost),
      matching: current().messages.at(-1).text === raw,
      md:
        $('.real-thread .agent-text strong:last-child') !== null &&
        $('.real-thread pre code').textContent.includes('<img src=x>') &&
        !$('.real-thread img'),
      stable: source.isConnected && Math.abs($('.transcript').scrollTop - anchor) < 2,
      highlight: !CSS.highlights || highlight,
    }
  })
  assert.ok(
    metrics.period < 130 &&
      metrics.peak === 1 &&
      metrics.updates === 13 &&
      metrics.md &&
      metrics.stable &&
      metrics.matching &&
      metrics.highlight,
    JSON.stringify(metrics),
  )
  await page.waitForTimeout(210)
  assert.equal(await page.evaluate(() => counts.starts.length), 13)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const result = await page.evaluate(async () => {
    const p = assistantMac(),
      id = 'chat-hub-qa',
      room = {
        id,
        rev: 1,
        profile: 'codex',
        status: 'working',
        messages: [{ role: 'assistant', text: 'Черновик' }],
        jobs: [],
      }
    p.snapshot.assistant.rooms = [room]
    s.assistant = true
    draw()
    const first = 'Сейчас проверяю'
    let tick = 0
    rpc = async (_, req) => {
      tick++
      if (tick > 1 && req.cursor?.count !== 1) throw Error('Missing assistant cursor')
      return {
        messages: tick === 1 ? [{ role: 'assistant', text: first }] : [],
        skip: tick > 1 ? 1 : 0,
        cursor: { count: 1 },
        append: tick > 1 ? ' текст' : '',
        session: { id, rev: tick + 1, status: tick === 3 ? 'done' : 'working' },
      }
    }
    for (let i = 0; i < 3; i++) await readAssistantStream(p, room)
    return {
      answer: $('.assistant-feed .agent-text').textContent,
      highlight: CSS.highlights?.size || 0,
      done: streamTarget() == null,
    }
  })
  assert.deepEqual(result, { answer: 'Сейчас проверяю текст текст', highlight: 0, done: true })
  console.log('Stream, simulated RPC and real rendering', metrics)
})
