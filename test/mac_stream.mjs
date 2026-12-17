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
  // Build 15 recorded a completed command in the middle of a word. Loading
  // an older page, appending and copying must all present the same answer.
  const interrupted = await page.evaluate(() => {
    const c = current()
    const answer = (text, item) => ({ role: 'assistant', text, item })
    const git = { role: 'tool', text: 'Git', command: 42 }
    const lead = 'Добавил проверку, что обновление обложки не меня'
    const tail = 'ет порядок друзей, а при смене игры старая картинка исчезает.'
    c.older = [answer(lead)]
    c.archived = 1
    c.messages = [git]
    c.status = 1
    liveMessages(c)
    const trace = $('.real-thread details[data-trace]')
    c.messages.push(answer('ет'))
    liveMessages(c)
    const cursor = { count: 2 }
    c.messages = messageDelta(c.messages, cursor, {
      skip: 2,
      append: tail.slice(2),
      messages: [],
    })
    liveMessages(c, true, tail.slice(2))
    const thread = $('.real-thread')
    const visible = () => [...thread.querySelectorAll('.agent-text')].map((e) => e.textContent.trim())
    const live = visible()
    const stable = trace === thread.querySelector('[data-trace="42"]')
    const copied = lastAnswer(c)
    const unchanged = c.older[0].text === lead && c.messages[1].text === tail
    c.status = 3
    c.messages = c.older.concat(c.messages)
    c.archived = 0
    c.older = []
    liveMessages(c)
    const history = visible()
    const list = (ms) =>
      transcriptRows(ms)
        .filter(Boolean)
        .map((m) => m.text)
    const separate = [
      [answer('лог', 0), git, answer('ещё', 2)],
      [answer('Готово.'), git, answer('Теперь проверю.')],
      [answer('лог'), { role: 'user', text: 'да' }, git, answer('ещё')],
      [answer('игра'), git, { role: 'notice', text: 'прервано' }, answer('ет')],
      [answer('игра'), answer('ет')],
      [answer('текст '), git, answer('ответ')],
    ].every((ms) => list(ms).length === ms.length)
    const chain = list([answer('обло'), git, answer('ж'), git, answer('ка'), answer('новая')])
    const parts = list([answer('**готово', 0), git, answer('**.', 0)])
    return { live, history, copied, stable, unchanged, separate, chain, parts }
  })
  const phrase =
    'Добавил проверку, что обновление обложки не меняет порядок друзей, а при смене игры старая картинка исчезает.'
  assert.deepEqual(interrupted, {
    live: [phrase],
    history: [phrase],
    copied: phrase,
    stable: true,
    unchanged: true,
    separate: true,
    chain: ['обложка', 'Git', 'Git', 'новая'],
    parts: ['**готово**.', 'Git'],
  })
  const { x, y, width } = await page.locator('.real-thread').boundingBox()
  await page.screenshot({
    clip: { x, y, width, height: 128 },
    path: 'out/interleaved-' + process.argv[2] + '.png',
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const filtered = await page.evaluate(() => {
    const c = current()
    const marker = '::browser-complete{title="Inspected the page"}'
    const answer = (text, item) => ({ role: 'assistant', text, item })
    c.messages = [{ role: 'user', text: marker }, answer('Ready', 1), answer(marker.slice(0, -2), 2)]
    c.status = 1
    liveMessages(c)
    const suffix = marker.slice(-2)
    c.messages = messageDelta(c.messages, { count: 3 }, { skip: 3, append: suffix, messages: [] })
    liveMessages(c, true, suffix)
    const copy = lastAnswer(c)
    const count = () =>
      [...document.querySelectorAll('.real-thread .agent-text')].map((e) => e.innerText)
    const streamed = count()
    c.messages.push(answer('Before\n' + marker + '\nAfter', 3))
    c.status = 3
    liveMessages(c)
    return {
      copy,
      streamed,
      history: count(),
      raw: c.messages[2].text === marker,
      user: $('.real-thread .bubble').innerText === marker,
    }
  })
  assert.deepEqual(filtered, {
    copy: 'Ready',
    streamed: ['Ready'],
    history: ['Ready', 'Before\nAfter'],
    raw: true,
    user: true,
  })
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
