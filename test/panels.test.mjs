import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { buildSync } from 'esbuild'
import { runInNewContext } from 'node:vm'
const read = (f) => readFileSync(f, 'utf8')
function bridge() {
  let receive
  const sent = []
  const context = {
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
    document: { documentElement: { classList: { toggle() {} } }, addEventListener() {} },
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
  const response = b.request('answer.send', data)
  await Promise.resolve()
  const request = b.sent.at(-1)
  assert.equal(request.answer, 'Tablet')
  assert.equal(request.rev, 4)
  b.send({ seq: request.seq, result: { result: 'sent' } })
  assert.equal((await response).result, 'sent')
})
test('every executable script has an exact content hash', () => {
  for (const kind of ['design', 'demo', 'native']) {
    const html = read('out/' + kind + '.html')
    const scripts = [...html.matchAll(/<script>([\s\S]+?)<\/script>/g)]
    assert.equal(scripts.length, 3)
    for (const [, js] of scripts)
      assert(html.includes("'sha256-" + createHash('sha256').update(js).digest('base64') + "'"))
    assert(!html.includes("'unsafe-eval'"))
    assert(!html.includes('<script src='))
  }
})
