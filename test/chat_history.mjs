// Delayed pre-v17 replies, rotation during loading, and view state. The live
// suites separately exercise the current protocol through a routed Mac.
import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
const engine = process.argv[2] || 'webkit'
await pilot(engine, async ({ page, goto, click }) => {
  await goto('dark')
  await page.evaluate(() => {
    closePanel()
    s.popup = ''
    const c = current()
    const host = hostOf(c)
    host.local = false
    host.profiles = [{ id: 'codex', label: 'Codex', tools: 'codex', models: ['demo'] }]
    host.snapshot = { assistant: { sessions: [], rooms: [] }, chats: [], runs: [] }
    ls.peers = [host]
    const row = (i) => ({ role: i % 20 === 0 ? 'user' : 'assistant', text: 'Сообщение ' + i, item: i })
    const batch = (start, n) => Array.from({ length: n }, (_, i) => row(i + start))
    Object.assign(c, {
      live: true,
      local: false,
      agentChat: true,
      remote: 'chat-current',
      status: 3,
      working: false,
      profile: 'codex',
      offer: null,
      permission: null,
      question: '',
      loaded: 1,
      turnRev: 1,
      firstPage: 1,
      page: 9,
      archived: 180,
      older: [],
      messages: batch(180, 56),
      draft: '',
    })
    const other = {
      ...c,
      id: c.id + '-other',
      remote: 'chat-second',
      page: 0,
      archived: 0,
      messages: batch(500, 3),
    }
    ls.runs = [c, other]
    s.live = true
    refreshAll = () => {}
    window.qa = { ids: [c.id, other.id], batch, calls: [], hold: null }
    rpc = async (p, q) => {
      if (p !== host || q.type !== 'chat' || !q.history || q.id !== c.remote) throw Error()
      qa.calls.push(q.page)
      if (q.page === 9) await new Promise((ok) => (qa.hold = ok))
      return { page: q.page, messages: batch((q.page - 1) * 20, 20) }
    }
    draw()
    const view = $('.transcript')
    view.scrollTop = Math.floor(view.scrollHeight * 0.4)
    qa.anchor = savePosition(view)
    loadBody(c)
    loadBody(c)
  })
  const held = await page.evaluate(() => ({
    calls: qa.calls,
    selected: !!qa.anchor.node,
    previous: !!$('[data-a="read-earlier"]'),
  }))
  assert.deepEqual(held, { calls: [9], selected: true, previous: false })
  const draft = page.locator('#draft')
  await draft.fill('Мой черновик')
  await page.evaluate(() => {
    const c = { ...current() }
    ls.runs[0] = c
    advanceArchive(c, { archived: 200, pages: 10 }, 1)
    c.messages = qa.batch(200, 40)
    liveMessages(c)
    qa.hold()
  })
  await page.waitForFunction(() => current().page === 0)
  const result = await page.evaluate(() => {
    const el = $('.transcript')
    const pos = qa.anchor
    return {
      calls: qa.calls,
      visible: pos.node.isConnected,
      shift: Math.abs(pos.node.getBoundingClientRect().top - el.getBoundingClientRect().top - pos.offset),
      complete: current()
        .older.concat(current().messages)
        .every((m, i) => m.item === i),
      count: $('.real-thread').querySelectorAll('[data-msg]').length,
      focused: document.activeElement.id,
    }
  })
  assert.ok(result.shift <= 2, JSON.stringify(result))
  assert.deepEqual(
    { ...result, shift: 0 },
    {
      calls: [9, 8, 7, 6, 5, 4, 3, 2, 1],
      visible: true,
      shift: 0,
      complete: true,
      count: 240,
      focused: 'draft',
    },
  )
  assert.equal(await draft.inputValue(), 'Мой черновик')
  // An old reply for another chat must not change the selected chat.
  await page.evaluate(() => {
    Object.assign(current(), { page: 9, archived: 180, older: [], messages: qa.batch(180, 40) })
    draw()
    switchChat(qa.ids[1])
    draw()
    qa.hold()
  })
  await page.waitForFunction(() => !peer().pendingHistory.size)
  assert.equal(await page.locator('.real-thread [data-msg]').count(), 3)
  assert.equal(await page.locator('.real-thread .bubble').textContent(), 'Сообщение 500')
  await page.evaluate(() => {
    rpc = async (_, q) => ({ page: q.page + 1, messages: qa.batch(1, 2) })
    switchChat(qa.ids[0])
    draw()
  })
  await page.locator('[data-a="retry-history"]').waitFor()
  await page.evaluate(() => {
    qa.calls = []
    rpc = async (_, q) => {
      qa.calls.push(q.page)
      const from = Math.max(q.page - 3, 1)
      return { page: q.page, fromPage: from, messages: qa.batch((from - 1) * 20, (q.page - from + 1) * 20) }
    }
    $('.transcript').scrollTop = 0
    qa.top = $('.real-thread [data-msg]')
    qa.offset = qa.top.getBoundingClientRect().top
  })
  await click('retry-history')
  await page.waitForFunction(() => current().page === 0)
  const replay = await page.evaluate(() => ({
    calls: qa.calls,
    count: current().older.length,
    delta: Math.abs(qa.top.getBoundingClientRect().top - qa.offset),
    first: $('.real-thread .bubble').textContent,
  }))
  assert.ok(replay.delta <= 2, JSON.stringify(replay))
  assert.deepEqual({ ...replay, delta: 0 }, { calls: [9, 5, 1], count: 180, delta: 0, first: 'Сообщение 0' })
  // A transient failure does not throw away already downloaded rows or
  // block the live conversation. Retry resumes at exactly the missing page.
  const partial = await page.evaluate(async () => {
    const c = current()
    Object.assign(c, { page: 5, older: c.older.slice(100) })
    qa.calls = []
    let fail = true
    rpc = async (_, q) => {
      qa.calls.push(q.page)
      if (q.page === 4 && fail) {
        fail = false
        throw Error('offline')
      }
      return { page: q.page, messages: qa.batch((q.page - 1) * 20, 20) }
    }
    await loadHistory(c)
    return [c.page, c.older.length, c.older[0].item, c.historyError]
  })
  assert.deepEqual(partial, [4, 100, 80, true])
  await click('retry-history')
  await page.waitForFunction(() => current().page === 0)
  assert.deepEqual(await page.evaluate(() => qa.calls), [5, 4, 4, 3, 2, 1])
  const rotation = await page.evaluate(() => {
    const c = current()
    c.lastSession = { pages: 9 }
    const rows = qa.batch(180, 20)
    rows[0].text = 'Законченная фраза'
    advanceArchive(c, { archived: 200, pages: 10 }, 1, { page: 10, fromPage: 10, messages: rows })
    const fresh = { messages: [] }
    advanceArchive(fresh, { archived: 20, pages: 1 }, 1, { page: 2, messages: rows })
    return [c.older[180].text, c.older.length, c.page, fresh.older.length, fresh.page]
  })
  assert.deepEqual(rotation, ['Законченная фраза', 200, 0, 0, 1])
  console.log(
    engine,
    'PASS full archive, legacy server, rotation, viewport, concurrent snapshots, edit focus, chat isolation, invalid range, retry',
  )
})
