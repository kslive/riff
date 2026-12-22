import assert from 'node:assert/strict'
import { pilot } from './pilot.mjs'

const engine = process.argv[2] || 'webkit'
await pilot(engine, async ({ page, goto }) => {
  await goto('dark')
  await page.setViewportSize({ width: engine === 'webkit' ? 1260 : 390, height: 820 })
  const results = await page.evaluate(() => {
    closePanel()
    const c = current()
    const host = hostOf(c)
    host.local = false
    host.offline = false
    host.profiles = [{ id: 'codex', label: 'Codex', tools: 'codex', models: ['demo'] }]
    host.snapshot = { assistant: { sessions: [], rooms: [] }, chats: [], runs: [] }
    ls.peers = [host]
    Object.assign(s, { live: true, panel: 'progress', nav: false, popup: '', rightSize: 440,
      full: false, all: false, ask: false, assistant: false })
    refreshAll = () => {}
    rpc = async () => ({})
    const now = Date.now()
    const start = now - 2 * 86400000
    const end = start + 120000
    let rev = 0
    function update(status, options = {}) {
      const { at = start, updated = at, stop = end, events = [], question = false, finish = false, skip = false } = options
      const id = 'chat-timing'
      const t = { id, title: 'Review', profile: 'codex', status, rev: ++rev, started: at, updated: stop,
        progressStoppedAt: options.pausedAt }
      const r = { id, title: 'Plan', step: +finish, total: 1, started: at, updated, rev, lastWorkAt: options.lastWork || updated,
        status: finish ? 'done' : status === 'error' ? 'paused' : question ? 'waiting' : 'working',
        ...(question ? { questionRev: rev, question: 'Choose', qid: 1, options: ['A','B'] } : {}),
        events: [
          { type: 'run.start', at, estimates: 'explicit', title: 'Plan' },
          { type: 'ticket.add', at, id: 'T01', title: 'Inspect', estimateMin: 5, status: 'working' },
          ...events,
          ...(question ? [{ type: 'question.ask', id: 'Q1', question: 'Choose', at, options: [
            { letter: 'A', label: 'A' }, { letter: 'B', label: 'B' }] }] : []),
          ...(finish ? [{ type: 'ticket.update', id: 'T01', at: end, status: skip ? 'skipped' : 'done' },
            { type: 'run.finish', at: end, outcome: 'All done' }] : []),
        ],
      }
      host.snapshot.chats = [t]
      host.snapshot.runs = [r]
      const mapped = liveChats(host, new Map())[0]
      Object.assign(c, mapped, { id: c.id, local: false })
      ls.runs = [c]
      const d = runMetrics.dashboard(c)
      const signal = runSignal(host)
      return [signal.state, signal.pct, d.stale, d.stuck.map((item) => item.key),
        d.tickets[0].clockEnd === (options.pausedAt ?? stop), d.questions.open.length]
    }
    const checks = {
      idle: update('done'),
      idleQuestion: update('done', { question: true }),
      interrupted: update('error', { events: [
        { type: 'ticket.update', id: 'T01', at: end, status: 'blocked', interruption: 'stopped' },
        { type: 'ticker.set', at: end, text: 'Пауза', interruption: 'stopped' },
      ] }),
      realBlock: update('done', { events: [
        { type: 'ticket.update', id: 'T01', at: end, status: 'blocked', note: 'Need credentials' },
      ] }),
      late: update('working', { stop: now }),
      priorPlan: update('working', { finish: true, stop: now }),
      unrelated: update('working', { pausedAt: end, updated: now, lastWork: start, stop: now }),
      answered: update('done', { pausedAt: end, updated: now, lastWork: start, stop: now }),
      resumed: update('working', { pausedAt: end, updated: now, stop: now, events: [
        { type: 'ticket.update', id: 'T01', at: end, status: 'blocked', betweenTurns: true },
        { type: 'ticket.update', id: 'T01', at: now, status: 'working', betweenTurns: true },
      ] }),
      finished: update('done', { finish: true }),
      skipped: update('done', { finish: true, skip: true }),
      parallel: update('working', { stop: now, updated: now, events: [
        { type: 'ticket.add', id: 'T02', at: start, estimateMin: 5, title: 'Other', status: 'working' },
        { type: 'ticket.update', id: 'T01', at: now, checkIn: true },
      ] }),
      updated: update('working', { stop: now, updated: now, events: [
        { type: 'ticket.update', id: 'T01', at: now, estimateMin: 8 },
      ] }),
      running: update('working', { at: now, stop: now }),
    }
    window.testTiming = update
    draw()
    sendState(true)
    return checks
  })
  const panel = page.frameLocator('#plugslot iframe')
  await panel.locator('[role="progressbar"]').waitFor({ timeout: 8000 })
  const flip = await panel.locator('body').evaluate(async () => {
    const get = (since) => window.orca.plugin.request('dashboard.get', { since })
    const before = await get()
    const same = await get(before.version)
    const Real = Date
    try {
      const later = Real.now() + 6 * 60000
      globalThis.Date = class extends Real {
        constructor(...args) { super(...(args.length ? args : [later])) }
        static now() { return later }
      }
      const after = await get(before.version)
      return [before.dashboard.stuck.length, same.unchanged, after.dashboard?.stuck.map((item) => item.key) || []]
    } finally {
      globalThis.Date = Real
    }
  })
  assert.deepEqual(results.idle, ['paused', 0, false, [], true, 0])
  assert.deepEqual(results.idleQuestion, ['ask', 0, false, [], true, 1])
  assert.deepEqual(results.interrupted.slice(0, 4), ['error', 0, false, []])
  assert.deepEqual(results.realBlock.slice(0, 4), ['error', 0, false, ['blocked:T01']])
  assert.deepEqual(results.late.slice(0, 4), ['error', 0, true, ['overdue:T01']])
  assert.deepEqual(results.priorPlan.slice(0, 2), ['busy', null])
  assert.deepEqual(results.unrelated, ['busy', null, false, [], true, 0])
  assert.deepEqual(results.answered, ['paused', 0, false, [], true, 0])
  assert.deepEqual(results.resumed, ['busy', 0, false, [], false, 0])
  assert.deepEqual(results.finished.slice(0, 2), ['check', 100])
  assert.deepEqual(results.skipped.slice(0, 2), ['check', null])
  assert.deepEqual(results.parallel[3], ['overdue:T02'])
  assert.deepEqual(results.updated.slice(0, 4), ['busy', 0, false, []])
  assert.deepEqual(results.running.slice(0, 4), ['busy', 0, false, []])
  assert.deepEqual(flip, [0, true, ['overdue:T01']])
  await page.evaluate(() => {
    window.testTiming('done', { finish: true, skip: true })
    sendState(true)
  })
  await panel.getByText('All done', { exact: true }).first().waitFor({ state: 'attached', timeout: 5000 })
  const skipped = await panel.locator('body').evaluate(async () => {
    const result = await window.orca.plugin.request('runs.list', {})
    return result.hosts.flatMap((host) => host.runs).find((run) => run.title === 'Plan')
  })
  assert.equal(skipped.allSkipped, true)
  console.log('PASS', engine, 'idle, interrupted, waiting, active, finished, revised estimates, cache expiry')
})
