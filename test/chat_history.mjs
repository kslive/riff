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

// The first read on another Mac may take much longer than a local redraw.
// Hold both replies explicitly so even a fast runner sees the interim states.
await pilot(engine, async ({ page, goto, click }) => {
  await goto('dark')
  await page.evaluate(() => {
    closePanel()
    s.popup = ''
    const machines = macs().slice(0, 2)
    const profile = { id: 'codex', label: 'Codex', tools: 'codex', models: ['demo'] }
    const session = {
      id: 'same-name',
      profile: profile.id,
      title: 'Notebook',
      agent: 'Codex',
      status: 'done',
      rev: 1,
    }
    for (const [i, p] of machines.entries()) {
      p.profiles = [profile]
      p.offline = false
      p.snapshot = {
        runs: [],
        chats: [{ ...session, lastPublic: i ? '**Reply** <b>Remote preview</b>' : 'Local preview' }],
      }
    }
    ls.peers = machines
    ls.runs = []
    s.live = true
    refreshAll = () => {}
    rebuildRuns()
    const [a, b] = chats()
    a.messages = [{ role: 'user', text: 'Local only' }]
    a.loaded = 1
    window.qa = { left: a.id, right: b.id, calls: [] }
    rpc = async (p, q) => {
      if (p !== machines[1] || q.type !== 'chat' || q.id !== session.id) throw Error()
      qa.calls.push([q.history, q.page || 0])
      return new Promise((ok, fail) => {
        qa.fail = fail
        qa.respond = ok
        qa.release = () =>
          ok(
            q.page
              ? { page: q.page, messages: [{ role: 'assistant', text: 'Oldest' }] }
              : {
                  session: { ...session, pages: 1, archived: 1 },
                  messages: Array.from({ length: 60 }, (_, i) => ({ role: 'user', text: 'Remote ' + i })),
                },
          )
      })
    }
    qa.visit = (id) => {
      switchChat(id)
      draw()
    }
    qa.visit(qa.left)
    qa.visit(qa.right)
    rebuildRuns()
    draw()
  })
  const view = page.locator('.real-thread')
  await view.locator('.chat-opening').waitFor()
  assert.match(await view.innerText(), /Reply <b>Remote preview<\/b>/)
  assert.doesNotMatch(await view.innerText(), /Local only/)
  assert.equal(await view.locator('b').count(), 0)
  assert.deepEqual(await page.evaluate(() => qa.calls), [[false, 0]])
  await page.evaluate(() => {
    qa.visit(qa.left)
    qa.release()
  })
  await page.waitForFunction(() => chats()[1].loaded === 1)
  assert.equal(await view.innerText(), 'Local only')
  await page.evaluate(() => qa.visit(qa.right))
  await view.getByText('Remote 59').waitFor()
  assert.deepEqual(await page.evaluate(() => qa.calls), [
    [false, 0],
    [true, 1],
  ])
  assert.ok(await page.evaluate(() => endDistance($('.transcript')) < 4))
  await page.evaluate(() => qa.release())
  await view.getByText('Oldest').waitFor({ state: 'attached' })
  await page.evaluate(() => {
    qa.visit(qa.left)
    qa.visit(qa.right)
  })
  assert.equal(await view.locator('.chat-opening').count(), 0)
  assert.equal(await page.evaluate(() => qa.calls.length), 2)
  // WebKit can keep scrolling the old layer even after its children have
  // changed. Exercise motion explicitly: pilot normally disables animations.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const switching = await page.evaluate(() => {
    const [left, right] = chats()
    const rows = (chat, n) =>
      Array.from({ length: n }, (_, i) => ({ role: 'user', text: chat + ' ' + i }))
    left.messages = rows('Local', 150)
    const remoteView = $('.transcript')
    remoteView.scrollTop = 0
    jumpLatest()
    const jumped = endDistance(remoteView) <= 3
    remoteView.scrollTop = 900
    remoteView.scrollTo({ top: 0, behavior: 'smooth' })
    right.draft = 'Saved draft'
    qa.visit(qa.left)
    const localView = $('.transcript')
    const isolated = !remoteView.isConnected && endDistance(localView) <= 3
    rebuildRuns()
    draw()
    const retained = localView === $('.transcript')
    qa.visit(right.id)
    const reopened = endDistance($('.transcript')) <= 3
    const draft = $('#draft')
    const ready = document.activeElement === draft && draft.value === 'Saved draft' &&
      draft.selectionStart === draft.value.length && draft.selectionEnd === draft.value.length
    chats()[0].messages.push(...rows('New', 50))
    qa.visit(qa.left)
    const last = $('.real-thread').lastElementChild
    return {
      jumped, isolated, retained, reopened, ready,
      latest: last.textContent === 'New 49' &&
        last.getBoundingClientRect().bottom <= $('.transcript').getBoundingClientRect().bottom &&
        endDistance($('.transcript')) <= 3,
    }
  })
  assert.deepEqual(switching, {
    jumped: true, isolated: true, retained: true, reopened: true, ready: true, latest: true,
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // Use real sidebar clicks, including a re-selection. Neither a delayed
  // refresh nor a routine redraw should steal focus from the reader.
  const { left, right } = await page.evaluate(() => {
    ls.peers[1].snapshot.chats[0].rev = ++chats()[1].turnRev
    return { left: qa.left, right: qa.right }
  })
  await click('chat:' + right)
  const atEnd = () => page.evaluate(() => endDistance($('.transcript')) <= 3)
  const focused = () => page.evaluate(() => document.activeElement.id)
  assert.equal(await focused(), 'draft')
  assert.ok(await atEnd())
  await page.evaluate(() => qa.respond({
    session: {
      id: 'same-name', status: 'working', rev: 2, pages: 1, archived: 1,
      queued: 1,
    },
    queue: [{ nonce: 'one', text: 'Queued message' }],
    messages: [...current().messages, { role: 'assistant', text: 'Just arrived. '.repeat(250) }],
  }))
  await view.getByText(/^Just arrived/).waitFor()
  await page.locator('.queue-list').waitFor()
  assert.ok(await atEnd())
  await page.keyboard.type('!')
  assert.equal(await page.locator('#draft').inputValue(), 'Saved draft!')
  await page.evaluate(() => { $('.transcript').scrollTop = 500 })
  await page.locator('#find').focus()
  await page.evaluate(() => { rebuildRuns(); draw() })
  assert.equal(await focused(), 'find')
  assert.ok(await page.evaluate(() => Math.abs($('.transcript').scrollTop - 500) <= 1))
  await click('chat:' + right)
  assert.equal(await focused(), 'draft')
  assert.ok(await atEnd())
  await click('chat:' + left)
  assert.equal(await page.locator('#draft').inputValue(), '')
  assert.equal(await focused(), 'draft')
  assert.ok(await atEnd())
  console.log(engine, 'PASS isolated scrolling, long jump, entry at latest, saved draft, focus and refresh')
  // Recreate a cold remote chat without an excerpt. Check a narrow viewport,
  // offline state, retry, and a draft typed while history is on the wire.
  await page.setViewportSize({ width: 360, height: 720 })
  await page.evaluate(() => {
    qa.visit(qa.left)
    ls.runs.pop()
    const remote = ls.peers[1]
    remote.snapshot.chats[0].rev = 1
    remote.snapshot.chats[0].lastPublic = ''
    remote.offline = true
    rebuildRuns()
    qa.visit(qa.right)
  })
  assert.match(await view.innerText(), /Мак не в сети/)
  assert.equal(await view.locator('.opening-lines').count(), 0)
  assert.equal(await focused(), 'draft')
  assert.deepEqual(await page.evaluate(() => qa.calls), [
    [false, 0],
    [true, 1],
    [true, 0],
  ])
  await page.evaluate(() => {
    ls.peers[1].offline = false
    draw()
    qa.fail(Error('offline'))
  })
  await view.locator('[data-a="retry-body"]').waitFor()
  await page.evaluate(() => {
    rebuildRuns()
    draw()
  })
  await click('retry-body')
  await view.locator('.opening-lines').waitFor()
  await page.locator('#draft').fill('Still writing')
  await page.evaluate(() => qa.release())
  await view.getByText('Remote 59').waitFor()
  await page.evaluate(() => qa.release())
  await view.getByText('Oldest').waitFor({ state: 'attached' })
  assert.equal(await page.locator('#draft').inputValue(), 'Still writing')
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'draft')
  assert.ok(await page.evaluate(() => endDistance($('.transcript')) < 4))
  assert.equal(await view.locator('.chat-opening').count(), 0)
  await page.evaluate(() => {
    qa.visit(qa.left)
    ls.runs.pop()
    rebuildRuns()
    qa.visit(qa.right)
    qa.respond({ same: true })
  })
  await view.locator('[data-a="retry-body"]').waitFor()
  await click('retry-body')
  await page.evaluate(() =>
    qa.respond({
      session: { id: 'same-name', status: 'done', rev: 1 },
      messages: [],
    }),
  )
  await view.getByText('В чате пока нет сообщений').waitFor()
  assert.equal(await view.locator('.chat-opening').count(), 0)
  console.log(
    'PASS delayed chat, duplicate IDs across Macs, warm switch, offline and retry, focused draft, invalid and empty replies',
  )
})
