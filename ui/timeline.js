// The last screen follows incoming text only if the reader really was at the
// end. Selection, editing and a manual scroll take precedence over a stream.
function endDistance(el) {
  return Math.max(0, el.scrollHeight - el.clientHeight - el.scrollTop)
}
function editingDraft(el = document.activeElement) {
  return el?.id === 'draft' && (el.value !== el.__entryValue || el.selectionStart !== el.value.length)
}
function atThreadEnd(view) {
  if (!view || view.__moreRecent || endDistance(view) > 3) return false
  const sel = window.getSelection()
  return !sel || sel.isCollapsed || !view.contains(sel.anchorNode)
}
function firstVisible(count, top, box) {
  let lo = 0,
    hi = count
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (box(mid).bottom <= top) lo = mid + 1
    else hi = mid
  }
  return lo
}
function firstVisibleRow(rows, top) {
  return firstVisible(rows.length, top, (i) => rows[i].getBoundingClientRect())
}
// Keep the same character throughout a drag. Repeatedly choosing the
// first word on a newly wrapped line walks backwards through the text.
const reflowLines = new WeakMap()
function readingLine(node, top, scroll) {
  if (!node.matches('.formatted,.bubble')) return
  const held = reflowLines.get(node)
  if (held?.scroll === scroll && node.contains(held.target)) return held
  const block = node.children[firstVisibleRow(node.children, top)] || node
  const rows = block.classList.contains('answer-table') && block.querySelector('table')?.rows
  const row = rows && rows[firstVisibleRow(rows, top)]
  if (row) return { target: row, offset: row.getBoundingClientRect().top - top }
  if (!block.matches('p,.bubble')) return { target: block, offset: block.getBoundingClientRect().top - top }
  // The old column can be entirely outside a newly narrowed window.
  // Search by height, including inline Markdown and split text nodes.
  // Keep the text node and offset since moving a pane resets live Ranges.
  let target = block
  const range = document.createRange()
  while (target?.nodeType === Node.ELEMENT_NODE && target.firstChild) {
    const children = target.childNodes
    const index = children.length === 1
      ? 0
      : firstVisible(children.length, top, (i) => {
          range.selectNodeContents(children[i])
          return range.getBoundingClientRect()
        })
    target = children[index]
  }
  if (target?.nodeType !== Node.TEXT_NODE) return
  const at = firstVisible(target.length, top, (i) => {
    range.setStart(target, i)
    range.collapse(true)
    const box = range.getBoundingClientRect()
    // A clipped sliver of the previous line can rewrap into several
    // lines in a narrow pane. Anchor the first mostly visible line.
    return { bottom: box.top + box.height / 2 }
  })
  range.setStart(target, at)
  range.collapse(true)
  const box = range.getBoundingClientRect()
  if (box.height) return { target, at, offset: box.top - top }
}
function readingBox(node, line) {
  if (!line || !node.contains(line.target)) return
  if (line.at == null) return line.target.getBoundingClientRect()
  if (line.at > line.target.length) return
  const range = document.createRange()
  range.setStart(line.target, line.at)
  range.collapse(true)
  return range.getBoundingClientRect()
}
function savePosition(view = $('.transcript'), reflow = false) {
  if (!view) return null
  const editing = document.activeElement
  const typing =
    !!editing?.value &&
    (editingDraft(editing) ||
      ['assistant-note', 'provider-reply', 'queue-text'].includes(editing.id))
  const bottom = !typing && atThreadEnd(view)
  const pos = { room: view.__room, top: Math.max(0, view.scrollTop), bottom }
  if (!bottom) {
    // Anchor on the first visible message, also across history pagination and resizing.
    const wrap = view.getBoundingClientRect()
    const children = view.querySelector('.real-thread')?.children
    if (children?.length) {
      let lo = firstVisibleRow(children, wrap.top)
      // At the upper edge the loading notice may be the first visible
      // element. Groups can also change their key as pages join.
      for (; lo < children.length; lo++) {
        const node = children[lo]
        if (!node.dataset.msg) continue
        const rect = node.getBoundingClientRect()
        const offset = rect.top - wrap.top
        if (!pos.node) {
          pos.node = node
          pos.msg = node.dataset.msg
          pos.offset = offset
          if (reflow && offset < 0 && rect.bottom > wrap.top)
            pos.line = readingLine(node, wrap.top, pos.top)
        } else {
          pos.next = { msg: node.dataset.msg, offset }
          break
        }
      }
    }
  }
  return pos
}
function restorePosition(view, pos, c) {
  if (!view) return
  const same = pos && pos.room === view.__room
  let top = same ? pos.top : 0
  if ((same && pos.bottom) || (!same && (c?.live || s.assistant))) {
    if (view.__moreRecent && c) showNewest(view, c)
    top = view.scrollHeight
  } else if (same && pos.msg) {
    let node = pos.node, offset = pos.offset
    if (!node?.isConnected || !view.contains(node)) {
      const rows = [...(view.querySelector('.real-thread')?.children || [])]
      node = rows.find((row) => row.dataset.msg === pos.msg)
      if (!node && pos.next) {
        node = rows.find((row) => row.dataset.msg === pos.next.msg)
        offset = pos.next.offset
      }
    }
    if (node) {
      const box = readingBox(node, pos.line)
      const y = box?.height ? box.top - pos.line.offset : node.getBoundingClientRect().top - offset
      top = view.scrollTop + y - view.getBoundingClientRect().top
    }
  }
  const bounded = Math.max(0, Math.min(top, view.scrollHeight - view.clientHeight))
  if (Math.abs(view.scrollTop - bounded) > 1) view.scrollTop = bounded
  if (same && pos.line && top === bounded)
    reflowLines.set(pos.node, { ...pos.line, scroll: view.scrollTop })
  updateJump(view)
}
function updateJump(view) {
  scheduleResultRead()
  const button = $('[data-a="latest"]')
  if (!button || !view) return
  button.hidden = !view.__moreRecent && endDistance(view) < 40
}
function onThreadScroll(e) {
  const view = e.currentTarget
  updateJump(view)
  scheduleHistory(view)
}
// Compare with the previous height. After a keyboard resize the old bottom
// otherwise looks like a manual scroll into history.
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
    const wasAtBottom = !view.__moreRecent && view.scrollHeight - before - view.scrollTop <= 3
    if (before > height && wasAtBottom && window.getSelection()?.isCollapsed)
      view.scrollTop = view.scrollHeight
    updateJump(view)
  })
  phoneSizer.observe(view)
}
// Android moves the native WebView with the IME. Reserve its hidden top at
// rest so the DOM, taps and caret all agree. Only measure at transition
// boundaries. Returning physical pixels keeps the frame loop out of JS.
window.coveImeLayout = (pixels) => {
  const scale = window.devicePixelRatio || 1
  const inset = pixels ? pixels / scale + 'px' : ''
  if (surface.style.paddingTop !== inset) {
    surface.style.paddingTop = inset
    surface.toggleAttribute('data-ime', !!pixels)
    positionPopup()
    geometry()
  }
  const view = $('.transcript')
  const composer = $('.compose-wrap')
  if (!view || !composer || s.nav || s.popup || !composer.offsetHeight) return []
  const box = view.getBoundingClientRect()
  const frame = app.getBoundingClientRect()
  const px = (value) => Math.round(value * scale)
  return [
    px(box.left),
    px(box.right),
    px(box.top - frame.top),
    px(frame.bottom - composer.getBoundingClientRect().top),
    !view.__moreRecent && view.scrollHeight > view.clientHeight && endDistance(view) <= 3 && window.getSelection()?.isCollapsed,
  ]
}
function jumpLatest() {
  const view = $('.transcript')
  if (!view) return
  if (view.__moreRecent) showNewest(view, current())
  // On long jumps WebKit can outrun its painted tiles for several frames.
  const animate = endDistance(view) <= view.clientHeight && motionAllowed()
  view.scrollTo({
    top: view.scrollHeight,
    behavior: animate ? 'smooth' : 'auto',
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
function assistantMessage(text, key, c, index) {
  return agentText(text, c).replace('<div class="agent-text formatted">', () =>
    `<div data-msg="${esc(key)}" class="agent-text formatted">${replyButton(index)}`)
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
      a && !m.thinking?.summary &&
      (a.item != null || m.item != null
        ? a.item === m.item
        : messages[i - 1].role === 'tool' &&
          /^(?:[а-яё]{2}|[a-z]{2})$/.test(a.text.slice(-1) + m.text[0]))
    if (joined) {
      if (rows === messages) rows = messages.slice()
      rows[previous] = { ...a, text: a.text + m.text, through: i }
      rows[i] = null
    } else previous = i
  }
  // Filter after reassembly. Nulls preserve wire offsets and let adjacent
  // tool calls share a disclosure when a marker was the only text.
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    // The decision lives in Progress. Preserve failures, command details
    // and ordinary messages that happen to name the same tool.
    if (row?.role === 'tool' && !row.command && !row.thinking?.summary && !row.error &&
        /^(?:mcp__cove__|cove[.:/])?progress_question$/.test(row.text)) {
      if (rows === messages) rows = messages.slice()
      rows[i] = null
      continue
    }
    if (row?.role !== 'assistant') continue
    const text = answers.visibleAnswer(row.text)
    if (text === row.text) continue
    if (rows === messages) rows = messages.slice()
    rows[i] = text ? { ...row, text } : null
  }
  return rows
}
function stoppedTurn(c, message, key) {
  const results = resultList(c).length
    ? act('paused-results', esc(tr("Открыть результаты в Прогрессе")) + icon('chevron-right', 14))
    : ''
  const update = c.afterStop ? `<p><b>${esc(tr("Прогресс"))}</b> · ${esc(c.afterStop)}</p>` : ''
  if (c.limitPause && c.live && !c.parent) {
    const control = limitControl(hostOf(c), c)
    if (control)
      return `<section class="paused-turn limit-pause" data-msg="${key}"><strong>${icon('circle-alert', 15)}${esc(tr("Лимит запросов исчерпан"))}</strong>${control}${update}${results}</section>`
  }
  return `<section class="paused-turn" role="status" data-msg="${key}"><strong>${icon('circle-alert', 15)}${esc(tr("Задача на паузе"))}</strong><p>${esc(hostNotice(message))}</p>${update}${results}</section>`
}
function transcriptIndex(c) {
  const past = c.older || []
  const all = transcriptRows(past.length ? past.concat(c.messages) : c.messages)
  // Old Orca transcripts stored image inspections as plain assistant rows.
  // Keep the wire offsets and don't swallow live answers or user text.
  const imported = c.remote?.startsWith('chat-in-orca-')
  const imageAction = (row) =>
    row?.role === 'assistant' && row.item == null && row.text === 'Viewed image'
  // Window by rendered messages, not raw tool events. A command group or
  // a series of image inspections always stays on one side of the cut.
  const starts = []
  const images = new Map()
  for (let i = 0; i < all.length; i++) {
    if (!all[i]) continue
    starts.push(i)
    if (all[i].role === 'tool') {
      // A new summary belongs exactly where it appeared, between groups.
      while (i + 1 < all.length && (!all[i + 1] ||
        (all[i + 1].role === 'tool' && !all[i + 1].thinking?.summary?.trim()))) i++
    } else if (imported && imageAction(all[i])) {
      const first = i
      while (imageAction(all[i + 1])) i++
      images.set(first, i)
    }
  }
  return { all, starts, images, past: c.older, recent: c.messages }
}
function thinkingNote(phase, key) {
  const summary = phase?.summary?.trim()
  if (!summary) return ''
  const ms = phase.durationMs
  const label = icon('brain', 14) + '<span>' + tr("Размышление") + (ms ? ' · ' + esc(durationText(ms)) : '') + '</span>'
  return '<details data-msg="' + key + '-thought" class="thinking-note action-note"><summary>' +
    label + icon('chevron-right', 13) + '</summary><div>' + esc(summary) + '</div></details>'
}
function messageHistory(c, groups, viewport) {
  // Only a scroll inside the same immutable prefix and cursor can reuse
  // the index. A new body or an archive read may merge adjacent groups.
  const cached = viewport?.shift && viewport.previous?.index
  const index = cached && cached.past === c.older && cached.recent === c.messages
    ? cached : transcriptIndex(c)
  const { all, starts, images } = index
  const start = Math.max(0, (c.archived || 0) - (c.older?.length || 0))
  const [from, to] = viewport ? historyRange(viewport, c, start, starts) : [0, starts.length]
  if (viewport) viewport.range.index = index
  let html = ''
  for (let line = from; line < to; line++) {
    const i = starts[line]
    const m = all[i]
    const key = esc(c.id) + '-' + (start + i)
    if (m.thinking) html += thinkingNote(m.thinking, key)
    if (m.role === 'notice' && m.skill_offer) {
      html += skillOffer(hostOf(c), m.skill_offer, key)
    } else if (m.role === 'notice' && m.profile_offer) {
      html += showProfileOffer(hostOf(c), m, key)
    } else if (m.role === 'notice' && m.visual) {
      html += visualMarkup(c.hostId, c.remote, m)
    } else if (m.role === 'notice' && m.panel) {
      html += panelLink(c, m, key, start + i)
    } else if (m.role === 'tool') {
      const end = starts[line + 1] ?? all.length
      html += stepLine(all.slice(i, end).filter(Boolean), key, groups)
    } else if (images.has(i)) {
      const last = images.get(i)
      // Anchor at the last image so prepending a page doesn't move the key.
      const anchor = esc(c.id) + '-' + (start + last)
      html += `<div data-msg="${anchor}" class="action-note image-actions">${icon('images', 14)}<span>${esc(tr("Просмотр изображений"))}</span><span class="step-count">${last - i + 1}</span></div>`
    } else if (m.role === 'assistant') {
      html += assistantMessage(m.text, c.id + '-' + (start + i), c, c.parent ? null : start + i)
    } else if (m.role === 'user') {
      // Reuse the outgoing node when the host assigns the transcript offset.
      const nonce = m.nonce || legacyEchoes.get(m)
      const keep = nonce ? ` data-keep="sending-${esc(nonce)}"` : ''
      html += `<div data-msg="${key}"${keep} class="bubble">${replyButton(c.parent ? null : start + i)}${userContent(c, m, m.text)}</div>`
    } else if (m.role === 'notice' && i === all.length - 1 && c.failed && (c.limitPause || c.progressStatus === 2)) {
      html += stoppedTurn(c, m.text, key)
    } else html += `<div data-msg="${key}" class="action-note">${icon('info', 14)}${esc(m.role === 'notice' ? hostNotice(m.text) : m.text)}</div>`
  }
  return html
}
function paintMessages(el, c, position, shift = 0) {
  // Prepare the next room before replacing any nodes. Even two chats
  // with identical text must not share open details or command handlers.
  const groups = new Map()
  const same = el.__chat === c.id
  const opening = !same || el.firstElementChild?.classList.contains('chat-opening')
  const viewport = { previous: same ? el.__range : null, position, shift }
  uiTree.patch(el, typedMessages(c, groups, viewport), !same)
  if (opening && !c.outgoing?.length && !el.firstElementChild?.classList.contains('chat-opening'))
    arrive(el, { opacity: 0.62 })
  syncPhotos()
  el.__range = viewport.range
  el.parentElement.__moreRecent = !!viewport.range?.after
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
  paintTextDelta(last, body.__tail, m.text, delta, key, c, c.parent ? null : (c.archived || 0) + c.messages.length - 1)
  body.__tail = m.text
  return true
}
function liveMessages(c, appendOnly = false, delta, updateComposer) {
  const body = $('.real-thread')
  if (!body || body.__chat !== c.id || s.assistant) return
  const view = body.parentElement
  // A loading view has no reading position. A focused draft must not
  // pin the first real page of a long conversation to its top.
  const position = body.firstElementChild?.classList.contains('chat-opening') ? null : savePosition(view)
  // The pending queue and permission prompts can resize the viewport.
  // Capture the anchor before any of them appears above the input.
  updateComposer?.()
  if (!appendOnly || !paintAppend(body, c, delta)) {
    paintMessages(body, c, position)
    syncVisuals()
  }
  restorePosition(view, position, c)
}
