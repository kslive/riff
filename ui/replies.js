// A reply is part of the chat draft, never part of its editable text.
// Only send the reference. The owning Mac reads the original public row.
function replyReference(chat, quote) {
  if (quote) return { chat, index: quote.index, role: quote.role, through: quote.through }
}
function supportsReplies(peer) {
  if (peer?.snapshot?.messageReplies) return true
  toast(tr("Для ответов на сообщения обнови Riff на этом Маке"))
  return false
}
function replyButton(index) {
  return Number.isSafeInteger(index)
    ? btn('message-reply:' + index, 'corner-up-left', tr("Ответить"), 'reply-action', 16)
    : ''
}
function quoteAuthor(quote, editing = false) {
  if (quote.role === 'user') return editing ? tr("Ответ на ваше сообщение") : tr("Вы")
  return editing ? tr("Ответ ассистенту") : tr("Ассистент")
}
// A stream update may redraw hundreds of immutable rows. Parse each
// Markdown excerpt once and let it go when the row leaves the transcript.
const replyExcerpts = new WeakMap()
function quoteExcerpt(quote) {
  const cached = replyExcerpts.get(quote)
  if (cached !== undefined) return cached
  const text = quote.role === 'assistant' ? answers.preview(quote.text) || quote.text : quote.text
  const excerpt = text.replace(/\s+/g, ' ').trim()
  replyExcerpts.set(quote, excerpt)
  return excerpt
}
function quoteLabel(quote) {
  return [tr("Перейти к сообщению"), quoteAuthor(quote), quoteExcerpt(quote)].join(' · ')
}
function messageQuote(quote, editing = false) {
  if (!quote?.text) return ''
  const content = `<b>${esc(quoteAuthor(quote, editing))}</b><span dir="auto">${esc(quoteExcerpt(quote))}</span>`
  return Number.isSafeInteger(quote.index)
    ? act('quote-jump:' + quote.index, content, 'message-quote', quoteLabel(quote))
    : `<span class="message-quote">${content}</span>`
}
function replyBanner(room) {
  if (!room?.replyTo) return ''
  return `<div class="reply-banner" role="group" aria-label="${esc(quoteAuthor(room.replyTo, true))}">
    ${icon('corner-up-left', 18)}${messageQuote(room.replyTo, true)}
    ${btn('cancel-reply', 'x', tr("Отменить ответ"), '', 17)}</div>`
}
function selectReply(index) {
  const room = s.assistant ? assistantRoom() : current()
  if (!room || room.parent) return
  let quote = null
  if (index !== null) {
    if (!supportsReplies(s.assistant ? assistantMac() : hostOf(room))) return
    const body = $('.real-thread')
    // A streaming append can bypass the last render's cached transcript.
    // Resolve against the latest received rows at the moment of selection.
    const base = (room.archived || 0) - (room.older?.length || 0)
    const row = s.assistant
      ? assistantHistory().messages?.find((m) => m.index === index)
      : body?.__chat === room.id && transcriptIndex(room).all[index - base]
    if (!['user', 'assistant'].includes(row?.role) || !row.text?.trim())
      return toast(tr("Исходное сообщение недоступно"))
    const text = row.role === 'assistant' ? answers.visibleAnswer(row.text) : row.text
    quote = { index, role: row.role, text: text.trim().slice(0, 640).replace(/[\uD800-\uDBFF]$/, '') }
    if (row.through != null) quote.through = base + row.through
  }
  if (room.retry?.restored) room.retry.restored.edited = true
  room.replyTo = quote
  draw()
  $(s.assistant ? '#assistant-note' : '#draft')?.focus({ preventScroll: true })
}

// Keep one navigation per visible conversation. A tap on another quote,
// switching rooms or losing the connection must not scroll the new chat.
async function jumpToReply(index) {
  const view = $('.transcript')
  if (!view || !Number.isSafeInteger(index) || index < 0) return
  const ticket = (view.__replyJump = {})
  const active = () => view.isConnected && view.__replyJump === ticket
  const locate = () => view.querySelector(`[data-a="message-reply:${index}"]`)?.parentElement
  const body = view.querySelector('.real-thread')
  if (body && !locate()) {
    let c = current()
    if (!c || body.__chat !== c.id) return
    if (index < (c.archived || 0) - (c.older?.length || 0)) toast(tr("Загружаю историю…"))
    while (index < (c.archived || 0) - (c.older?.length || 0) && hasHistoryGap(c)) {
      const page = c.page
      await loadHistory(c, true, true)
      c = current()
      if (!active() || !c || body.__chat !== c.id) return
      if (c.historyError || c.page >= page) break
    }
    if (index >= (c.archived || 0) - (c.older?.length || 0)) {
      paintMessages(body, c, { room: c.id, msg: c.id + '-' + index, jump: true })
      syncVisuals()
    }
  }
  const row = locate()
  if (!row) return toast(tr("Исходное сообщение недоступно"))
  const offset = Math.max(12, (view.clientHeight - row.offsetHeight) * 0.38)
  view.scrollTop += row.getBoundingClientRect().top - view.getBoundingClientRect().top - offset
  updateJump(view)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const tint = 'color-mix(in srgb, var(--blue) 17%, transparent)'
  row.animate([{ backgroundColor: tint }, { backgroundColor: tint, offset: reduced ? 0.99 : 0.25 }, {}],
    { duration: reduced ? 600 : 1450, easing: 'ease-out' })
}

// Leave edge swipes, horizontal code/table scrolling, text selection and
// vertical reading to the web view. Nothing in the thread changes height.
function installReplySwipe() {
  let drag
  const clear = () => {
    if (drag?.row) {
      drag.row.style.removeProperty('translate')
      drag.row.classList.remove('reply-drag', 'reply-ready')
    }
    drag = null
  }
  document.addEventListener('touchstart', (e) => {
    clear()
    if (e.touches.length !== 1 || s.nav || s.popup || s.preview || !window.getSelection()?.isCollapsed) return
    if (e.target.closest('button,a,pre,.snippet,.answer-table,input,textarea')) return
    const row = e.target.closest('.bubble, .agent-text')
    const button = row?.querySelector(':scope > .reply-action')
    if (!button) return
    const { clientX: x, clientY: y } = e.touches[0]
    const bounds = app.getBoundingClientRect()
    if (x - bounds.left < 26 || bounds.right - x < 26) return
    drag = { row, button, x, y }
  }, { passive: true })
  document.addEventListener('touchmove', (e) => {
    if (!drag) return
    const dx = drag.x - e.touches[0].clientX, dy = Math.abs(drag.y - e.touches[0].clientY)
    if (e.touches.length !== 1 || dy > 30 || dx < -8 || (dy > 8 && dy > dx / 2)) return clear()
    if (dx < 8 && !drag.moving) return
    drag.moving = true
    drag.row.classList.add('reply-drag')
    drag.row.classList.toggle('reply-ready', dx >= 54)
    drag.row.style.translate = -Math.min(49, Math.max(0, dx * 0.66)) + 'px 0'
  }, { passive: true })
  document.addEventListener('touchcancel', clear, { passive: true })
  document.addEventListener('touchend', (e) => {
    if (!drag) return
    const { button, x, y, moving } = drag
    const { clientX, clientY } = e.changedTouches[0]
    clear()
    if (moving && button.isConnected && x - clientX >= 54 && Math.abs(y - clientY) < 30 &&
        window.getSelection()?.isCollapsed) action(button.dataset.a, button)
  }, { passive: true })
}
