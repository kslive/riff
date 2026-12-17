// Only this trusted, hash-pinned renderer touches the DOM inside the opaque iframe.
// The supplied script has its own worker, a small message API and no network.
'use strict'
const uiLabel = (ru, en) => globalThis.document?.documentElement?.lang === 'en' ? en : ru
const root = document.querySelector('main')
const style = document.querySelector('#theme')
let worker,
  seq = 0,
  pending = new Map(),
  saving = false,
  loaded = false
function abort() {
  if (worker) worker.terminate()
  worker = null
  for (const timer of pending.values()) clearTimeout(timer)
  pending.clear()
  root.textContent = document.documentElement.hasAttribute('data-inline')
    ? uiLabel('Не удалось отобразить пример.', 'Unable to render the preview.')
    : uiLabel('Не удалось запустить плагин. Попроси агента проверить его.', 'Unable to run the plugin. Ask the agent to check it.')
}
const tags = new Set(
  'article main aside section nav header footer figure figcaption div span p small strong em b i s sup sub code pre kbd br hr h1 h2 h3 h4 h5 h6 ul ol li table thead th tbody td tr tfoot time label output input select textarea option button progress meter details summary img svg g circle path line polyline rect polygon text tspan ellipse'.split(
    ' ',
  ),
)
const attr =
  /^(class|style|id|title|role|aria-[\w-]+|data-[\w-]+|name|placeholder|value|checked|selected|disabled|readonly|rows|cols|step|min|max|width|height|x|y|x1|x2|y1|y2|cx|cy|r|rx|ry|viewBox|fill|stroke|stroke-width|stroke-linecap|stroke-linejoin|stroke-dasharray|stroke-dashoffset|d|points|opacity|transform|text-anchor|open|alt|colspan|rowspan)$/i
function render(html) {
  if (typeof html !== 'string' || html.length > 160000) return abort()
  const t = document.createElement('template')
  t.innerHTML = html
  const nodes = t.content.querySelectorAll('*')
  if (nodes.length > 5200) return abort()
  for (const el of nodes) {
    if (!tags.has(el.localName)) {
      el.remove()
      continue
    }
    for (const a of Array.from(el.attributes)) {
      if (attr.test(a.name)) continue
      if (
        a.name === 'type' &&
        el.localName === 'input' &&
        /^(text|search|radio|checkbox|range|number|date|color|time)$/.test(a.value)
      )
        continue
      if (
        a.name === 'src' &&
        el.localName === 'img' &&
        /^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(a.value)
      )
        continue
      el.removeAttribute(a.name)
    }
    if (el.localName === 'input' || el.localName === 'textarea') el.setAttribute('autocomplete', 'off')
  }
  root.replaceChildren(t.content)
}
function dispatch(data) {
  if (!worker) return
  const n = ++seq
  pending.set(n, setTimeout(abort, 4000))
  worker.postMessage({ ...data, seq: n })
}
function launch(view, api) {
  loaded = true
  style.textContent = view.css || ''
  render(view.html || '')
  if (!view.script) return
  try {
    const url = URL.createObjectURL(new Blob([api, '\n;\n', view.script], { type: 'text/javascript' }))
    worker = new Worker(url)
    URL.revokeObjectURL(url)
    worker.onerror = (e) => {
      e.preventDefault()
      abort()
    }
    let count = 0,
      start = performance.now()
    worker.onmessage = ({ data }) => {
      if (performance.now() - start > 1000) {
        count = 0
        start = performance.now()
      }
      if (++count > 250) return abort()
      if (data?.op === 'ok') {
        clearTimeout(pending.get(data.seq))
        pending.delete(data.seq)
      }
      if (data?.op === 'render') render(data.html)
      if (data?.op === 'save' && !saving) {
        try {
          if (JSON.stringify(data.value).length > 16384) return abort()
        } catch {
          return abort()
        }
        saving = true
        parent.postMessage({ coveExtension: 1, op: 'save', value: data.value }, '*')
      }
    }
  } catch {
    abort()
  }
}
window.addEventListener('message', (e) => {
  if (e.source !== parent || e.data?.coveExtension !== 1) return
  const { view, api, theme, value, language } = e.data
  if (language === 'ru' || language === 'en') document.documentElement.lang = language
  const repaint = !loaded || document.documentElement.dataset.theme !== theme
  if (!loaded && view) {
    if (e.data.inline) {
      const page = document.documentElement
      page.dataset.inline = ''
      let previous = 0
      const size = new ResizeObserver(() => {
        const height = Math.ceil(document.body.getBoundingClientRect().height)
        if (previous === height && height) return
        previous = height
        parent.postMessage({ coveExtension: 1, op: 'resize', height }, '*')
      })
      size.observe(document.body)
    }
    launch(view, api)
  }
  document.documentElement.dataset.theme = theme
  saving = false
  dispatch({ op: 'state', value, theme, language: document.documentElement.lang })
  if (repaint)
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (document.documentElement.dataset.theme === theme)
          parent.postMessage({ coveExtension: 1, op: 'painted', theme }, '*')
      }),
    )
})
function act(e) {
  const el = e.target.closest('[data-action]')
  if (!el || !e.isTrusted || el.disabled || !root.contains(el)) return
  const control = el.matches('select,textarea,input')
  if (control !== (e.type === 'change')) return
  const fields = Object.create(null)
  for (const x of root.querySelectorAll('input[name],textarea[name],select[name]')) {
    if (x.type === 'radio' && !x.checked) continue
    fields[x.name] = x.type === 'checkbox' ? x.checked : x.value.slice(0, 8000)
  }
  dispatch({ op: 'action', name: el.dataset.action, fields })
}
root.addEventListener('change', act)
root.addEventListener('click', act)
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') parent.postMessage({ coveExtension: 1, op: 'escape' }, '*')
})
parent.postMessage({ coveExtension: 1, op: 'ready' }, '*')
