import assert from 'node:assert/strict'
import { pilot } from './pilot.mjs'

const engine = process.argv[2] || 'webkit'
await pilot(engine, async ({ page, goto }) => {
  for (const width of [1240, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await goto('dark')
    const result = await page.evaluate(async () => {
      closePanel()
      s.nav = false
      const c = current()
      Object.assign(c, {
        live: true,
        agentChat: true,
        working: true,
        status: 1,
        activeCommands: [],
        question: '',
        draft: '',
        messages: Array.from({ length: 30 }, (_, i) => ({
          role: 'assistant',
          text: 'Checking files ' + i,
        })),
      })
      draw()
      const view = $('.transcript')
      view.scrollTop = view.scrollHeight
      const row = (id, age) => ({ id, title: 'npm test', started: Date.now() - age })
      const set = (...commands) => {
        c.activeCommands = commands
        updateJobs(c)
      }
      const gap = () =>
        Math.round(
          $('.composer').getBoundingClientRect().top -
            $('.working-note').getBoundingClientRect().bottom,
        )
      const normal = gap()
      const position = () => [
        view.scrollTop, view.scrollHeight, view.clientHeight,
        $('.real-thread > [data-msg]:has(+ .working-note)').getBoundingClientRect().top,
        $('.working-note').getBoundingClientRect().top,
        $('#draft').getBoundingClientRect().top,
      ]
      const before = position()
      let flashes = 0,
        jumps = 0
      for (let i = 1; i <= 12; i++) {
        set(row(i, i * 70))
        if ($('.job-list')) flashes++
        if (gap() !== normal) jumps++
        set()
      }
      const long = row(15, 7000)
      set(long)
      const shown = position()
      const dock = $('.job-list')
      dock.open = true
      const pop = $('.job-pop').getBoundingClientRect()
      const fits = pop.left >= 0 && pop.right <= innerWidth && pop.bottom < $('#draft').getBoundingClientRect().top
      const summary = dock.querySelector('summary').innerText
      let changes = 0
      for (let i = 20; i < 32; i++) {
        set(long, row(i, 100))
        draw()
        if ($('.job-list summary').innerText !== summary) changes++
        set(long)
      }
      const stable = dock === $('.job-list') && dock.open && endDistance(view) < 3
      set()
      const removed = position()
      view.scrollTop = Math.floor(view.scrollTop / 2)
      updateJump(view)
      const reading = position()
      const jump = () => $('[data-a="latest"]').getBoundingClientRect()
      const left = jump().left
      set(long)
      const overlay = $('.job-list summary').getBoundingClientRect()
      const anchor = jump().left === left && jump().right < overlay.left &&
        reading.every((v, i) => position()[i] === v)
      set()
      view.scrollTop = view.scrollHeight
      updateJump(view)
      const finished = !$('.job-list') && gap() === normal
      // An independent terminal can still be active after the agent finishes.
      c.working = false
      c.status = 3
      liveMessages(c)
      view.scrollTop = view.scrollHeight
      updateJump(view)
      const last = () => $('.real-thread > :last-child').getBoundingClientRect().bottom
      const end = last()
      set(long)
      const chip = $('.job-list summary').getBoundingClientRect()
      const readable = end === last() && chip.top >= end && chip.bottom <= $('#draft').getBoundingClientRect().top
      set()
      c.working = true
      c.status = 1
      liveMessages(c)
      const rpcBefore = rpc
      const t = {
        chatId: c.id,
        p: { host: c.hostId },
        sid: 9,
        live: true,
        opened: true,
        profile: { id: 'shell' },
        job: { key: 'first', started: Date.now() - 9000 },
      }
      ls.sessions.set(t.sid, t)
      try {
        updateJobs(c)
        rpc = async () => {
          throw Error('temporary network failure')
        }
        await checkJobs()
        const kept = !!$('.job-interrupt')
        rpc = async () => ({ job: t.job })
        await checkJobs()
        const button = $('.job-interrupt')
        rpc = async () => {
          throw Error('temporary network failure')
        }
        await checkJobs()
        const recovered = button === $('.job-interrupt') && !!button
        await checkJobs()
        const expired = !$('.job-list')
        setTerminalJob(t, { key: 'next', started: Date.now() - 5000 })
        updateJobs(c)
        rpc = async () => ({ job: null })
        await checkJobs()
        const ended = !$('.job-list')
        const job = { key: 'last', started: Date.now() - 3000 }
        setTerminalJob(t, job)
        // Only the first 100ms were actually observed by the previous poll.
        t.jobChecked -= 2900
        updateJobs(c)
        const hidden = !$('.job-list')
        rpc = async () => ({ job })
        await checkJobs()
        const confirmed = !!$('.job-interrupt')
        return {
          fixed: [shown, removed].every((sample) => sample.every((v, i) => v === before[i])),
          fits,
          anchor,
          readable,
          flashes,
          jumps,
          changes,
          stable,
          finished,
          kept,
          recovered,
          expired,
          ended,
          hidden,
          confirmed,
          normal,
        }
      } finally {
        rpc = rpcBefore
        ls.sessions.delete(t.sid)
        updateJobs(c)
      }
    })
    console.log(engine, width, result)
    assert.ok(Math.abs(result.normal - 12) <= 1)
    assert.deepEqual(result, {
      fixed: true,
      fits: true,
      anchor: true,
      readable: true,
      flashes: 0,
      jumps: 0,
      changes: 0,
      stable: true,
      finished: true,
      kept: true,
      recovered: true,
      expired: true,
      ended: true,
      hidden: true,
      confirmed: true,
      normal: result.normal,
    })
    // The list and the chat body arrive on independent requests. An older
    // body may supply messages but must neither clear nor resurrect a job.
    const race = await page.evaluate(async () => {
      const c = current()
      const before = rpc
      const job = { id: 88, started: Date.now() - 7000, title: 'npm test' }
      const session = { id: 'check', status: 'working', rev: 19 }
      ls.runs = [c]
      ls.peers = [{ host: c.hostId }]
      s.live = true
      try {
        Object.assign(c, { remote: session.id, activeCommands: [job], loaded: 18, turnRev: 20 })
        updateJobs(c)
        const list = $('.job-list')
        rpc = async () => ({ session, messages: c.messages })
        await loadBody(c, true)
        const retained = c.loaded === 19 && list && list === $('.job-list')
        c.turnRev = 22
        c.activeCommands = []
        updateJobs(c)
        rpc = async () => ({
          session: { ...session, rev: 21, activeCommands: [job] },
          messages: c.messages,
        })
        await loadBody(c, true)
        return [retained, c.loaded === 21 && !$('.job-list')]
      } finally {
        rpc = before
        s.live = false
        ls.runs = []
        ls.peers = []
      }
    })
    assert.deepEqual(race, [true, true])
  }
  // A quiet command must appear even if there is no more output. The timer
  // reads the current chat, including when a previous short command is gone.
  await page.evaluate(() => {
    const c = current()
    c.activeCommands = [{ id: 90, title: 'sleep', started: Date.now() }]
    updateJobs(c)
  })
  assert.equal(await page.locator('.job-list').count(), 0)
  await page.locator('.job-list').waitFor({ timeout: 4200 })
  await page.evaluate(() => {
    const c = current()
    c.activeCommands = []
    updateJobs(c)
  })
  assert.equal(await page.locator('.job-list').count(), 0)
  console.log(engine, '· quiet job, late body, interrupted polling and completion')
})
