// Each device remembers one opaque reply ID per chat. Titles, timestamps,
// settings changes and message bodies are deliberately not part of this key.
function saveSeenResults(p) {
  remember('seenResults.' + p.host, Object.fromEntries(p.seenResults))
}
function syncSeenResults(p, threads, known) {
  if (!p.seenResults) {
    const saved = fromStore('seenResults.' + p.host, null)
    p.seenResults = new Map(Object.entries(saved || {}))
    if (!saved) {
      // Start from the first complete, paged snapshot. Existing history is
      // quiet, but a turn in flight at startup can still finish as unread.
      for (const t of threads) if (t.completedTurn) p.seenResults.set(t.id, t.completedTurn)
      saveSeenResults(p)
      return
    }
  }
  const before = p.seenResults.size
  for (const id of p.seenResults.keys()) if (!known.has(id)) p.seenResults.delete(id)
  let changed = before !== p.seenResults.size
  // The foreground stream can finish before the list supplies its reply ID.
  // A later turn in the same chat must never inherit that acknowledgement.
  if (p.seenAhead?.size) {
    for (const id of p.seenAhead.keys()) if (!known.has(id)) p.seenAhead.delete(id)
    for (const t of threads) {
      const rev = p.seenAhead.get(t.id)
      if (rev == null || t.rev < rev) continue
      p.seenAhead.delete(t.id)
      if (rev === t.rev && t.completedTurn) {
        p.seenResults.set(t.id, t.completedTurn)
        changed = true
      }
    }
  }
  if (changed) saveSeenResults(p)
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
    if (ahead ? !resultReady(c) : !unreadResult(c, p)) return
    const tree = $('#tree')
    if (!viewingLatest(c)) {
      // The reader can scroll up between the list and the final body.
      const row = tree?.querySelector('.chat-row.active')
      if (!ahead && row && !row.querySelector('.unread-result'))
        uiTree.patch(tree, macs().map(macList).join(''))
      return
    }
    if (ahead) {
      p.seenAhead ??= new Map()
      p.seenAhead.set(c.remote, c.loaded)
      return
    }
    p.seenResults.set(c.remote, c.completedTurn)
    saveSeenResults(p)
    if (tree?.querySelector('.unread-result')) uiTree.patch(tree, macs().map(macList).join(''))
  })
}
