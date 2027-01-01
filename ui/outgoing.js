// Local echoes live outside the host's transcript, cursor and editable queue.
// A turn acknowledgement alone doesn't mean the corresponding body has arrived.
function startOutgoing(room, nonce, text, files = [], queued = false) {
  const names = files.map((f) => f.name).join(' · ')
  const item = {
    nonce,
    replyTo: room.replyTo,
    label: [text, names].filter(Boolean).join('\n'),
    queued,
    after: (room.archived || 0) + (room.messages?.length || 0),
    rev: room.loaded ?? room.turnRev ?? 0,
  }
  rememberPhotos(item, files)
  room.replyTo = null
  ;(room.outgoing ??= []).push(item)
  return item
}
// The host briefly puts an immediate send at the front of the queue
// while the provider accepts it. Keep the local bubble in the thread.
// A rejected steer becomes a regular editable row once busy clears.
function immediateEcho(room) {
  const head = room.delivery?.busy && room.queueItems?.[0]
  if (head) return room.outgoing?.find((item) =>
    item.nonce === head.nonce && !item.queued && !item.failed)
}
// Preserve the DOM identity of a matched legacy echo without changing
// transcript data, or keeping old messages alive after history eviction.
const legacyEchoes = new WeakMap()
function reconcileOutgoing(room, history = room) {
  const restored = room.retry?.restored
  if (!room.outgoing?.length && !restored) return
  const items = restored ? [restored, ...room.outgoing] : room.outgoing
  const match = (nonce) => items.find((item) => item.nonce === nonce)
  for (const row of room.queueItems || []) {
    const item = match(row.nonce)
    if (item) {
      item.seen = true
      inheritPhotos(row, item)
    }
  }
  const archived = history.archived || 0
  const recent = history.messages || []
  const older = history.older || []
  const from = Math.min(...items.map((item) => item.after))
  for (let i = Math.max(from, archived - older.length); i < archived + recent.length; i++) {
    const m = i < archived ? older[older.length + i - archived] : recent[i - archived]
    if (m.role !== 'user' && m.role !== 'notice') continue
    let item = m.nonce && match(m.nonce)
    // Older Macs do not echo a nonce. Only consume new, matching user rows,
    // once each, even if the same text was sent more than once.
    if (!m.nonce && m.role === 'user' && room.agentChat) {
      item = items.find((v) =>
        !v.seen && i >= v.after && room.loaded > v.rev && m.text === v.label,
      )
      if (item) {
        legacyEchoes.set(m, item.nonce)
        for (const v of items) if (v.label === m.text) v.after = Math.max(v.after, i + 1)
      }
    }
    if (item) {
      item.seen = true
      if (m.role === 'user') inheritPhotos(m, item)
    }
  }
  const held = immediateEcho(room)
  room.outgoing = room.outgoing.filter((item) => !item.seen || item === held)
  // The host may have committed the turn before the connection dropped.
  // Only undo our own rollback, never an edit made after the failure.
  if (restored?.seen) {
    const { files } = room.retry
    room.retry = null
    const clearQuote = !restored.edited && restored.replyTo && room.replyTo === restored.replyTo
    if (clearQuote) room.replyTo = null
    if (room.agentChat) {
      if (!restored.edited && room.draft === restored.draft) editDraft(room, '', false)
      if (files.length || clearQuote) {
        room.files = room.files.filter((file) => !files.includes(file))
        if (current() === room && !s.assistant) draw()
      }
    } else if (!restored.edited && room.text === restored.draft) {
      room.text = ''
      if (room.target === restored.target) room.target = null
      const el = $('#assistant-note')
      if (el && room === assistantRoom()) {
        el.value = ''
        growDraft(el)
        if (clearQuote) $('.reply-banner')?.remove()
      }
    }
  }
}
// Reserve the activity line on the same paint as the local echo. Delivery
// is not execution: only a live host state can expose the stop action.
function delivering(room) {
  return room.outgoing?.findLast(item => !item.failed && !item.queued)
}
function deliveryLabel(item) {
  return item.accepted ? tr("Отправлено") : tr("Отправляю…")
}
function turnActivity(c) {
  if (c.permission) return ''
  const running = c.status === 1
  const item = !running && delivering(c)
  if (!running && !item) return ''
  const label = item ? deliveryLabel(item)
    : c.resumeWaiting ? tr("Чат Codex занят в другом окне. Жду освобождения…")
    : c.thinkingSince ? tr("Думает…") : tr("В работе")
  const stop = running
    ? btn('agent-stop', 'circle-stop', tr("Остановить"), '', 18)
    : '<span class="btn" aria-hidden="true"></span>'
  return `<div class="working-note" data-keep="activity-${esc(c.id)}" role="status"><span class="turn-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="${item ? 'delivery-label' : 'activity-label'}">${esc(label)}</span><div class="spacer"></div>${stop}</div>`
}
function outgoingBubbles(room) {
  return (room.outgoing || [])
    .filter((item) => !item.queued)
    .map((item) => {
      const status = item.failed ? tr("Отправка не подтверждена") :
        deliveryLabel(item)
      const pending = !item.failed && !item.accepted
      const retry = item.failed
        ? `<div class="outgoing-recover">${status}${act('recover-draft:' + item.nonce, tr("В черновик"))}</div>`
        : ''
      return `<div class="bubble outgoing" data-keep="sending-${esc(item.nonce)}" role="status"${pending ? ' aria-busy="true"' : ''} title="${esc(status)}">${userContent(room, item, item.label)}${retry}</div>`
    }).join('')
}
// Preserve an independent next draft. A failed message can be brought back
// with its original files and request ID, without sending it a second time.
function restoreOutgoing(room, item) {
  const { draft, files, retry, target } = item.failed
  if (room.replyTo) return false
  if (room.agentChat) {
    if (room.draft || room.files?.length || readingFiles(room)) return false
    room.files = [...files]
    editDraft(room, draft, false)
  } else {
    if (room.text || room.target) return false
    room.text = draft
    room.target = target
  }
  const { nonce, label, after, rev, replyTo } = item
  room.replyTo = replyTo
  room.retry = { ...retry, restored: { nonce, label, after, rev, draft, target, replyTo } }
  room.outgoing = room.outgoing.filter((v) => v !== item)
  return true
}
function failOutgoing(room, item, draft) {
  if (item.seen) return
  item.queued = false
  item.failed = { ...draft, retry: room.retry }
  room.retry = null
  return restoreOutgoing(room, item)
}
function recoverDraft(nonce) {
  const room = s.assistant ? assistantRoom() : current()
  const item = room?.outgoing?.find((v) => v.nonce === nonce && v.failed)
  if (!item || room.submitting || room.pending) return
  if (!restoreOutgoing(room, item))
    return toast(tr("Сначала отправь или очисти текущий черновик"))
  draw()
  $(s.assistant ? '#assistant-note' : '#draft')?.focus({ preventScroll: true })
}
