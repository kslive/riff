// Exercise a slow peer with more history than fits in a useful rendering window.
import assert from 'node:assert/strict'
import { pilot } from './pilot.mjs'
const engine = process.argv[2] || 'webkit'
await pilot(engine, async ({ page, goto }) => {
  await goto('dark')
  await page.setViewportSize({ width: engine === 'webkit' ? 1260 : 390, height: 812 })
  const total = Number(process.env.RIFF_SCROLL_ROWS || 6000)
  assert.ok(total >= 2000 && total % 20 === 0)
  await page.evaluate((n) => {
    closePanel()
    s.popup = ''
    s.nav = false
    const c = current()
    const host = hostOf(c)
    host.local = false
    host.offline = false
    host.profiles = [{ id: 'codex', label: 'Codex', tools: 'codex', models: ['demo'] }]
    host.snapshot = { assistant: { sessions: [], rooms: [] }, chats: [], runs: [] }
    ls.peers = [host]
    const row = (i) => ({
      role: i % 12 === 0 ? 'user' : i % 4 === 0 ? 'tool' : 'assistant',
      text: 'Строка ' + i + ' · ' + (i % 4 ? 'Текст **сообщения** '.repeat((i % 6) + 1) : 'действие'),
      item: i,
    })
    const batch = (first, size) => Array.from({ length: size }, (_, i) => row(first + i))
    Object.assign(c, {
      live: true,
      local: false,
      agentChat: true,
      remote: 'chat-long',
      status: 3,
      working: false,
      profile: 'codex',
      permission: null,
      question: '',
      loaded: null,
      turnRev: 1,
      page: undefined,
      archived: 0,
      older: [],
      messages: [],
      draft: '',
    })
    ls.runs = [c]
    s.live = true
    s.enterChat = c.id
    refreshAll = () => {}
    const wait = () => new Promise((ok) => requestAnimationFrame(ok))
    const qa = (window.longChat = { reads: 0, n, batch, wait, shifts: [], paints: [], maxRows: 0 })
    qa.view = () => $('.transcript')
    qa.ready = async () => {
      for (let i = 0; i < 100; i++) {
        await wait()
        if (!host.pendingHistory?.size && !qa.view().__historyFrame && !host.pendingBodies?.size) return
      }
      throw Error('History requests did not settle')
    }
    const show = showHistory
    showHistory = (...args) => {
      const v = qa.view(),
        before = savePosition(v),
        begin = performance.now()
      show(...args)
      qa.paints.push(performance.now() - begin)
      if (!before.bottom && before.node) {
        if (!before.node.isConnected) throw Error('The reading anchor was removed')
        qa.shifts.push(
          Math.abs(before.node.getBoundingClientRect().top - v.getBoundingClientRect().top - before.offset),
        )
      }
      qa.maxRows = Math.max(qa.maxRows, $('.real-thread').childElementCount)
    }
    rpc = async (p, q) => {
      if (host !== p || q.id !== c.remote || q.type !== 'chat') throw Error('Wrong chat')
      if (!q.page) {
        if (q.since) return { same: true }
        return {
          firstPage: 1,
          messages: batch(n, 60),
          session: { id: c.remote, status: 'done', pages: n / 20, archived: n, rev: 1 },
        }
      }
      const count = Math.min(q.maxPages || 128, q.page)
      if (!qa.reads++)
        await new Promise((ok) => {
          qa.first = ok
        })
      const start = (q.page - count) * 20
      return { page: q.page, fromPage: q.page - count + 1, messages: batch(start, count * 20) }
    }
    draw()
  }, total)
  await page.waitForFunction(() => window.longChat.first)
  const first = await page.evaluate(async () => {
    const qa = window.longChat,
      v = qa.view()
    const end = endDistance(v)
    // Pull to the upper boundary before the first delayed read arrives.
    v.scrollTop = 0
    const held = $('.real-thread [data-msg]')
    const offset = held.getBoundingClientRect().top
    qa.first()
    await qa.ready()
    for (let i = 0; i < 5; i++) {
      ls.runs[0] = { ...current() }
      draw()
      await qa.wait()
    }
    return {
      end,
      reads: qa.reads,
      rows: current().older.length,
      offset: Math.abs(held.getBoundingClientRect().top - offset),
      preserved: held.isConnected,
      gap: hasHistoryGap(current()),
    }
  })
  assert.ok(
    first.end < 3 &&
      first.reads === 1 &&
      first.rows === 120 &&
      first.gap &&
      first.preserved &&
      first.offset < 2,
    JSON.stringify(first),
  )

  // A new cursor can legitimately arrive without the beginning of its archived prefix.
  const rotation = await page.evaluate(async () => {
    const qa = window.longChat,
      v = qa.view(),
      c = current()
    const held = savePosition(v),
      orig = rpc
    const start = qa.n / 20,
      last = start + 5
    rpc = async (p, q) => {
      if (q.page) {
        if (q.page !== start + 3) return orig(p, q)
        await qa.wait()
        ls.runs[0] = { ...current() }
        return { page: q.page, fromPage: start, messages: qa.batch(qa.n - 20, 80) }
      }
      return {
        session: { id: c.remote, status: 'done', rev: 2, archived: qa.n + 100, pages: last },
        messages: qa.batch(qa.n + 100, 60),
        firstPage: 1,
        history: { page: last, fromPage: last - 1, messages: qa.batch(qa.n + 60, 40) },
      }
    }
    await loadBody(c, true)
    rpc = orig
    await qa.ready()
    return {
      rev: current().loaded,
      older: current().older.length,
      visible: held.node?.isConnected,
      shift: Math.abs(held.node.getBoundingClientRect().top - v.getBoundingClientRect().top - held.offset),
    }
  })
  assert.ok(
    rotation.rev === 2 && rotation.older === 220 && rotation.visible && rotation.shift < 2,
    JSON.stringify(rotation),
  )

  // Check the actual raster, not just a scrollTop and a non-empty DOM.
  async function checkPaint() {
    const box = await page.locator('.transcript').boundingBox()
    const png = await page.screenshot({
      clip: { x: box.x + 8, y: box.y + 55, width: box.width - 16, height: box.height - 120 },
    })
    const ink = await page.evaluate(async (data) => {
      const picture = new Image()
      picture.src = 'data:image/png;base64,' + data
      await picture.decode()
      const canvas = document.createElement('canvas')
      canvas.width = picture.width
      canvas.height = picture.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(picture, 0, 0)
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      let count = 0
      for (let i = 0; i < pixels.length; i += 4)
        if (pixels[i] > 125 && pixels[i + 1] > 125 && pixels[i + 2] > 125) count++
      return count
    }, png.toString('base64'))
    assert.ok(ink > 160, 'Empty scroll frame: ' + ink)
  }
  await checkPaint()
  // Use native wheel events too. Sample actual pixels between bursts,
  // while the list still has more rows in both directions.
  const box = await page.locator('.transcript').boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  const cursor = () => page.evaluate(() => savePosition(longChat.view()).msg)
  const beforeWheel = await cursor()
  for (let burst = 0; burst < 3; burst++) {
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -1800)
    await checkPaint()
  }
  await page.waitForFunction((before) => {
    const pos = savePosition(longChat.view())
    return pos.msg && pos.msg !== before && longChat.reads > 1
  }, beforeWheel)
  await page.evaluate(() => longChat.ready())
  const beforeResize = await cursor()
  await page.setViewportSize({ width: engine === 'webkit' ? 1260 : 390, height: 640 })
  await page.evaluate(() => longChat.ready())
  assert.equal(await cursor(), beforeResize)
  await checkPaint()
  await page.setViewportSize({ width: engine === 'webkit' ? 1260 : 390, height: 812 })
  for (const direction of [-1, 1]) {
    const sweep = await page.evaluate(async (direction) => {
      const qa = window.longChat,
        v = qa.view()
      for (let i = 0; i < qa.n / 60 + 20; i++) {
        v.scrollTop = direction < 0 ? 0 : v.scrollHeight
        await qa.wait()
        await qa.ready()
        const body = $('.real-thread')
        const atStart = !body.__range?.before && !hasHistoryGap(current()) && v.scrollTop < 1
        const atEnd = !v.__moreRecent && endDistance(v) < 3
        if (direction < 0 ? atStart : atEnd) {
          const rows = current().older.concat(current().messages)
          return {
            first: body.querySelector('[data-msg]').textContent.slice(0, 24),
            last: body.lastElementChild.textContent.slice(0, 24),
            items: rows.length,
            monotonic: rows.every((r, i) => r.item === i),
            max: qa.maxRows,
            shift: Math.max(...qa.shifts),
            reads: qa.reads,
            turns: i + 1,
            visibleJump: !$('[data-a="latest"]').hidden,
          }
        }
      }
      throw Error('Cannot reach a transcript boundary')
    }, direction)
    assert.equal(sweep.items, total + 160)
    assert.ok(sweep.monotonic && sweep.max <= 302 && sweep.shift < 2, JSON.stringify(sweep))
    if (direction < 0) assert.ok(sweep.first.startsWith('Строка 0 ·') && sweep.visibleJump)
    else assert.ok(sweep.last.startsWith('Строка ' + (total + 159) + ' ·') && !sweep.visibleJump)
    await checkPaint()
    console.log(engine, direction < 0 ? 'oldest' : 'newest', JSON.stringify(sweep))
  }
  await page.evaluate(async () => {
    const qa = window.longChat
    const v = qa.view()
    v.scrollTop = 0
    await qa.wait()
    await qa.ready()
    if (!v.__moreRecent) throw Error('Expected to be browsing older messages')
    jumpLatest()
    await qa.wait()
    if (
      endDistance(v) > 2 ||
      v.__moreRecent ||
      !$('.real-thread').lastElementChild.textContent.startsWith('Строка ' + (qa.n + 159) + ' ·')
    )
      throw Error('Latest jump missed the tail')
  })
  console.log(
    engine,
    'PASS held remote read, archive gap, overlapping windows, painted frames and latest jump',
  )
})
