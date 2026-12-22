// The cursor always belongs to the recent window. Archived rows are an
// immutable prefix. Keep their absolute positions for command and file links.
function hasHistoryGap(c) {
  return c?.page >= (c?.firstPage || 1)
}
// The selected Mac's snapshot is already local. Never borrow the previous
// chat's messages, even while the first read is still in flight.
function openingHistory(c) {
  const host = ls.peers.find((p) => p.host === c.hostId)
  const offline = !host || host.offline
  const label = offline
    ? tr("Мак не в сети")
    : c.bodyRetryAt
      ? tr("Не удалось получить историю с Мака")
      : tr("Загружаю историю…")
  const retry = !offline && c.bodyRetryAt
    ? act('retry-body', icon('refresh-cw', 13) + tr("Повторить загрузку истории"), 'history-status')
    : ''
  const preview = c.status === 3 ? answers.preview(c.lastPublic) : ''
  const excerpt = preview
    ? '<div class="opening-preview">' + esc(preview) + '</div>'
    : offline || c.bodyRetryAt
      ? ''
      : '<div class="opening-lines" aria-hidden="true"><i></i><i></i><i></i></div>'
  return `<div class="chat-opening">
    <div class="opening-state" role="status">${agentIcon(c.provider, 15)}<span>${esc(c.hostLabel)} · ${label}</span></div>
    ${excerpt}${retry}
  </div>`
}
function historyNotice(c) {
  if (!hasHistoryGap(c)) return ''
  return c.historyError
    ? act('retry-history', icon('refresh-cw', 13) + tr("Повторить загрузку истории"), 'history-status')
    : `<div class="history-status" role="status">${tr("Загружаю историю…")}</div>`
}
function historyStart(block, page, first) {
  // Servers before 17 return a single page and no lower bound.
  const from = block?.fromPage ?? block?.page
  if (
    block?.page !== page ||
    !Number.isSafeInteger(from) ||
    from < first ||
    from > page ||
    !Array.isArray(block.messages) ||
    !block.messages.length
  )
    return 0
  return from
}
function advanceArchive(c, session, first, block) {
  const archived = session.archived || 0,
    moved = archived - (c.archived || 0)
  c.firstPage = first || 1
  const from = block && historyStart(block, session.pages, c.firstPage)
  if (from && from === c.lastSession?.pages + 1 && block.messages.length === moved && c.page !== undefined) {
    // The host has the final, possibly amended text of the rows it flushed.
    c.older = (c.older || []).concat(block.messages)
  } else if (moved > 0 && moved < c.messages.length && c.page !== undefined) {
    // When the server flushes complete rows that we already have, keep
    // them locally. Don't discard an in-flight read of the older prefix.
    c.older = (c.older || []).concat(c.messages.slice(0, moved))
  } else if (c.page === undefined || moved !== 0) {
    c.page = session.pages || 0
    c.older = []
    c.historyError = false
    if (from && hasHistoryGap(c)) {
      c.page = from - 1
      c.older = block.messages
    }
  }
  c.archived = archived
}
function showHistory(c) {
  const body = $('.real-thread')
  if (body?.__chat !== c.id || s.assistant) return
  const view = body.parentElement
  const position = savePosition(view)
  const height = view.scrollHeight
  paintMessages(body, c)
  syncVisuals()
  // At scrollTop zero the first row can be the loading notice. A group
  // of tool calls can also grow across the boundary and change its key.
  if (!position.bottom && !position.node?.isConnected) position.top += view.scrollHeight - height
  restorePosition(view, position, c)
}
async function loadHistory(c, retry = false) {
  if (!hasHistoryGap(c) || (c.historyError && !retry) || !s.live || s.assistant) return
  const host = ls.peers.find((p) => p.host === c.hostId)
  if (!host || host.offline || current()?.id !== c.id || $('.real-thread')?.__chat !== c.id) return
  const pending = (host.pendingHistory ??= new Set())
  if (pending.has(c.id)) return
  pending.add(c.id)
  if (retry) {
    c.historyError = false
    showHistory(c)
  }
  // Snapshot refreshes replace chat objects, including while a reply is
  // streaming. Never write into a previous instance or a different chat.
  const visible = () => {
    const active = current()
    if (
      s.live &&
      !s.assistant &&
      active?.id === c.id &&
      ls.peers.includes(host) &&
      $('.real-thread')?.__chat === c.id
    )
      return active
  }
  try {
    let active = visible()
    while (active && hasHistoryGap(active) && !host.offline) {
      const start = active.page
      let page = start
      const chunks = []
      const began = performance.now()
      // On older servers collect several pages before painting, rather
      // than moving the viewport once for every handful of tool events.
      let failed = false
      do {
        const part = await rpc(host, {
          type: 'chat',
          id: c.remote,
          page,
          history: true,
        }).catch(() => null)
        active = visible()
        if (!active || active.page !== start) return
        const from = historyStart(part, page, active.firstPage || 1)
        if (!from) {
          failed = true
          break
        }
        page = from - 1
        chunks.push(part.messages)
      } while (page >= active.firstPage && performance.now() - began < 150 && chunks.length < 128)
      // Preserve pages already received if the next one is unavailable.
      if (chunks.length)
        active.older = chunks
          .reverse()
          .flat()
          .concat(active.older || [])
      active.page = page
      active.historyError = failed && !host.offline
      reconcileOutgoing(active)
      showHistory(active)
      if (failed) return
    }
  } finally {
    pending.delete(c.id)
    // An unusually large burst may have rotated the entire recent window.
    const active = visible()
    if (active && hasHistoryGap(active) && !active.historyError && !host.offline) loadHistory(active)
  }
}
