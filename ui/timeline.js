// The last screen follows incoming text only if the reader really was at the
// end. Selection, editing and a manual scroll take precedence over a stream.
function endDistance(el) {
  return Math.max(0, el.scrollHeight - el.clientHeight - el.scrollTop)
}
function savePosition(view = $('.transcript')) {
  if (!view) return null
  const editing = document.activeElement
  const typing =
    ['draft', 'assistant-note', 'provider-reply', 'worker-answer', 'queue-text'].includes(editing?.id) &&
    !!editing.value
  const sel = window.getSelection()
  const selecting = sel && !sel.isCollapsed && view.contains(sel.anchorNode)
  const bottom = endDistance(view) <= 3 && !typing && !selecting
  const pos = { room: view.__room, top: view.scrollTop, bottom }
  if (!bottom && view.scrollTop > 0) {
    // Anchor on the first visible message, also across history pagination and resizing.
    const wrap = view.getBoundingClientRect()
    const children = view.querySelector('.real-thread')?.children
    if (children?.length) {
      let lo = 0,
        hi = children.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (children[mid].getBoundingClientRect().bottom <= wrap.top) lo = mid + 1
        else hi = mid
      }
      const node = children[lo]
      if (node?.dataset.msg) {
        pos.node = node
        pos.offset = node.getBoundingClientRect().top - wrap.top
      }
    }
  }
  return pos
}
function restorePosition(view, pos, c) {
  if (!view) return
  const same = pos && pos.room === view.__room
  let top = same ? pos.top : 0
  if (c?.restoreScroll != null) top = c.restoreScroll
  else if (same && pos.bottom) top = view.scrollHeight
  else if (same && pos.node?.isConnected && view.contains(pos.node))
    top =
      view.scrollTop +
      pos.node.getBoundingClientRect().top -
      view.getBoundingClientRect().top -
      pos.offset
  else if (!same && (c?.live || s.assistant)) top = view.scrollHeight
  const bounded = Math.min(top, Math.max(0, view.scrollHeight - view.clientHeight))
  if (Math.abs(view.scrollTop - bounded) > 1) view.scrollTop = bounded
  updateJump(view)
}
function updateJump(view) {
  const button = $('[data-a="latest"]')
  if (!button || !view) return
  button.hidden = endDistance(view) < 40
}
function onThreadScroll(e) {
  updateJump(e.currentTarget)
}
// Android resizes the WebView for the IME. By the time the resize event
// fires the old bottom looks like a manual scroll into history.
let phoneThread, phoneSizer
function followKeyboard(view) {
  if (!android() || phoneThread === view) return
  phoneSizer?.disconnect()
  phoneThread = view
  if (!view) return
  let height = view.clientHeight
  phoneSizer = new ResizeObserver(() => {
    const before = height
    height = view.clientHeight
    if (!height || !view.isConnected) return
    const wasAtBottom = view.scrollHeight - before - view.scrollTop <= 3
    if (before > height && wasAtBottom && window.getSelection()?.isCollapsed)
      view.scrollTop = view.scrollHeight
    updateJump(view)
  })
  phoneSizer.observe(view)
}
function jumpLatest() {
  const view = $('.transcript')
  if (!view) return
  view.scrollTo({
    top: view.scrollHeight,
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
  })
}
function jumpButton() {
  return (
    `<button class="jump-latest" data-a="latest" hidden aria-label="${tr("К последнему сообщению")}" title="${tr("К последнему сообщению")}">` +
    icon('arrow-down', 16) +
    '</button>'
  )
}
function commandRow(title, id, key, error = false) {
  return `<details data-msg="${key}" data-trace="${id}" class="command-detail">
    <summary class="action-note ${error ? 'step-failed' : ''}">${icon(error ? 'circle-alert' : 'terminal', 14)}<span>${esc(title)}</span>${icon('chevron-right', 12)}</summary>
    <div class="trace-body" data-independent></div>
  </details>`
}
function durationText(ms) {
  return ms == null
    ? ''
    : ms < 1000
      ? ms + tr(" мс")
      : ms < 60000
        ? (ms / 1000).toLocaleString(appLocale(), { maximumFractionDigits: 1 }) + tr(" с")
        : Math.floor(ms / 60000) + tr(" мин ") + Math.floor((ms % 60000) / 1000) + tr(" с")
}
function traceHTML(d) {
  const block = (name, body, kind) =>
    !body
      ? ''
      : `<section class="trace-part ${kind}"><header><span>${name}</span>${btn('copy-trace', 'copy', tr("Скопировать · ") + name, '', 13)}</header><pre tabindex="0">${esc(body)}</pre></section>`
  const tone = d.exitCode == null ? '' : d.exitCode === 0 ? 'ok' : 'fail'
  const state = d.done
    ? d.exitCode == null
      ? tr("Завершено")
      : tr("Код выхода ") + Number(d.exitCode)
    : tr("В работе")
  const meta = [
    durationText(d.durationMs),
    d.redacted ? tr("Часть данных скрыта") : '',
    d.truncated ? tr("Вывод сокращён") : '',
  ]
    .filter(Boolean)
    .join(' · ')
  return `<div class="trace-content">${block(tr("Команда"), d.command, 'trace-command')}${block(tr("Вывод"), d.output, 'trace-output')}
    <footer><span class="${tone}">${esc(state)}</span>${hint(meta)}</footer></div>`
}
async function loadTrace(el) {
  const box = el.querySelector('.trace-body')
  if (!box) return
  clearTimeout(box._next)
  const ticket = (box._serial = (box._serial || 0) + 1)
  if (!el.open) {
    box.replaceChildren()
    uiTree.dirty(box)
    return
  }
  const chat = current(),
    p = hostOf(chat)
  if (!chat || !p || !el.isConnected) return
  if (!box.firstChild) uiTree.patch(box, `<div class="trace-loading">${tr("Загружаю…")}</div>`)
  const alive = () => box.isConnected && el.open && ticket === box._serial && current()?.id === chat.id
  try {
    const d = await rpc(p, { type: 'chat', id: chat.remote, command: Number(el.dataset.trace) })
    if (!alive()) return
    const pre = box.querySelector('.trace-output pre')
    const follow = !pre || pre.scrollHeight - pre.scrollTop <= pre.clientHeight + 3
    uiTree.patch(box, traceHTML(d))
    const output = box.querySelector('.trace-output pre')
    if (follow && pre && output) output.scrollTop = output.scrollHeight
    if (!d.done && el.closest('.job-list'))
      box._next = setTimeout(() => {
        if (alive() && el.closest('.job-list[open]')) loadTrace(el)
      }, 850)
  } catch {
    if (alive())
      uiTree.patch(
        box,
        `<div class="trace-loading">${tr("Не удалось загрузить команду.")} ` +
          act('retry-trace', tr("Повторить")) +
          '</div>',
      )
  }
}
document.addEventListener(
  'toggle',
  (e) => {
    if (e.target.matches?.('details[data-trace]')) loadTrace(e.target)
    if (e.target.matches?.('.tool-group')) paintSteps(e.target)
    if (e.target.matches?.('.job-list') && !e.target.open)
      for (const child of e.target.querySelectorAll('details[data-trace][open]')) child.open = false
  },
  true,
)
// Long sessions can have thousands of commands behind a few summaries.
// Only build the expandable command rows while their group is open.
function paintSteps(el) {
  const box = el.querySelector('.step-list')
  if (!box) return
  const key = esc(el.dataset.msg)
  const lines = el.open && el.closest('.real-thread')?.__steps?.get(key)
  const html = lines
    ? lines
        .map((v) =>
          v.command
            ? commandRow(v.title, v.command, key + '-cmd-' + v.command, v.error)
            : `<div class="action-note ${v.error ? 'step-failed' : ''}">${icon(v.error ? 'circle-alert' : 'check', 13)}<span>${esc(v.title)}</span>${v.count > 1 ? hint('× ' + v.count) : ''}</div>`,
        )
        .join('')
    : ''
  uiTree.patch(box, html)
}
function stepLine(list, key, groups) {
  const lines = []
  const notes = new Map()
  let failed = 0
  for (const step of list) {
    const title = step.text === 'Выполнена команда на Маке' ? tr("Команда в терминале") : toolLabel(step.text)
    const error = /не выполнена|не внесены|отклонен|^ошибка|^сбой|^failed/i.test(step.text)
    if (error) failed++
    const last = !step.command && notes.get(title)
    if (last) last.count++
    else {
      const row = { title, error, count: 1, command: step.command }
      if (!step.command) notes.set(title, row)
      lines.push(row)
    }
  }
  const n = list.length
  const summary = n === 1 ? lines[0].title : tr("Действия агента")
  const badge =
    failed > 0 && n > 1 ? `<span class="step-failed">${icon('circle-alert', 13)} ${failed}</span>` : ''
  const lead = `${icon('terminal', 14)}<span>${esc(summary)}</span>`
  if (n === 1)
    return lines[0].command
      ? commandRow(summary, lines[0].command, key, !!failed)
      : `<div data-msg="${key}" class="action-note ${failed ? 'step-failed' : ''}">${lead}</div>`
  groups.set(key, lines)
  // The first command and the growing group share a disclosure. Give the
  // group its own container so the independent trace body is replaced.
  return `<details data-msg="${key}" class="tool-group">
  <summary>${lead}<span class="step-count">${n}</span>${badge}${icon('chevron-right', 13)}</summary>
  <div class="step-list" data-keep="steps-${key}" data-independent></div>
  </details>`
}
function assistantMessage(text, key) {
  return agentText(text).replace('<div class=', () => `<div data-msg="${esc(key)}" class=`)
}
// Leave the wire messages and their positions intact for the next cursor,
// older pages, panel links and open command details. Before build 16, an
// interrupted answer has no item ID. Only repair an apparent split word
// across tool rows in that case, never across user or notice boundaries.
function transcriptRows(messages) {
  let rows = messages,
    previous = -1
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]
    if (m.role === 'tool') continue
    if (m.role !== 'assistant') {
      previous = -1
      continue
    }
    const a = rows[previous]
    const joined =
      a &&
      (a.item != null || m.item != null
        ? a.item === m.item
        : messages[i - 1].role === 'tool' &&
          /^(?:[а-яё]{2}|[a-z]{2})$/.test(a.text.slice(-1) + m.text[0]))
    if (joined) {
      if (rows === messages) rows = messages.slice()
      rows[previous] = { ...a, text: a.text + m.text }
      rows[i] = null
    } else previous = i
  }
  // Filter after reassembly. Nulls preserve wire offsets and let adjacent
  // tool calls share a disclosure when a marker was the only text.
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (row?.role !== 'assistant') continue
    const text = answers.visibleAnswer(row.text)
    if (text === row.text) continue
    if (rows === messages) rows = messages.slice()
    rows[i] = text ? { ...row, text } : null
  }
  return rows
}
function messageHistory(c, groups) {
  const past = c.older || []
  const all = transcriptRows(past.length ? past.concat(c.messages) : c.messages)
  const start = Math.max(0, (c.archived || 0) - past.length)
  let html = ''
  for (let i = 0; i < all.length; i++) {
    const m = all[i]
    if (!m) continue
    const key = esc(c.id) + '-' + (start + i)
    if (m.role === 'notice' && m.profile_offer) {
      html += showProfileOffer(hostOf(c), m, key)
    } else if (m.role === 'notice' && m.visual) {
      html += visualMarkup(c.hostId, c.remote, m)
    } else if (m.role === 'notice' && m.panel) {
      html += panelLink(c, m, key, start + i)
    } else if (m.role === 'tool') {
      let end = i + 1
      while (end < all.length && (!all[end] || all[end].role === 'tool')) end++
      html += stepLine(all.slice(i, end).filter(Boolean), key, groups)
      i = end - 1
    } else if (m.role === 'assistant') {
      html += assistantMessage(m.text, c.id + '-' + (start + i))
    } else if (m.role === 'user') {
      html += `<div data-msg="${key}" class="bubble">${esc(m.text)}</div>`
    } else html += `<div data-msg="${key}" class="action-note">${icon('info', 14)}${esc(m.role === 'notice' ? hostNotice(m.text) : m.text)}</div>`
  }
  return html
}
function paintMessages(el, c) {
  // Prepare the next room before replacing any nodes. Even two chats
  // with identical text must not share open details or command handlers.
  const groups = new Map()
  uiTree.patch(el, typedMessages(c, groups), el.__chat !== c.id)
  el.__chat = c.id
  el.__steps = groups
  for (const group of el.querySelectorAll('.tool-group[open]')) paintSteps(group)
  el.__tail = c.messages?.at(-1)?.text
}
// The host has verified the cursor and says that the only text change
// is an append to the last answer.
function paintAppend(body, c, delta) {
  const m = c.messages.at(-1)
  if (m?.role !== 'assistant' || !m.text || m.text.includes('::browser-complete')) return false
  const key = c.id + '-' + ((c.archived || 0) + c.messages.length - 1)
  let last = body.lastElementChild
  if (last?.classList.contains('working-note')) last = last.previousElementSibling
  if (last?.dataset.msg !== key || !last.classList.contains('agent-text')) return false
  paintTextDelta(last, body.__tail, m.text, delta, key)
  body.__tail = m.text
  return true
}
function liveMessages(c, appendOnly = false, delta) {
  const body = $('.real-thread')
  if (!body || body.__chat !== c.id || s.assistant) return
  const view = body.parentElement
  // A loading view has no reading position. A focused draft must not
  // pin the first real page of a long conversation to its top.
  const position = body.firstElementChild?.classList.contains('chat-opening') ? null : savePosition(view)
  if (!appendOnly || !paintAppend(body, c, delta)) {
    paintMessages(body, c)
    syncVisuals()
  }
  restorePosition(view, position, c)
}
