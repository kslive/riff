// The server owns the queue. Address rows by nonce, even if another Mac has just
// edited them or the agent has advanced to the next turn.
function draftCanSteer(c) {
  const d = c.delivery,
    t = c.lastSession
  if (!d?.steer || !t) return false
  const opts = turnSettings(c),
    team = workerOptions(c)
  return (
    (c.modelChoice ?? c.model ?? '') === (t.model ?? '') &&
    activeMode(c) === t.permissionMode &&
    !!c.plan === !!t.plan &&
    opts.effort === (t.effort || '') &&
    opts.serviceTier === (t.serviceTier || '') &&
    !!team.delegate === d.delegate &&
    (team.delegate === 'auto') === d.automatic &&
    JSON.stringify(team.workers) === JSON.stringify(d.workers)
  )
}
function queueShortcut() {
  return desktop() || /Mac/.test(navigator.platform) ? '⌘Enter' : 'Ctrl+Enter'
}
function immediateButton(action, steer, key, disabled = false) {
  const text = steer ? tr("Отправить сейчас") : tr("Прервать и отправить")
  const touch = android()
  const title = text + (key && !touch ? ' · ' + key : '')
  const label = touch
    ? `<span>${steer ? tr("Сразу") : tr("Прервать")}</span>`
    : key
      ? `<span>${text}</span><kbd>${key}</kbd>`
      : ''
  return `<button data-a="${esc(action)}" class="queue-now${steer ? '' : ' interrupt'}" aria-label="${title}" title="${title}" ${disabled ? 'disabled' : ''}>
    ${icon(steer ? 'corner-down-right' : 'circle-stop', 13)}${label}</button>`
}
function queueEditor(edit, stale, busy) {
  const label = stale ? tr("В черновик") : tr("Сохранить")
  return `<div class="queue-editor" data-keep="edit-${esc(edit.nonce)}">
    ${stale ? `<small>${tr("Очередь изменилась. Можно сохранить правку в черновик.")}</small>` : ''}
    <textarea id="queue-text" aria-label="${tr("Изменить сообщение в очереди")}" rows="2">${textareaText(edit.text)}</textarea>
    <div>${act('queue-cancel', tr("Отмена"))}<button data-a="queue-save" ${busy ? 'disabled' : ''}>${label}</button></div>
  </div>`
}
function queueList(c) {
  const echo = immediateEcho(c)
  const pending = (c.outgoing || []).filter((item) => item.queued)
  const rows = (echo ? c.queueItems.slice(1) : c.queueItems || []).concat(
    pending.map((item) => ({ nonce: item.nonce, text: item.label, replyTo: item.replyTo, pending: !item.accepted, source: item })),
  ),
    edit = c.queueEdit
  const busy = busySending(c)
  const orphan =
    edit && !rows.some((item) => item.nonce === edit.nonce && item.text === edit.original)
  const items = rows
    .map((item, i) => {
      const id = item.nonce
      if (!orphan && edit?.nonce === id) return queueEditor(edit, false, busy)
      const sending = item.pending || (!i && !echo && c.delivery?.busy) || c.queuePending === 'send:' + id
      const key = !i ? queueShortcut() : ''
      const files = item.files || []
      const title = [item.text, files.join(' · ')].filter(Boolean).join('\n')
      const gallery = photoGroup(c, item.source || item, title)
      const caption = gallery ? gallery.caption : item.text
      const labels = gallery ? gallery.files.map((file) => file.name) : files
      return `<div class="queue-row" data-keep="queued-${esc(c.id)}-${esc(id)}">
      <span class="queue-state">${icon('list-end', 14)}<span>${sending ? tr("Отправляю…") : tr("В очереди")}</span>${rows.length > 1 ? `<b>${i + 1}</b>` : ''}</span>
      ${gallery?.html || ''}
      ${item.replyTo ? act('quote-jump:' + item.replyTo.index, icon('corner-up-left', 14), 'queue-quote', quoteLabel(item.replyTo)) : ''}
      ${caption || labels.length ? `<button class="queue-preview" title="${esc(title)}" aria-expanded="${c.queueExpanded === id}" data-a="queue-expand:${esc(id)}">${esc(caption)}${labels.length ? `<span>${icon('paperclip', 11)} ${esc(labels.join(' · '))}</span>` : ''}</button>` : '<span class="grow"></span>'}
      ${
        sending || item.managed || item.source
          ? ''
          : `<div class="queue-tools">
        ${btn('queue-edit:' + id, 'pencil', tr("Изменить сообщение"), '', 13)}
        ${btn('queue-remove:' + id, 'trash-2', tr("Убрать из очереди"), '', 13)}
      </div>${c.permission || !c.delivery?.active ? '' : immediateButton('queue-send:' + id, item.steer, key, !!busy)}`
      }
    </div>`
    })
    .join('')
  if (!items && !orphan) {
    return c.working && c.queued && !c.delivery
      ? `<div class="queue-count">${icon('list-end', 14)} ${tr("В очереди")} · ${Number(c.queued)}</div>`
      : ''
  }
  return `<section aria-label="${tr("Очередь сообщений")}" class="queue-list">${orphan ? queueEditor(edit, true, busy) : ''}${items}</section>`
}
function queueMode(c) {
  return c.working && !c.parent && !c.local
}
function draftHint(working) {
  return working ? tr("Написать в очередь…") : tr("Написать сообщение…")
}
function sendLabel(working, help = '') {
  return working ? (android() ? tr("В очередь") : tr("В очередь · Enter") + help) : tr("Отправить")
}
function syncQueue(c) {
  const box = $('#chat-queue')
  if (!box || !c || c.id !== s.id || s.assistant) return
  const draft = !!(c.draft?.trim() || c.files?.length)
  const working = queueMode(c)
  const input = $('#draft'),
    send = $('.composer [data-a="send"]')
  const now =
    working &&
    c.delivery?.active &&
    !readingFiles(c) &&
    draft &&
    !c.queued &&
    !c.queueItems?.length &&
    !c.outgoing?.some((item) => item.queued) &&
    !c.permission &&
    !s.voice &&
    !/^\/[\w-]+(?:\s|$)/.test(c.draft)
  const steer = now && draftCanSteer(c)
  const hint = steer ? tr("Без очереди") : tr("С прерыванием")
  const help = now ? ` · ${queueShortcut()} — ${steer ? tr("сразу") : tr("прервать и отправить")}` : ''
  const label = sendLabel(working, help)
  if (send && send.title !== label) {
    send.title = label
    send.setAttribute('aria-label', label)
    const glyph = working ? 'list-end' : 'arrow-up'
    if (send.querySelector('use')?.getAttribute('href') !== '#i-' + glyph) send.innerHTML = icon(glyph, 18)
  }
  if (input) {
    const placeholder = draftHint(working)
    if (input.placeholder !== placeholder) input.placeholder = placeholder
  }
  const key = [
    c.id,
    c.delivery?.revision,
    c.queued,
    c.working,
    c.permission?.id,
    c.queuePending,
    immediateEcho(c)?.nonce,
    c.outgoing?.filter((item) => item.queued).map((item) => item.nonce + (item.accepted ? '+' : '')),
    c.submitting,
    c.queueExpanded,
    c.queueEdit?.nonce,
  ].join('|')
  if (key !== box.__queueKey) {
    box.__queueKey = key
    uiTree.patch(box, queueList(c))
    syncPhotos()
  }
  const shortcut = $('#queue-shortcut')
  if (!shortcut) return
  if (!now) return uiTree.patch(shortcut, '')
  const immediate = android()
    ? immediateButton('send-now', steer, '', busySending(c))
    : `<span class="queue-hint${steer ? '' : ' interrupt'}" title="${esc(label)}"><kbd>${queueShortcut()}</kbd><span>${hint}</span></span>`
  uiTree.patch(shortcut, immediate)
}
function busySending(c) {
  return !!(c.queuePending || c.delivery?.busy || c.submitting)
}
function sendImmediate(c) {
  if (!c?.agentChat || c.submitting || c.queuePending) return
  if (c.delivery?.busy) return toast(tr("Сообщение уже отправляется"))
  // The keyboard always invokes the visible queue action, even with a draft.
  if (c.queued || c.queueItems?.length) {
    const first = c.queueItems?.[0]
    if (first) return changeQueue(c, 'send', first.nonce)
    if (c.queued) toast(tr("Список очереди пока недоступен на этом Маке"))
    return
  }
  // An accepted queue item may still be waiting for its editable host row.
  // The shortcut belongs to that row, never to a different draft.
  if (c.outgoing?.some((item) => item.queued)) return
  if (readingFiles(c) || (!c.draft.trim() && !c.files?.length)) return
  if (!c.working) return action('send')
  if (c.permission) return toast(tr("Сначала ответь на запрос агента"))
  if (!c.delivery?.active) return toast(tr("Отправка сейчас недоступна на этом Маке"))
  if (submitCommand(c)) return
  return sendTurn(c, { now: c.delivery.active, interrupt: !draftCanSteer(c) })
}
async function changeQueue(c, action, nonce) {
  if (!c?.agentChat || c.queuePending) return
  const edit = c.queueEdit
  if (action === 'cancel') {
    c.queueEdit = null
    syncQueue(c)
    return $('#draft')?.focus()
  }
  if (action === 'save') {
    if (!edit) return
    nonce = edit.nonce
  }
  const row = c.queueItems?.find((item) => item.nonce === nonce)
  if (action === 'save' && (!row || row.text !== edit.original)) {
    if (edit.replyTo && (c.draft || c.files?.length || c.replyTo))
      return toast(tr("Сначала отправь или очисти текущий черновик"))
    c.queueEdit = null
    if (edit.replyTo) c.replyTo = edit.replyTo
    editDraft(c, [c.draft, edit.text].filter(Boolean).join('\n'))
    if (edit.replyTo) draw()
    return
  }
  if (!row) return
  if (action === 'expand') {
    c.queueExpanded = c.queueExpanded === nonce ? null : nonce
    return syncQueue(c)
  }
  if (row.managed) return toast(tr("Это поручение ассистента"))
  if (action === 'edit') {
    if (edit) return $('#queue-text')?.focus()
    c.queueEdit = { nonce, original: row.text, text: row.text, replyTo: row.replyTo }
    syncQueue(c)
    return $('#queue-text')?.focus()
  }
  if (!['save', 'remove', 'send'].includes(action)) return
  if (action === 'send') {
    if (c.permission) return toast(tr("Сначала ответь на запрос агента"))
    if (!c.delivery?.active || c.delivery.busy || c.submitting) return
    if (edit?.nonce === nonce) return toast(tr("Сохрани правку перед отправкой"))
  }
  if (action === 'save' && !edit.text.trim() && !row.files?.length) return toast(tr("Введи сообщение"))
  const p = hostOf(c)
  if (!p || p.host !== c.hostId || p.offline) return toast(tr("Мак не в сети"))
  c.queuePending = action + ':' + nonce
  syncQueue(c)
  const latest = () => ls.runs.find((r) => r.id === c.id)
  try {
    await rpc(p, {
      type: 'queue',
      id: c.remote,
      action: action === 'save' ? 'edit' : action,
      nonce,
      expectedText: row.text,
      ...(action === 'save' ? { text: edit.text } : {}),
      ...(action === 'send' ? { now: c.delivery.active, interrupt: !row.steer } : {}),
    })
    if (action === 'save' && latest()?.queueEdit === edit) latest().queueEdit = null
  } catch (e) {
    toast(e.message || tr("Не удалось изменить очередь"))
  } finally {
    // A poll sent before the action can still describe the previous
    // queue. Read again after it completes before re-enabling the row.
    const previous = p.pendingBodies?.get(c.id)
    if (previous) await previous
    if (latest()) await loadBody(latest(), true)
    const updated = latest()
    if (updated) updated.queuePending = null
    if (updated && current() === updated) {
      syncQueue(updated)
      if (!updated.queueEdit && !s.popup && !s.assistant && !s.terminal)
        $('#draft')?.focus({ preventScroll: true })
    }
  }
}
