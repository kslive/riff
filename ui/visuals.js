// An inline visual has no plugin identity, host access, storage or RPC bridge.
// A caption and an opaque token are the only parts retained by a transcript.
const visualCards = new Map(),
  visualCache = new Map()
let visualObserver
function visualMarkup(host, chat, m) {
  if (!host || !chat || !/^[a-f0-9]{32}$/.test(m.visual)) return ''
  const key = esc('figure-' + host + '/' + chat + '/' + m.visual)
  return `<article class="chat-visual" data-independent data-msg="${key}" data-host="${esc(host)}" data-chat="${esc(chat)}" data-visual="${m.visual}">
    <dialog open aria-label="${esc(m.text)}">
      <header><span class="grow">${esc(m.text)}</span>${btn('figure-zoom', 'maximize-2', tr("Развернуть"), '', 15)}</header>
      <div class="visual-canvas"></div>
    </dialog>
  </article>`
}
function visualSize(x, height) {
  const px = Math.min(560, Math.max(52, Math.ceil(height)))
  if (!Number.isFinite(px) || x.card.style.getPropertyValue('--view-height') === px + 'px') return
  const feed = x.card.closest('.transcript'),
    pos = savePosition(feed)
  x.card.style.setProperty('--view-height', px + 'px')
  x.local.height = px
  restorePosition(feed, pos)
}
function visualZoom(el) {
  const card = el.closest('.chat-visual')
  const x = visualCards.get(card)
  if (!x) return
  const dlg = x.dialog,
    show = !dlg.classList.contains('large')
  const feed = card.closest('.transcript'),
    pos = savePosition(feed)
  const button = dlg.querySelector('[data-a="figure-zoom"]')
  if (show) card.style.height = card.offsetHeight + 'px'
  dlg.close()
  dlg.classList.toggle('large', show)
  button.title = show ? tr("Свернуть") : tr("Развернуть")
  button.setAttribute('aria-label', button.title)
  button.innerHTML = icon(show ? 'minimize-2' : 'maximize-2', 15)
  if (show) dlg.showModal()
  else {
    dlg.open = true
    card.style.height = ''
    button.focus({ preventScroll: true })
  }
  restorePosition(feed, pos)
}
function postVisual(x, first = false) {
  if (!x.ready || !x.frame?.isConnected || !x.view) return
  if (!first && x.dark === s.dark && x.language === appLanguage && !x.resend) return
  x.resend = false
  x.dark = s.dark
  x.language = appLanguage
  x.frame.contentWindow.postMessage(
    {
      coveExtension: 1,
      inline: true,
      language: appLanguage,
      theme: s.dark ? 'dark' : 'light',
      value: x.local.value,
      ...(first ? { view: x.view, api: extensionApi } : {}),
    },
    '*',
  )
  x.view = true // Release code after the one-time transfer.
}
function unmountVisual(x) {
  x.frame?.remove()
  x.frame = x.view = null
  x.ready = false
}
async function mountVisual(x) {
  if (x.frame || !x.card.isConnected) return
  const slot = x.card.querySelector('.visual-canvas')
  const { host, chat, visual } = x.card.dataset
  const frame = document.createElement('iframe')
  frame.title = x.dialog.getAttribute('aria-label')
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.referrerPolicy = 'no-referrer'
  x.frame = frame
  slot.setAttribute('aria-busy', 'true')
  const cover = loadingView()
  slot.replaceChildren(cover)
  try {
    const p = macs().find((m) => m.host === host)
    if (!p || !s.live) throw Error()
    const view = await rpc(p, { type: 'chat', id: chat, visual })
    if (x.frame !== frame || !x.card.isConnected) return
    if (typeof view?.html !== 'string') throw Error()
    x.view = view
    frame.srcdoc = extensionDocument()
    slot.replaceChildren(frame, cover)
  } catch {
    if (x.frame !== frame || !x.card.isConnected) return
    slot.removeAttribute('aria-busy')
    slot.innerHTML = act('figure-retry', icon('rotate-ccw', 14) + tr(" Повторить загрузку"), 'visual-retry')
    x.frame = null
  }
}
function syncVisuals() {
  for (const [card, x] of visualCards) {
    if (!card.isConnected) {
      visualObserver.unobserve(card)
      unmountVisual(x)
      visualCards.delete(card)
    } else postVisual(x)
  }
  for (const card of $$('.chat-visual')) {
    if (visualCards.has(card)) continue
    if (!visualObserver)
      visualObserver = new IntersectionObserver(
        (entries) => {
          for (const row of entries) {
            const x = visualCards.get(row.target)
            if (!x) continue
            if (row.isIntersecting || x.dialog.classList.contains('large')) mountVisual(x)
            else unmountVisual(x)
          }
        },
        { rootMargin: '280px 0px' },
      )
    const key = card.dataset.msg
    const local = visualCache.get(key) || { value: null }
    visualCache.delete(key)
    visualCache.set(key, local)
    if (visualCache.size > 32) visualCache.delete(visualCache.keys().next().value)
    const x = { card, local, dialog: card.querySelector('dialog') }
    x.dialog.oncancel = (e) => {
      e.preventDefault()
      if (x.dialog.classList.contains('large')) visualZoom(x.dialog)
    }
    visualCards.set(card, x)
    if (local.height) visualSize(x, local.height)
    visualObserver.observe(card)
  }
}
function visualAction(k, el) {
  if (k === 'figure-zoom') return visualZoom(el)
  const x = visualCards.get(el.closest('.chat-visual'))
  if (x) mountVisual(x)
}
window.addEventListener('message', (e) => {
  if (e.data?.coveExtension !== 1 || !e.source) return
  for (const x of visualCards.values()) {
    if (!x.frame?.isConnected || x.frame.contentWindow !== e.source) continue
    const { op, value, height } = e.data
    if (op === 'ready' && !x.ready) {
      x.ready = true
      postVisual(x, true)
    }
    if (op === 'resize' && typeof height === 'number') {
      x.frame.parentElement.querySelector('.loading-view')?.remove()
      x.frame.parentElement.removeAttribute('aria-busy')
      visualSize(x, height)
    }
    if (op === 'save' && x.ready) {
      try {
        if (JSON.stringify(value).length <= 16384) x.local.value = value
      } catch {}
      x.resend = true
      postVisual(x)
    }
    if (op === 'escape' && x.dialog.classList.contains('large')) visualZoom(x.dialog)
    break
  }
})
