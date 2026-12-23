import assert from 'node:assert/strict'
import { pilot } from './pilot.mjs'

const engine = process.argv[2] || 'webkit'
await pilot(engine, async ({ page, goto }) => {
  await goto('dark')
  await page.setViewportSize({ width: engine === 'webkit' ? 1260 : 390, height: 820 })
  const results = await page.evaluate(async () => {
    closePanel()
    const c = current()
    const host = hostOf(c)
    host.local = false
    host.chatEpoch = 1
    host.offline = false
    host.snapshot = { assistant: { sessions: [], rooms: [] }, chats: [], runs: [], progressPaging: true }
    host.profiles = [{ id: 'codex', label: 'Codex', tools: 'codex', models: ['demo'] }]
    ls.peers = [host]
    const rows = [{ title: 'Проверка', step: 2, total: 3 }]
    const bytes = new TextEncoder().encode(JSON.stringify(rows))
    const split = bytes.findIndex((byte) => byte > 127) + 1
    const part = (offset, end) => ({
      body: fileBytes(bytes.subarray(offset, end)),
      offset,
      revision: 'r',
      size: bytes.length,
    })
    const fresh = () => ({ runsRevision: 'r', runsPart: part(0, split) })
    rpc = async () => ({ changed: true })
    const obsolete = fresh()
    const stale = await completeRunIndex(host, obsolete, 1)
    rpc = async () => part(split)
    const update = fresh()
    const ok = await completeRunIndex(host, update, 1)
    const deleted = await completeRunIndex(host, fresh(), 0)
    const archived = () => ({ chats: [{id:'live',updated:2}], pastRevision:'r',pastPart:part(0,split) })
    rpc = async (_, q) => q.pastPart?.offset === split ? part(split) : {changed:true}
    const index = archived()
    if (!await completeChats(host,index,1) || index.chats[1].title !== rows[0].title) throw Error('Missing archived chat')
    const cached = {chats: [{id:'new',updated:3}],pastSame:true,pastRevision:'r'}
    const peerSnapshot = host.snapshot
    host.snapshot = index
    if (!await completeChats(host,cached,1) || cached.chats[0].id !== 'new' ||
        cached.chats[1].title !== rows[0].title || cached.chats.length !== 2) throw Error('Bad chat cache')
    host.snapshot = peerSnapshot
    rpc = async () => ({changed:true})
    if (await completeChats(host,archived(),1)) throw Error('Stale chat page')
    if (!await completeChats(host,{chats:[]},1)) throw Error('Legacy server')
    rpc = async () => part(split - 1)
    let invalid = false
    try {
      await completeRunIndex(host, fresh(), 1)
    } catch {
      invalid = true
    }

    const at = Date.now() - 60000
    const start = { type: 'run.start', at, estimates: 'explicit', title: 'Validation' }
    const a = { type: 'ticket.add', at, id: 'T01', title: 'Check', estimateMin: 5, status: 'done' }
    const b = { ...a, id: 'T02', title: 'Review', status: 'working' }
    const log = { type: 'activity.add', id: 'A1', at, text: 'Archived note' }
    const live = { type: 'activity.add', id: 'A2', at: at + 100, text: 'Live note' }
    const cursor = { generation: 7, pages: 3, skip: 3 }
    const events = [{ ...start, eventArchive: cursor }, a, b, live]
    Object.assign(c, {
      hostId: host.host,
      live: true,
      local: false,
      agentChat: true,
      remote: 'test',
      status: 1,
      progressStatus: 1,
      hasProgress: true,
      working: true,
      profile: 'codex',
      offer: null,
      permission: null,
      question: '',
      loaded: 1,
      turnRev: 1,
      rev: 9,
      page: 0,
      firstPage: 1,
      older: [],
      messages: [],
      draft: '',
      events,
      updated: at + 100,
    })
    ls.runs = [c]
    Object.assign(s, {
      live: true,
      panel: 'progress',
      popup: '',
      rightSize: 440,
      nav: false,
      full: false,
      all: false,
      ask: false,
      assistant: false,
    })
    refreshAll = () => {}
    let resolve
    const delayed = new Promise((ok) => {
      resolve = ok
    })
    rpc = async () => delayed
    const switched = panelRow(c)
    includeProgressHistory(switched)
    includeProgressHistory(null)
    resolve({ id: 'test', generation: 7, page: 0, events: [start, a] })
    await new Promise((ok) => setTimeout(ok, 0))
    const ignored = progressHistory === null
    const calls = []
    const second = new Promise((ok) => {
      window.completeHistory = ok
    })
    rpc = async (_, { progressPage }) => {
      if (!progressPage) return {}
      const { page } = progressPage
      calls.push(page)
      if (page === 1) await second
      if (page === 1) return { ...progressPage, events: [], hostOnly: true }
      const receipt = { ...log, id: 'H1', host: true, text: 'Auto receipt' }
      return { ...progressPage, events: page ? [b, receipt, log] : [start, a] }
    }
    draw()
    sendState(true)
    window.inspectArchive = () => {
      const row = pluginData().runs.find((r) => r.remote === 'test')
      return {
        calls,
        history: row.events.map((v) => v.id),
        pages: row.restoredPages,
        length: c.events.length,
        generation: c.events[0].eventArchive.generation,
      }
    }
    return { stale, obsolete: !!obsolete.runs, ok, rows: update.runs, deleted, invalid, ignored }
  })
  assert.deepEqual(results, {
    stale: false,
    obsolete: false,
    ok: true,
    rows: [{ title: 'Проверка', step: 2, total: 3 }],
    deleted: false,
    invalid: true,
    ignored: true,
  })
  const panel = page.frameLocator('#plugslot iframe')
  const meter = panel.locator('[role="progressbar"]')
  await meter.waitFor({ timeout: 8000 })
  assert.equal(await meter.getAttribute('aria-valuenow'), '50')
  await panel.getByText('Live note', { exact: true }).first().waitFor({ state: 'attached' })
  assert.equal(await panel.getByText('Archived note', { exact: true }).count(), 0)
  await page.evaluate(() => window.completeHistory())
  await panel.getByText('Archived note', { exact: true }).first().waitFor({ state: 'attached' })
  assert.equal(await meter.getAttribute('aria-valuenow'), '50')
  const state = await page.evaluate(() => window.inspectArchive())
  assert.equal(await panel.getByText('Auto receipt').count(), 0)
  assert.deepEqual(state.calls, [0, 1, 2])
  assert.deepEqual(state.history.slice(1), ['T01', 'T02', 'H1', 'A1', 'A2'])
  assert.deepEqual([state.pages, state.length, state.generation], [3, 4, 7])
  console.log(
    engine,
    'PASS split UTF-8, stale responses, switch, live step totals and archived activity',
  )
})
