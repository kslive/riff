// A workbench belongs to a chat and its Mac. The UI keeps view state out of run snapshots.
const documentsByChat = new Map()
function workspaceFor(c) {
  if (!c) return null
  const id = [c.live ? 'host' : 'example', c.hostId, c.id].join('/')
  if (!documentsByChat.has(id)) documentsByChat.set(id, { id, items: [], active: '' })
  return documentsByChat.get(id)
}
function resultList(c) {
  if (!c) return []
  if (!c.live) return c.results || []
  return (c.events || []).filter((e) => e.type === 'deliverable.add' && e.path && /^D\d+$/.test(e.id))
}
function selectedDoc(c = current()) {
  const w = workspaceFor(c)
  return w?.items.find((i) => i.ref === w.active)
}
function terminalIn(c) {
  return c
    ? [...ls.sessions.values()].find(
        (t) =>
          t.chatId === c.id && t.p.host === c.hostId && (!t.closed || s.terminal === t) && !t.detached,
      )
    : null
}
function returnToThread(c = current()) {
  const w = workspaceFor(c)
  hideTerminal()
  if (!w) return
  w.active = ''
  s.enterChat = c.id
}
function tabIcon(name) {
  const ext = name.split('.').pop().toLowerCase()
  if (['mp4', 'm4v', 'mov', 'webm'].includes(ext)) return 'film'
  if (['wav', 'mp3', 'm4a', 'ogg'].includes(ext)) return 'audio-lines'
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) return 'image'
  if (['html', 'htm'].includes(ext)) return 'globe'
  return ['md', 'pdf', 'txt'].includes(ext) ? 'file-text' : 'file-code'
}
function showResults() {
  openPanel('progress', placement('progress').full)
  s.openResults = true
  frameKind = ''
  draw()
}
function compactTabs(layout = getLayout()) {
  return (
    layout.w -
      layout.lw -
      (layout.rail ? 58 : 0) -
      (layout.right && !layout.full ? layout.rw : 0) -
      (pinnedAt('right').length && !small() ? 44 : 0) <
    515
  )
}
// Equal filenames may represent distinct immutable snapshots. Keep the
// Progress number outside the ellipsized name, and only show it on collision.
function docTag(w, d) {
  return w.items.some((item) => item !== d && item.name === d.name) ? d.ref : ''
}
function docLabel(w, d) {
  const tag = docTag(w, d)
  return tag ? tag + ' · ' + d.name : d.name
}
function tabSwitcher(c, p) {
  const w = workspaceFor(c),
    d = selectedDoc(c),
    t = terminalIn(c)
  const row = (id, ic, name, on) =>
    `<div class="result-line">${line('doc-focus:' + id, ic, name, on ? icon('check', 16) : '')}${id === 'chat' ? '' : btn('doc-close:' + id, 'x', id === 'term' ? tr("Скрыть терминал") : tr("Закрыть ") + name, '', 16)}</div>`
  const active = d?.blob
    ? line('doc-save:' + d.ref, 'download', tr("Скачать файл")) +
      (browserFile(d) ? line('doc-external:' + d.ref, 'external-link', tr("Открыть в браузере")) : '') +
      (docSource(d) ? line('doc-code:' + d.ref, 'file-code', docSourceLabel(d)) : '')
    : s.terminal
      ? line('end', 'power', tr("Завершить процесс"))
      : ''
  const additions =
    !t && p?.profiles?.some((v) => v.id === 'shell')
      ? line('terminal', 'square-terminal', tr("Терминал"))
      : ''
  return (
    row('chat', 'message-square', c.title, !d && !s.terminal) +
    (t ? row('term', 'square-terminal', tr("Терминал"), !!s.terminal) : '') +
    w.items.map((i) => row(i.ref, tabIcon(i.name), docLabel(w, i), i === d)).join('') +
    (active || additions ? '<hr>' + active + additions : '')
  )
}
function headContent(c, p, t, layout) {
  const w = workspaceFor(c)
  const terminal = terminalIn(c)
  const hasTabs = terminal || w?.items.length
  const name = c?.title || t?.profile.label || 'Riff'
  const desc = !layout.left && p && !hasTabs ? `<span class="host-caption">${esc(p.name)}</span>` : ''
  if (!hasTabs)
    return `<div class="chat-info" title="${esc([c?.provider, p?.name].filter(Boolean).join(' · '))}"><b class="title">${esc(name)}</b>${desc}</div>`
  if (compactTabs(layout)) {
    const d = selectedDoc(c)
    const trigger = d ? docLabel(w, d) : t ? tr("Терминал") : name
    return act(
      'menu:tabSwitcher',
      (d ? icon(tabIcon(d.name), 16) : t ? icon('square-terminal', 17) : '') +
        '<span class="grow">' +
        esc(trigger) +
        '</span>' +
        icon('chevron-down', 14),
      'compact-tabs',
      tr("Вкладки · ") + trigger,
    )
  }
  const tab = (ref, label, glyph, selected, detail, tag = '') => {
    const main = ref === 'chat'
    return `<div class="work-tab${main ? ' tab-chat' : ''}${selected ? ' current-tab' : ''}">
    <button class="choose-tab" data-a="doc-focus:${esc(ref)}" role="tab" aria-selected="${selected}" title="${esc(detail || label)}" aria-label="${esc(label)}">${icon(glyph, 16)}<span>${esc(label)}</span>${tag ? '<small class="result-ref">' + esc(tag) + '</small>' : ''}</button>
    ${main ? '' : btn('doc-close:' + ref, 'x', ref === 'term' ? tr("Скрыть терминал и оставить процесс") : tr("Закрыть ") + label, 'close-work-tab', 14)}
   </div>`
  }
  return `<div class="work-tabs" role="tablist" aria-label="${tr("Вкладки чата")}">
 ${tab('chat', name, 'message-square', !t && !w.active, p?.name + ' · ' + name)}
 ${terminal ? tab('term', tr("Терминал"), 'square-terminal', !!t, terminal.profile.label + ' · ' + p.name) : ''}
 ${w.items.map((d) => tab(d.ref, d.name, tabIcon(d.name), !t && w.active === d.ref, [p?.name, d.ref, d.title || d.name].filter(Boolean).join(' · '), docTag(w, d))).join('')}</div>`
}
const browserFile = (d) =>
  !!d?.blob && /\.(html?|txt|md|mp4|m4v|mov|webm|webp|jpe?g|png|gif|mp3|wav|m4a|ogg|pdf)$/i.test(d.name)
function headActions(c, p, t) {
  const d = selectedDoc(c)
  if (compactTabs() && (terminalIn(c) || workspaceFor(c)?.items.length)) return ''
  const external = browserFile(d)
  return (
    (t
      ? btn('end', 'power', tr("Завершить процесс"), '', 16)
      : !terminalIn(c) && p
        ? terminalActions(c, p, null)
        : '') +
    (docSource(d)
      ? btn('doc-code:' + d.ref, d.source ? tabIcon(d.name) : 'file-code', docSourceLabel(d), '', 16)
      : '') +
    (d && d.blob
      ? (external
          ? btn('doc-external:' + d.ref, 'external-link', tr("Открыть в браузере"), 'doc-external', 16)
          : '') + btn('doc-save:' + d.ref, 'download', tr("Скачать ") + d.name, 'doc-save', 17)
      : '')
  )
}
function baseBytes(raw) {
  const value = atob(raw)
  const out = new Uint8Array(value.length)
  for (let i = 0; i < value.length; i++) out[i] = value.charCodeAt(i)
  return out
}
function fileBytes(bytes) {
  const segments = []
  for (let i = 0; i < bytes.length; i += 0x6000)
    segments.push(String.fromCharCode(...bytes.subarray(i, i + 0x6000)))
  return btoa(segments.join(''))
}
function sampleResultBlob(ref) {
  if (ref === 'D1') return new Blob([samplePage()], { type: 'text/html' })
  if (ref === 'D2') return new Blob([baseBytes(sampleClip)], { type: 'video/mp4' })
  if (ref === 'D3')
    return new Blob(
      [
        tr("Aurora  /  Проверка Fold\n\n18 из 18 тестов пройдены.\n\n✓ При сгибе сохраняется трек\n✓ Громкость не меняется\n✓ Воспроизведение продолжается в фоне\n"),
      ],
      { type: 'text/plain' },
    )
  throw Error(tr("Нет такого файла"))
}
async function loadPublished(c, e, info) {
  if (!c.live) return sampleResultBlob(e.id)
  const p = hostOf(c)
  if (!p || p.host !== c.hostId || p.offline) throw Error(tr("Мак недоступен"))
  let offset = 0,
    mime = '',
    size = -1
  const parts = []
  do {
    if (info.disposed) throw Error(tr("Загрузка отменена"))
    const block = await rpc(p, { type: 'artifact', id: c.remote, ref: e.id, offset })
    if (offset === 0) {
      mime = block.mime
      size = block.size
    }
    if (
      block.name !== e.path ||
      block.offset !== offset ||
      block.size !== size ||
      block.mime !== mime ||
      !Number.isSafeInteger(size) ||
      size > 128 * 1024 * 1024 ||
      size < 0
    )
      throw Error(tr("Неверный размер файла"))
    const part = baseBytes(block.body)
    if ((!part.length && size) || offset + part.length > size)
      throw Error(tr("Получена только часть файла"))
    parts.push(part)
    offset += part.length
    if (size > 0) {
      info.pct = Math.round((100 * offset) / size)
      if (selectedDoc() === info && $('#file-progress')) $('#file-progress').value = info.pct
    }
  } while (offset < size)
  return new Blob(parts, { type: mime })
}
// Large reports often consist mostly of embedded images. Decode only
// the visible preview and let its text go when the frame is detached.
async function startHtml(n, d) {
  let html = d.text
  if (html == null) {
    n.replaceChildren(loadingView(d.name))
    try {
      html = await d.blob.text()
    } catch {
      if (d.node === n) n.innerHTML = docFallback(d, tr("Не удалось показать файл"))
      return
    }
    if (d.disposed || d.node !== n) return
  }
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', '')
  frame.setAttribute('title', d.name)
  frame.referrerPolicy = 'no-referrer'
  // WebKit can leave the document scroller disabled if srcdoc loads
  // inert or with pointer-events: none. Cover it until the first paint.
  const cover = loadingView(d.name)
  frame.tabIndex = -1
  frame.setAttribute('aria-busy', 'true')
  frame.setAttribute('aria-hidden', 'true')
  frame.addEventListener(
    'load',
    () => {
      requestAnimationFrame(() => {
        cover.remove()
        frame.removeAttribute('tabindex')
        frame.removeAttribute('aria-hidden')
        frame.removeAttribute('aria-busy')
      })
    },
    { once: true },
  )
  frame.srcdoc =
    `<!doctype html><meta name="color-scheme" content="${s.dark ? 'dark light' : 'light dark'}"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; base-uri 'none'; form-action 'none'"><style>*{scrollbar-width:none!important}*::-webkit-scrollbar{display:none!important}</style>` +
    html
  n.replaceChildren(frame, cover)
}
function docNode(d) {
  const n = document.createElement('div')
  n.className = 'doc-view'
  const media = (tag) => {
    const node = document.createElement(tag)
    const cover = loadingView(d.name)
    n.append(cover)
    node.addEventListener(tag === 'img' ? 'load' : 'loadedmetadata', () => cover.remove(), { once: true })
    node.src = d.url
    node.setAttribute('aria-label', d.name)
    n.append(node)
    return node
  }
  if (pagedText(d)) startTextPages(n, d)
  else if (d.mime === 'text/html' && !d.source) startHtml(n, d)
  else if (
    d.mime.startsWith('text/') ||
    d.mime === 'application/json' ||
    (docExt(d) === 'svg' && d.source)
  )
    textPreview(n, d)
  else if (/^image\/(png|jpeg|gif|webp)$/.test(d.mime) || docExt(d) === 'svg') {
    const img = media('img')
    img.addEventListener('error', () => {
      n.innerHTML = docFallback(d, tr("Не удалось показать изображение"))
    })
  } else if (/^(video|audio)\//.test(d.mime)) {
    const movie = media(d.mime.startsWith('video/') ? 'video' : 'audio')
    movie.playsInline = true
    movie.controls = true
    movie.preload = 'auto'
    movie.addEventListener('loadedmetadata', () => {
      if (d.time) movie.currentTime = d.time
    })
    movie.addEventListener('error', () => {
      n.innerHTML = docFallback(d, tr("Не удалось воспроизвести на этом устройстве"))
    })
  } else if (d.mime === 'application/pdf' && desktop() && appleClient()) startPDF(n, d)
  else if (archiveTypes.has(docExt(d))) openArchive(n, d)
  else n.innerHTML = docFallback(d, d.name)
  return n
}
function docFallback(d, text) {
  return `<div class="file-message">${icon(tabIcon(d.name), 30)}<strong>${esc(text)}</strong>${act('doc-save:' + d.ref, icon('download', 16) + tr("Скачать"), 'save-agent')}</div>`
}
let onScreenDoc
function syncDoc() {
  const slot = $('#docslot')
  const d = selectedDoc()
  const active = $('.current-tab')
  const strip = $('.work-tabs')
  if (active && strip) {
    if (active.offsetLeft + active.offsetWidth > strip.scrollLeft + strip.clientWidth)
      strip.scrollLeft = active.offsetLeft + active.offsetWidth - strip.clientWidth
    if (active.offsetLeft < strip.scrollLeft) strip.scrollLeft = active.offsetLeft
  }
  if (onScreenDoc !== d || !d || !d.blob || slot.hidden) {
    if (onScreenDoc?.node) {
      const n = onScreenDoc.node,
        player = n.querySelector('video,audio')
      if (player) {
        onScreenDoc.time = player.currentTime
        player.pause()
      }
      onScreenDoc.scroll = n.querySelector('.preview-scroll')?.scrollTop || 0
      releaseNativeDoc(onScreenDoc)
      // Stop decoders and subframes. Keep the tab, playback point and scroll offset.
      onScreenDoc.node = onScreenDoc.chunk = null
    }
    slot.replaceChildren()
    onScreenDoc = null
  }
  if (!d || slot.hidden || !d.blob) return
  if (!onScreenDoc) {
    d.node ||= docNode(d)
    slot.append(d.node)
    onScreenDoc = d
    retainBlob(d)
    const player = d.node.querySelector('video,audio')
    if (player && d.time && Number.isFinite(player.duration)) player.currentTime = d.time
    const scroll = d.node.querySelector('.preview-scroll')
    if (d.scroll && scroll) scroll.scrollTop = d.scroll
  }
}
function fileSurface(d) {
  if (d.evicted && !d.loading) {
    const c = current(),
      record = resultList(c).find((v) => v.id === d.ref)
    if (record) fetchDoc(c, d, record)
    else d.error = tr("Результат недоступен")
  }
  if (d.error)
    return `<div class="file-message"><p>${esc(d.error)}</p>${act('doc-show:' + d.ref, tr("Загрузить ещё раз"), 'update-cta')}</div>`
  if (!d.blob)
    return `<div class="file-message"><p>${esc(d.name)}</p><progress id="file-progress" value="${d.pct || 0}" max="100"></progress></div>`
  return '<div id="doc-rect"></div>'
}
// Evict inactive file data, never tabs. Only the visible document holds a live viewer.
const recentDocs = new Set()
function retainBlob(d) {
  recentDocs.delete(d)
  recentDocs.add(d)
  let bytes = 0,
    count = 0
  for (const item of [...recentDocs].reverse()) {
    const size = item.blob?.size || 0
    if (item !== selectedDoc() && (bytes + size > 48 * 1024 * 1024 || count >= 8)) {
      item.evicted = true
      clearBlob(item)
    } else {
      count++
      bytes += size
    }
  }
}
function discardDoc(d) {
  d.disposed = true
  clearBlob(d)
}
function clearBlob(d) {
  recentDocs.delete(d)
  releaseNativeDoc(d)
  if (d.url) URL.revokeObjectURL(d.url)
  d.node?.remove()
  d.chunk = d.node = d.blob = d.text = d.url = null
}
function presentDoc(c, ref, source) {
  const record = resultList(c).find((v) => v.id === ref)
  if (!record) throw Error(tr("Результат недоступен"))
  if (current()?.id !== c.id) switchChat(c.id)
  const w = workspaceFor(c)
  let d = w.items.find((v) => v.ref === ref)
  if (!d) {
    d = { ref, name: record.path, title: record.title }
    w.items.push(d)
  }
  if (source !== undefined && !!d.source !== source) {
    d.chunk = null
    d.source = source
    d.scroll = 0
    d.node?.remove()
    d.node = null
    if (onScreenDoc === d) onScreenDoc = null
  }
  hideTerminal()
  w.active = ref
  s.popup = ''
  if (getLayout().full) closePanel()
  if (!d.blob && !d.loading) fetchDoc(c, d, record)
  draw()
  return d
}
function fetchDoc(c, d, record) {
  d.evicted = false
  d.pct = 0
  d.error = ''
  d.loading = loadPublished(c, record, d)
    .then(async (blob) => {
      if (d.disposed) return
      if (/^(text\/|application\/json)/.test(blob.type) || docExt(d) === 'svg') {
        if (blob.size <= textLimit) d.text = await blob.text()
      }
      if (d.disposed) return
      d.mime = blob.type
      d.blob = blob
      if (docExt(d) === 'svg') d.url = URL.createObjectURL(blob.slice(0, blob.size, 'image/svg+xml'))
      else if (/^(video|audio|image)\//.test(blob.type)) d.url = URL.createObjectURL(blob)
    })
    .catch((e) => {
      d.error = e.message
    })
    .finally(() => {
      d.loading = null
      if (!d.disposed && d.blob) retainBlob(d)
      if (!d.disposed && selectedDoc() === d) draw()
    })
}
async function exportDoc(c, ref, external) {
  const record = resultList(c).find((v) => v.id === ref)
  if (!record) return
  const d = workspaceFor(c).items.find((v) => v.ref === ref)
  const blob = d?.blob || (await loadPublished(c, record, {}))
  if (android() || appleClient()) {
    const key = randomId()
    try {
      await stageNativeBlob(blob, record.path, key)
      await bridge({ op: external ? 'file_open' : 'file_save', key })
    } catch (e) {
      bridge({ op: 'file_abort', key }).catch(() => {})
      throw e
    }
    return
  }
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  if (external) {
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
  } else link.download = record.path
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 120000)
}
function docAction(k, ref, c) {
  const w = workspaceFor(c)
  if (!w) return
  if (s.popup) {
    s.popup = ''
    overlay()
  }
  const term = terminalIn(c)
  if (k.startsWith('doc-text-') && selectedDoc(c)?.ref === ref) return textStep(selectedDoc(c), k)
  if (['doc-prev', 'doc-next', 'doc-zoom'].includes(k) && selectedDoc(c)?.ref === ref)
    return pdfAction(selectedDoc(c), k)
  if (k === 'doc-code' && selectedDoc()?.ref === ref && docSource(selectedDoc(c))) {
    presentDoc(c, ref, !selectedDoc().source)
    return
  }
  if (k === 'doc-focus' && ref === 'chat') {
    returnToThread(c)
    draw()
    return
  }
  if (k === 'doc-focus' && ref === 'term' && term) {
    openTerminal(term.p, term.profile, c)
    draw()
    return
  }
  if (k === 'doc-close') {
    if (ref === 'term' && term) {
      if (term.closed && s.terminal === term) return endTerminal()
      if (s.terminal === term) returnToThread(c)
      term.detached = true
    } else {
      const i = w.items.findIndex((d) => d.ref === ref)
      if (i < 0) return
      const [closed] = w.items.splice(i, 1)
      discardDoc(closed)
      if (w.active === ref) {
        const adjacent = w.items[i] || w.items[i - 1]
        if (adjacent) {
          presentDoc(c, adjacent.ref)
          return
        } else returnToThread(c)
      }
    }
    draw()
  } else if (k === 'doc-save' || k === 'doc-external') {
    exportDoc(c, ref, k === 'doc-external').catch((e) => toast(e.message))
  } else {
    try {
      presentDoc(c, ref)
    } catch (e) {
      toast(e.message)
    }
  }
}
function samplePage() {
  const waves = Array.from({ length: 72 }, (_, k) => {
    const y = 25 + Math.cos(k / 17) * 83 + k * 0.3
    return `<path d="M -60 ${180 - k * 0.5} C 186 ${y}, 260 ${396 - k * 5}, 477 ${178 - 2 * k} S 766 ${k * 6 - 92}, 970 ${118 + k * 3}" stroke="hsl(${240 + k * 1.6} 86% 74%/.48)"/>`
  }).join('')
  return `<!doctype html><html lang="${appLanguage}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${tr("Aurora · Эфир")}</title>
 <style>*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#100f1a;color:#fff;font:15px -apple-system,system-ui,sans-serif;display:flex;flex-direction:column;justify-content:center;align-items:center;padding:clamp(20px,5.5vw,55px)}main{width:min(100%,760px)}header,footer,.row{display:flex;align-items:center;justify-content:space-between}header{font-weight:620;font-size:23px;margin-bottom:32px;letter-spacing:-.7px}small{letter-spacing:1px;font-size:11px;color:#b1aabd}article{position:relative;overflow:hidden;background:radial-gradient(ellipse at 75% 4%,#713755,transparent 58%),linear-gradient(124deg,#161833,#262443);border-radius:24px;padding:clamp(22px,6vw,48px);isolation:isolate}svg{position:absolute;width:135%;height:100%;inset:0 auto 0 -12%;z-index:-1}h1{font-size:clamp(36px,8vw,78px);margin:clamp(58px,16vw,160px) 0 0;letter-spacing:-.061em;line-height:1.04}p{color:#d8d2e8;margin:10px 0 0}.row{padding:21px 0;border-bottom:1px solid #ffffff20}.row:last-child{border:0}.row span{font-variant-numeric:tabular-nums;color:#b087fc}footer{margin:31px 0 4px;color:#a099b0}footer strong{color:#fff;font-weight:555}b{color:#b281ff;font-size:15px;font-weight:500;letter-spacing:1.6px}</style>
 <main><header>aurora<small>FM &nbsp; / &nbsp; 01</small></header><article><b>${tr("● &nbsp; В ЭФИРЕ")}</b><svg viewBox="0 0 900 304" preserveAspectRatio="xMidYMid slice" fill="none">${waves}</svg><h1>Afterglow</h1><p>Solstice &nbsp; · &nbsp; Ambient</p></article>
 <footer><strong>${tr("Дальше в эфире")}</strong><small>${tr("МОСКВА")}</small></footer><div class="row">Ultraviolet &nbsp;·&nbsp; Blue Hour<span>18:30</span></div><div class="row">Daybreak &nbsp;·&nbsp; Low Tide<span>19:00</span></div></main></html>`
}
// An explicit presentation from the agent adds a tab once, without changing focus,
// playing media, opening an external app or loading the file over the network.
function acceptPresentations(c) {
  if (!c?.live || c.parent || c.local) return
  const w = workspaceFor(c)
  w.offered ||= new Set()
  for (const e of resultList(c)) {
    if (!e.present || w.offered.has(e.id)) continue
    w.offered.add(e.id)
    if (!w.items.some((v) => v.ref === e.id)) w.items.push({ ref: e.id, name: e.path, title: e.title })
  }
}
function releaseDocuments(host) {
  for (const [key, w] of documentsByChat)
    if (key.startsWith('host/' + host + '/')) {
      w.items.forEach(discardDoc)
      documentsByChat.delete(key)
    }
}
