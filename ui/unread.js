// The cache includes quiet history from first launch. Only replies actually
// viewed on this device may be sent to the Mac that owns the conversation.
function saveSeenResults(p) {
  remember('seenResults.' + p.host, Object.fromEntries(p.seenResults))
  remember('pendingReads.' + p.host, Object.fromEntries([...p.pendingReads].map(([id, r]) => [id, r.turn])))
}
function recordResultRead(p, id, turn) {
  p.seenResults.set(id, turn)
  if (p.pendingReads.get(id)?.turn !== turn) p.pendingReads.set(id, { turn })
}
async function flushResultReads(p) {
  if (
    !s.live ||
    !p.pendingReads?.size ||
    p.sendingReads ||
    !p.snapshot?.resultSync ||
    (p.via && !ls.peers.find((m) => m.host === p.via)?.snapshot?.resultSync)
  )
    return
  p.sendingReads = true
  try {
    for (const [id, read] of p.pendingReads) {
      if (p.offline || p.retrying || p.disconnecting || !ls.peers.includes(p)) break
      if (read.sent || read.retryAt > Date.now()) continue
      try {
        const reply = await rpc(p, { type: 'result_seen', id, completedTurn: read.turn })
        // Only a subsequent snapshot can retire a pending read. A delayed
        // response must never acknowledge a new turn in the same chat.
        read.sent = reply.seen || reply.stale
      } catch {
        // Retry on a later poll without blocking reads in other chats.
        read.retryAt = Date.now() + 2000
      }
    }
  } finally {
    p.sendingReads = false
  }
}
function syncSeenResults(p, threads, known) {
  let changed = false
  if (!p.seenResults) {
    const saved = fromStore('seenResults.' + p.host, null)
    p.seenResults = new Map(Object.entries(saved || {}))
    const pending = fromStore('pendingReads.' + p.host, {})
    p.pendingReads = new Map(Object.entries(pending).map(([id, turn]) => [id, { turn }]))
    if (!saved) {
      // Start from the first complete, paged snapshot. Existing history is
      // quiet, but a turn in flight at startup can still finish as unread.
      for (const t of threads) if (t.completedTurn) p.seenResults.set(t.id, t.completedTurn)
      changed = true
    }
  }
  for (const map of [p.seenResults, p.pendingReads, p.seenAhead]) {
    if (!map) continue
    for (const id of map.keys())
      if (!known.has(id)) {
        map.delete(id)
        changed = true
      }
  }
  for (const t of threads) {
    const pending = p.pendingReads.get(t.id)
    if (pending && (t.resultSeen || t.completedTurn !== pending.turn)) {
      p.pendingReads.delete(t.id)
      changed = true
    }
    // The foreground stream may deliver the final body before the list
    // supplies its opaque reply ID. Match that exact revision only.
    const rev = p.seenAhead?.get(t.id)
    if (rev != null && t.rev >= rev) p.seenAhead.delete(t.id)
    if (!t.completedTurn) continue
    if (t.resultSeen || pending?.turn === t.completedTurn) {
      if (p.seenResults.get(t.id) === t.completedTurn) continue
      p.seenResults.set(t.id, t.completedTurn)
      changed = true
    } else if (rev != null && t.rev === rev) {
      recordResultRead(p, t.id, t.completedTurn)
      changed = true
    }
  }
  if (changed) saveSeenResults(p)
  flushResultReads(p)
}
function resultReady(c) {
  return (
    c.status === 3 &&
    !c.parent &&
    !c.failed &&
    !c.working &&
    !c.submitting &&
    !c.queued &&
    !c.permission &&
    !c.questionPending &&
    c.offer?.status !== 'offered' &&
    !c.activeCommands?.length &&
    !activeWorkers(c).length
  )
}
function unreadResult(c, p) {
  return (
    !!c?.completedTurn &&
    p?.host === c.hostId &&
    p.seenResults?.get(c.remote) !== c.completedTurn &&
    resultReady(c)
  )
}
const resultDot = '<span class="mark unread-result" aria-hidden="true"></span>'
function viewingLatest(c) {
  if (
    !s.live ||
    c.id !== s.id ||
    !windowActive ||
    document.hidden ||
    s.assistant ||
    s.terminal ||
    s.full ||
    s.nav ||
    s.popup ||
    s.prefs ||
    s.preview ||
    workspaceFor(c).active
  )
    return false
  const body = $('.real-thread'),
    view = body?.parentElement
  return body?.__chat === c.id && view.__room === c.id && !!view.clientHeight && atThreadEnd(view)
}
function showResultDot(c, p) {
  // The list can finish before the visible thread. Avoid flashing the dot
  // while following the tail, but don't acknowledge a reply until it loads.
  return unreadResult(c, p) && !viewingLatest(c)
}
let readingResult = false
function scheduleResultRead() {
  if (readingResult || !s.live) return
  const selected = current()
  if (
    !selected?.agentChat ||
    selected.status !== 3 ||
    (!selected.completedTurn && !(selected.loaded > selected.listedRev))
  )
    return
  readingResult = true
  requestAnimationFrame(() => {
    readingResult = false
    const c = current(),
      p = hostOf(c)
    if (!c?.agentChat || !p?.seenResults || p.host !== c.hostId || c.loaded !== c.turnRev) return
    const ahead = c.loaded > c.listedRev && c.lastSession?.status === 'done'
    if (!resultReady(c)) return
    const unread = c.completedTurn && p.seenResults.get(c.remote) !== c.completedTurn
    // Quiet history can still be unread on another device. Share it on
    // actual display, never just because this device downloaded the index.
    const share =
      c.completedTurn && c.resultSeen === false && p.pendingReads.get(c.remote)?.turn !== c.completedTurn
    if (!ahead && !share && !unread) return
    const tree = $('#tree')
    if (!viewingLatest(c)) {
      // The reader can scroll up between the list and the final body.
      const row = tree?.querySelector('.chat-row.active')
      if (!ahead && unread && row && !row.querySelector('.unread-result'))
        uiTree.patch(tree, macs().map(macList).join(''))
      return
    }
    if (ahead) {
      p.seenAhead ??= new Map()
      p.seenAhead.set(c.remote, c.loaded)
      return
    }
    recordResultRead(p, c.remote, c.completedTurn)
    saveSeenResults(p)
    flushResultReads(p)
    if (unread) uiTree.patch($('.nav-tools'), leftShortcuts())
    if (tree?.querySelector('.unread-result')) uiTree.patch(tree, macs().map(macList).join(''))
  })
}
