// The cursor always belongs to the recent window. Archived rows are an
// immutable prefix. Keep their absolute positions for command and file links.
function hasHistoryGap(c) {
  return c?.page >= (c?.firstPage || 1)
}
// Keep real, overlapping rows on screen. A fling can reach the end of the
// current window before the next animation frame. There must still be text
// there, even if a remote page is slow.
const historyRows = 300
const historyStep = 120
function historyRange(viewport, c, base, starts) {
  const { previous, position, shift } = viewport
  const last = Math.max(0, starts.length - historyRows)
  let from = last
  if (previous && position && !position.bottom && position.room === c.id) {
    const indexOf = (absolute) => {
      let a = 0, b = starts.length
      while (a < b) {
        const i = (a + b) >> 1
        if (base + starts[i] < absolute) a = i + 1
        else b = i
      }
      return a
    }
    const prior = indexOf(previous.first)
    if (shift) from = prior + shift
    else {
      // The visible row may have moved by thousands of positions in an
      // old server's single reply. Its absolute wire position never changes.
      const key = position.msg || ''
      const number = key.startsWith(c.id + '-') ? Number(key.slice(c.id.length + 1)) : NaN
      const anchor = Number.isSafeInteger(number) ? indexOf(number) : prior
      if (previous.after) from = prior
      if (base < previous.base && !previous.before) from = Math.min(from, prior - historyStep)
      if (position.jump || anchor < from || anchor >= from + historyRows) from = anchor - historyStep
    }
    from = Math.min(last, Math.max(0, from))
  }
  const to = Math.min(starts.length, from + historyRows)
  viewport.range = { first: base + (starts[from] || 0), base, before: from > 0, after: to < starts.length }
  return [from, to]
}
function showNewest(view, c) {
  const body = view.querySelector('.real-thread')
  if (!c || body?.__chat !== c.id) return
  paintMessages(body, c, null)
  syncVisuals()
}
function nearHistoryStart(view) {
  return view.scrollTop <= Math.max(480, view.clientHeight * 2)
}
function scheduleHistory(view) {
  if (!s.live || s.assistant || view.__historyFrame || !view.querySelector('.real-thread')) return
  view.__historyFrame = requestAnimationFrame(() => {
    view.__historyFrame = 0
    if (!view.isConnected || s.assistant || !s.live) return
    const body = view.querySelector('.real-thread')
    const c = current()
    if (!c || body?.__chat !== c.id || view.__room !== c.id) return
    const range = body.__range
    if (nearHistoryStart(view)) {
      if (range?.before) showHistory(c, -historyStep)
      else if (hasHistoryGap(c)) loadHistory(c)
    } else if (range?.after && endDistance(view) < view.clientHeight * 2)
      showHistory(c, historyStep)
  })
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
// A busy Mac can flush more than the entire recent window while a read is
// in flight. Its delta then contains only the newest part of the rotation.
// Bridge the gap before publishing the new cursor. Older hosts may return
// a block that overlaps the previous archive, so trim by absolute position.
async function bridgeRotation(p, c, reply, epoch) {
  const first = (c.lastSession?.pages ?? -1) + 1
  const moved = (reply.session.archived || 0) - (c.archived || 0)
  const last = reply.session.pages || 0
  if (!first || last < first || moved <= c.messages.length || c.page === undefined) return true
  const floor = reply.firstPage || 1
  if (floor > first || current()?.id !== c.id || s.assistant) return true
  const blocks = []
  let page = last
  while (page >= first) {
    let part = page === last ? reply.history : null
    if (!part) part = await rpc(p, {
      type: 'chat', id: c.remote, history: true, page, maxPages: page - first + 1,
    })
    if (p.chatEpoch !== epoch || !ls.peers.includes(p) || current()?.id !== c.id || s.assistant)
      return false
    const from = historyStart(part, page, floor)
    if (!from) throw Error('Invalid history rotation')
    blocks.push(part.messages)
    page = from - 1
  }
  const messages = blocks.reverse().flat()
  if (messages.length < moved) throw Error('Incomplete history rotation')
  reply.history = { page: last, fromPage: first, messages: messages.slice(-moved) }
  return true
}
function advanceArchive(c, session, first, block) {
  const archived = session.archived || 0,
    moved = archived - (c.archived || 0)
  c.firstPage = first || 1
  const from = block && historyStart(block, session.pages, c.firstPage)
  if (from && from === c.lastSession?.pages + 1 && block.messages.length === moved && c.page !== undefined) {
    // The host has the final, possibly amended text of the rows it flushed.
    c.older = (c.older || []).concat(block.messages)
  } else if (moved > 0 && moved <= c.messages.length && c.page !== undefined) {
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
function showHistory(c, shift = 0) {
  const body = $('.real-thread')
  if (body?.__chat !== c.id || s.assistant) return
  const view = body.parentElement
  const position = savePosition(view)
  const height = view.scrollHeight
  paintMessages(body, c, position, shift)
  syncVisuals()
  // At scrollTop zero the first row can be the loading notice. A group
  // of tool calls can also grow across the boundary and change its key.
  if (!shift && !position.bottom && !position.node?.isConnected) position.top += view.scrollHeight - height
  restorePosition(view, position, c)
}
function needsHistory(c) {
  const body = $('.real-thread')
  if (body?.__chat !== c.id || body.__range?.before) return false
  // Prefetch a short prefix once. More pages are demand-driven, even
  // when loadBody is invoked repeatedly by an active provider.
  return !c.older?.length || c.archived <= 240 || nearHistoryStart(body.parentElement)
}
async function loadHistory(c, retry = false, jumping = false) {
  if (!hasHistoryGap(c) || (c.historyError && !retry) || !s.live || s.assistant) return
  if (!retry && !needsHistory(c)) return
  const host = ls.peers.find((p) => p.host === c.hostId)
  if (!host || host.offline || current()?.id !== c.id || $('.real-thread')?.__chat !== c.id) return
  const pending = (host.pendingHistory ??= new Map())
  if (pending.has(c.id)) return pending.get(c.id)
  const read = readEarlier(host, c, retry, jumping)
  pending.set(c.id, read)
  try {
    await read
  } finally {
    pending.delete(c.id)
  }
}
async function readEarlier(host, c, retry, jumping) {
  const epoch = host.chatEpoch
  if (retry && !jumping) {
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
      host.chatEpoch === epoch &&
      $('.real-thread')?.__chat === c.id
    )
      return active
  }
  try {
    let active = visible()
    if (active && hasHistoryGap(active) && !host.offline) {
      const start = active.page
      let page = start
      const chunks = []
      const began = performance.now()
      const maxPages = jumping ? 128 : active.archived <= 240 ? 12 : 6
      // On older servers collect several pages before painting, rather
      // than moving the viewport once for every handful of tool events.
      let failed = false
      do {
        const part = await rpc(host, {
          type: 'chat',
          id: c.remote,
          page,
          maxPages: maxPages - (start - page),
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
      } while (page >= active.firstPage && performance.now() - began < 60 && start - page < maxPages)
      // Preserve pages already received if the next one is unavailable.
      if (chunks.length)
        active.older = chunks
          .reverse()
          .flat()
          .concat(active.older || [])
      active.page = page
      active.historyError = failed && !host.offline
      reconcileOutgoing(active)
      if (!jumping || failed) showHistory(active)
      if (failed) return
    }
  } finally {
    // An unusually large burst may have rotated the entire recent window.
    const active = visible()
    if (!jumping && active && hasHistoryGap(active) && !active.historyError && !host.offline && needsHistory(active))
      requestAnimationFrame(() => {
        const latest = visible()
        if (latest) loadHistory(latest)
      })
  }
}
