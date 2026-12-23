import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { buildSync } from 'esbuild'
import { runInNewContext } from 'node:vm'
const read = (f) => readFileSync(f, 'utf8')
function bridge(lang = 'ru') {
  let receive
  const sent = []
  const attributes = new Set()
  const frames = []
  const classes = new Set()
  const root = { firstElementChild: {} }
  let onReady
  const context = {
    MutationObserver: class {
      constructor(fn) { this.fn = fn }
      observe() { onReady = this.fn }
      disconnect() { onReady = undefined }
    },
    requestAnimationFrame(fn) {
      return frames.push(fn)
    },
    window: {
      addEventListener(key, fn) {
        if (key === 'message') receive = fn
      },
    },
    parent: {
      postMessage(m) {
        sent.push(m)
      },
    },
    document: {
      getElementById(id) { return id === 'app' ? root : null },
      documentElement: {
        lang,
        classList: {
          toggle(k, on) {
            if (on) classes.add(k)
            else classes.delete(k)
          },
          contains(k) {
            return classes.has(k)
          },
        },
        toggleAttribute(key, on) {
          if (on) attributes.add(key)
          else attributes.delete(key)
        },
      },
      addEventListener() {},
    },
    setTimeout,
    clearTimeout,
  }
  const code = buildSync({
    entryPoints: ['ui/panel-runtime.js'],
    bundle: true,
    format: 'iife',
    write: false,
  }).outputFiles[0].text
  runInNewContext(code, context)
  return {
    sent,
    setContent(visible) {
      root.firstElementChild = visible ? {} : null
      onReady?.()
    },
    frame() {
      for (const f of frames.splice(0)) f()
    },
    attributes,
    request: context.window.orca.plugin.request,
    send: (data) => receive({ source: context.parent, data: { coveShell: 1, ...data } }),
  }
}
const at = Date.now() - 4000
const run = {
  id: 'west.r1',
  hostId: 'west',
  hostLabel: 'West',
  title: 'Chat',
  project: 'Demo',
  provider: 'Claude',
  status: 3,
  progressStatus: 1,
  rev: 4,
  began: at,
  updated: at + 2000,
  live: true,
  events: [
    { at, type: 'run.start', title: 'Real progress', itemLabel: 'Step' },
    { at, type: 'ticket.add', id: 'T01', title: 'First', estimateMin: 1, status: 'working' },
    { at, type: 'ticket.add', id: 'T02', title: 'Second', estimateMin: 1, status: 'not_started' },
    { at: at + 1000, type: 'ticket.update', id: 'T01', status: 'done' },
    { at: at + 1000, type: 'ticket.update', id: 'T02', status: 'working' },
    {
      at: at + 2000,
      type: 'deliverable.add',
      id: 'D1',
      title: 'Report',
      path: 'doc.md',
      kind: 'report',
    },
  ],
}
const west = { id: 'west', label: 'West', status: 'online' },
  east = { id: 'east', label: 'East', status: 'online' }
function state(item) {
  return {
    active: item.id,
    runs: [item, { ...run, id: 'east.r1', hostId: 'east', hostLabel: 'East', status: 1 }],
    macs: [west, east],
    version: 1,
    dark: false,
  }
}
test('panel announces only the currently painted theme after the next frame', () => {
  const b = bridge()
  b.send({ state: { ...state(run), paintTicket: 1 } })
  b.frame()
  b.send({ state: { ...state(run), dark: true, version: 2, paintTicket: 2 } })
  b.frame()
  const themes = () => b.sent.filter((v) => v.op === 'painted').map((v) => v.theme)
  assert.deepEqual(themes(), [])
  b.frame()
  assert.deepEqual(themes(), ['dark'])
  assert.equal(b.sent.at(-1).ticket, 2)
})
test('a late sandbox paint cannot expose an empty or outdated panel', () => {
  const b = bridge()
  b.setContent(false)
  b.send({ state: { ...state(run), paintTicket: 3 } })
  b.frame()
  b.frame()
  const tickets = () => b.sent.filter((v) => v.op === 'painted').map((v) => v.ticket)
  assert.deepEqual(tickets(), [])
  b.send({ state: { ...state(run), paintTicket: 4 } })
  b.setContent(true)
  b.frame()
  b.send({ state: { ...state(run), paintTicket: 5 } })
  b.frame()
  assert.deepEqual(tickets(), [])
  b.frame()
  assert.deepEqual(tickets(), [5])
})
test('Mac panel density follows the embedding window', () => {
  const b = bridge()
  b.send({ state: { ...state(run), mac: true } })
  assert(b.attributes.has('data-mac'))
  b.send({ state: { ...state(run), version: 2, mac: false } })
  assert(!b.attributes.has('data-mac'))
})
test('a session without a plan is still the followed chat', async () => {
  const b = bridge()
  const chat = { ...run, hasProgress: false, events: [] }
  b.send({ state: state(chat) })
  const result = await b.request('dashboard.get')
  assert.equal(result.sessionId, chat.id)
  assert.equal(result.configured, false)
  assert.equal(result.chat.title, chat.title)
  assert.equal(result.dashboard.tickets.length, 0)
  b.send({ state: state({ ...chat, title: 'Renamed' }) })
  const next = await b.request('dashboard.get', { since: result.version })
  assert.equal(next.chat.title, 'Renamed')
  b.send({ state: state(run) })
  assert.equal((await b.request('dashboard.get', { since: next.version })).configured, true)
})
test('a completed turn leaves active Progress tickets intact', async () => {
  const b = bridge()
  b.send({ state: state(run) })
  const { dashboard, version } = await b.request('dashboard.get')
  assert(!dashboard.run.finished)
  assert.equal(dashboard.run.title, 'Real progress')
  assert.equal(dashboard.tickets[1].status, 'working')
  assert.equal(dashboard.tickets[0].status, 'done')
  assert.equal(dashboard.issues.length, 0)
  assert.equal(dashboard.deliverables[0].id, 'D1')
  assert((await b.request('dashboard.get', { since: version })).unchanged)
  const list = await b.request('runs.list')
  assert.equal(list.hosts.length, 2)
  assert.equal(list.hosts[1].runs[0].sessionId, 'east.r1')
  const board = await b.request('tasks.board')
  assert.equal(board.lanes.done.cards[0].hostId, 'west')
  assert.equal(board.lanes.running.cards[0].hostId, 'east')
})
test('a known interruption stays paused overnight, preserving results and the same plan revision', async () => {
  const b = bridge()
  const at = Date.now() - 12 * 3600000
  const interruption = 'cyberPolicy'
  const text = 'Пауза · проверка безопасности Codex'
  const paused = {
    ...run,
    status: 2,
    failed: true,
    progressStatus: 2,
    events: [
      ...run.events.map((e) => ({ ...e, at })),
      { type: 'ticket.update', id: 'T02', at, status: 'blocked', note: text, interruption },
      { type: 'ticker.set', at, text, interruption },
    ],
  }
  b.send({ state: state(paused) })
  const { dashboard, version } = await b.request('dashboard.get')
  assert.equal(dashboard.stale, false)
  assert(!dashboard.run.finished)
  assert.equal(dashboard.tickets[0].status, 'done')
  assert.equal(dashboard.tickets[1].status, 'blocked')
  assert.equal(dashboard.ticker.text, text)
  assert.equal(dashboard.deliverables[0].id, 'D1')
  const en = bridge('en')
  en.send({ state: state(paused) })
  const english = (await en.request('dashboard.get')).dashboard
  assert.equal(english.ticker.text, 'Paused · Codex safety review')
  assert.equal(english.tickets[1].note, english.ticker.text)
  assert.equal(english.tickets[1].title, 'Second')
  b.send({ state: state({ ...run, status: 1 }) })
  const next = await b.request('dashboard.get', { since: version })
  assert.equal(next.dashboard.tickets[1].status, 'working')
  assert.equal(next.dashboard.ticker, null)
})
test('a parked Orca import is quiet without completing tickets or hiding genuine stalls', async () => {
  const b = bridge()
  const at = Date.now() - 3_600_000
  const parked = {
    ...run,
    remote: 'chat-in-orca-example',
    progressStatus: 3,
    events: [
      { type: 'run.start', at, title: 'Imported' },
      { type: 'ticket.add', at, id: 'T01', title: 'Review', estimateMin: 5 },
      { type: 'ticket.update', at, id: 'T01', status: 'not_started', progress: 47 },
    ],
  }
  b.send({ state: state(parked) })
  const { dashboard, version } = await b.request('dashboard.get')
  assert.equal(dashboard.stale, false)
  assert(!dashboard.run.finished)
  assert.equal(dashboard.tickets[0].status, 'not_started')
  for (const change of [
    { progressStatus: 1 },
    { remote: 'chat-normal' },
    { events: [...parked.events, { type: 'ticket.update', at, id: 'T01', status: 'working' }] },
  ]) {
    b.send({ state: state({ ...parked, ...change }) })
    const reply = await b.request('dashboard.get', change.progressStatus ? { since: version } : {})
    assert.equal(reply.dashboard.stale, true)
  }
})
test('attachments go only to the requested host and run', async () => {
  const b = bridge()
  b.send({ state: state(run) })
  const p = b.request('attachment.preview', { sessionId: 'east.r1', hostId: 'east', ref: 'D1' })
  await Promise.resolve()
  const request = b.sent.at(-1)
  assert.equal(request.op, 'preview')
  assert.equal(request.id, 'east.r1')
  b.send({ seq: request.seq, result: { kind: 'text', text: 'hello' } })
  assert.equal((await p).text, 'hello')
  await assert.rejects(
    b.request('attachment.preview', { sessionId: 'east.r1', hostId: 'west', ref: 'D1' }),
  )
})
test('answer id and timestamp fence out stale questions', async () => {
  const b = bridge()
  const ask = {
    ...run,
    status: 0,
    qid: 'Q2',
    question: 'Where?',
    options: ['Fold', 'Tablet'],
    asked: at + 3000,
    events: [
      ...run.events,
      {
        type: 'question.ask',
        id: 'Q2',
        question: 'Where?',
        title: 'Step',
        at: at + 3000,
        mode: 'work-around',
        options: [
          { letter: 'A', label: 'Fold' },
          { letter: 'B', label: 'Tablet' },
        ],
      },
    ],
  }
  b.send({ state: { ...state(ask), ask: true } })
  assert.equal((await b.request('goto.take')).goto.questionId, 'Q2')
  const q = (await b.request('dashboard.get')).dashboard.questions.open[0]
  const data = {
    sessionId: 'west.r1',
    hostId: 'west',
    questionId: 'Q2',
    askedAt: q.askedAt,
    answer: { choice: 'B' },
  }
  assert.equal((await b.request('answer.send', { ...data, questionId: 'Q1' })).result, 'closed')
  assert.equal((await b.request('answer.send', { ...data, askedAt: 'old' })).result, 'closed')
  b.send({ state: state({ ...ask, questionPending: true, status: 1, working: true, rev: 6 }) })
  const board = await b.request('tasks.board')
  assert(board.lanes.running.cards.some((row) => row.sessionId === ask.id))
  const response = b.request('answer.send', data)
  await Promise.resolve()
  const request = b.sent.at(-1)
  assert.equal(request.answer, 'Tablet')
  assert.equal(request.rev, 6)
  b.send({ seq: request.seq, result: { result: 'sent' } })
  assert.equal((await response).result, 'sent')
})
test('every executable script has an exact content hash', () => {
  for (const kind of ['design', 'demo', 'native']) {
    const html = read('out/' + kind + '.html')
    const scripts = [...html.matchAll(/<script>([\s\S]+?)<\/script>/g)]
    assert.equal(scripts.length, kind === 'native' ? 4 : 3)
    for (const [, js] of scripts)
      assert(html.includes("'sha256-" + createHash('sha256').update(js).digest('base64') + "'"))
    assert(!html.includes("'unsafe-eval'"))
    assert(!html.includes('<script src='))
  }
})

test('unconfirmed estimates survive in the log while corrections and explicit equal estimates count', async () => {
  const b = bridge()
  const events = run.events.map((e) => e.type === 'ticket.add' ? { ...e, estimateMin: 15 } : e)
  const readPlan = async (rows) => {
    b.send({ state: state({ ...run, events: rows }) })
    return (await b.request('dashboard.get')).dashboard
  }
  const legacy = await readPlan(events)
  assert.equal(legacy.progress.totalMin, 0)
  assert.equal(legacy.progress.percent, 50)
  assert.equal(legacy.stuck.length, 0)
  assert.equal(events[1].estimateMin, 15)
  const corrected = await readPlan([...events,
    { type: 'ticket.update', id: 'T02', at: at + 3000, estimateMin: 34, progress: 10 },
    { type: 'ticket.add', id: 'T03', at: at + 3000, explicit: true, estimateMin: 15, title: 'Release' },
  ])
  assert.equal(corrected.tickets[0].estimateMin, 0)
  assert.equal(corrected.tickets[1].estimateMin, 34)
  assert.equal(corrected.tickets[2].estimateMin, 15)
  assert.equal(corrected.progress.percent, 37)
  assert.equal(corrected.tickets[1].workingSince, legacy.tickets[1].workingSince)
  assert.equal(corrected.deliverables[0].id, 'D1')
  const explicit = await readPlan([{ ...events[0], estimates: 'explicit' }, ...events.slice(1)])
  assert.equal(explicit.progress.totalMin, 30)
  assert.equal(explicit.progress.percent, 50)
})
test('actual time counts overlapping intervals once and excludes pauses', async () => {
  const b = bridge()
  const start = Date.now() - 20 * 60000
  const events = [
    { type: 'run.start', at: start, title: 'Batch' },
    ...['T01', 'T02'].map((id) => ({ type: 'ticket.add', at: start, id, status: 'working', title: id, estimateMin: 30 })),
    ...['T01', 'T02'].map((id) => ({ type: 'ticket.update', at: start + 3 * 60000, id, status: 'blocked' })),
    { type: 'ticket.update', at: start + 8 * 60000, id: 'T02', status: 'working' },
    ...['T01', 'T02'].map((id) => ({ type: 'ticket.update', at: start + 11 * 60000, id, status: 'done' })),
  ]
  b.send({ state: state({ ...run, events }) })
  const { dashboard } = await b.request('dashboard.get')
  assert.equal(dashboard.progress.tookMin, 6)
  assert.equal(dashboard.progress.totalMin, 60)
})

test('old hosts and restored pages show agent conclusions only, including identical wording', async () => {
  const b = bridge()
  const receipts = Array.from({ length: 244 }, (_, i) => ({
    at, type: 'activity.add', id: 'H' + i, host: true, text: 'Команда · запуск',
  }))
  const note = { at, type: 'activity.add', id: 'A1', text: 'Команда · запуск' }
  b.send({ state: state({ ...run, events: [...run.events, ...receipts, note] }) })
  const { dashboard } = await b.request('dashboard.get')
  assert.equal(dashboard.activity.length, 1)
  assert.equal(dashboard.activity[0].id, 'A1')
  assert.equal(dashboard.tickets[1].status, 'working')
  assert.equal(dashboard.deliverables.length, 1)
})
