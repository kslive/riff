// The web view, native text input, plug-in frames and terminal have independent
// lifetimes. A snapshot only changes the elements whose presentation changed.
import morphdom from 'morphdom'
const previous = new WeakMap()
const identity = new Set([
  'sidebar',
  'topbar',
  'main',
  'compose-wrap',
  'composer',
  'nav-tools',
  'toolpane',
  'panel-body',
  'panel-top',
  'plugin-shelf',
  'usage-entry',
  'context-bar',
  'transcript',
  'real-thread',
  'hub-thread',
  'assistant-feed',
  'preferences-body',
  'workspace-tabs',
  'menu',
  'drawer',
  'macs-title',
])
function key(el) {
  if (el.nodeType !== 1) return
  if (el.id) return 'id-' + el.id
  if (el.dataset.msg) return 'msg-' + el.dataset.msg
  if (el.dataset.keep) return 'keep-' + el.dataset.keep
  if (el.dataset.mac) return 'mac-' + el.dataset.mac
  const cls = el.classList[0]
  if (identity.has(cls)) return 'part-' + cls + (cls === 'menu' ? ' ' + el.classList[1] : '')
  if (cls === 'chat-row' || cls === 'doc-tab') return cls + '-' + el.dataset.a
  if (el.dataset.request && cls === 'worker-question') return 'decision-' + el.dataset.request
}
const rules = {
  getNodeKey: key,
  onBeforeElUpdated(el, next) {
    if (
      el.id === 'frame' ||
      (el.hasAttribute('data-independent') && next.hasAttribute('data-independent'))
    )
      return false
    previous.delete(el)
    if (el.nodeName === 'DETAILS' && el.open) next.open = true
    if (el.nodeName === 'TEXTAREA' || el.nodeName === 'INPUT') {
      if (el.id === 'draft' || el.id === 'assistant-note') {
        if (el.style.height) next.style.height = el.style.height
        // Programmatic draft changes (send, dictation) still go through.
        if (el.value === next.value && el.placeholder === next.placeholder) return false
      } else if (document.activeElement === el && !['checkbox', 'radio', 'range'].includes(el.type)) {
        return false
      }
      return true
    }
    if (el.hasAttribute('data-positioned') && next.classList.contains('menu')) {
      next.style.cssText = el.style.cssText
      next.setAttribute('data-positioned', '')
    }
    return !el.isEqualNode(next)
  },
}
export function dirty(el) {
  while (el) {
    previous.delete(el)
    if (el.hasAttribute('data-independent')) break
    el = el.parentElement
  }
}
export function patch(el, html, reset = false) {
  if (!el || (!reset && previous.get(el) === html)) return false
  if (!el.hasAttribute('data-independent')) dirty(el.parentElement)
  if (reset || !el.firstChild) el.innerHTML = html
  else {
    const next = el.cloneNode(false)
    next.innerHTML = html
    morphdom(el, next, { ...rules, childrenOnly: true })
  }
  previous.set(el, html)
  return true
}
export function replace(el, html) {
  if (!el || previous.get(el) === html) return
  dirty(el.parentElement)
  const template = document.createElement('template')
  template.innerHTML = html
  const next = template.content.firstElementChild
  if (!next) {
    el.remove()
    return
  }
  const out = morphdom(el, next, rules)
  previous.set(out, html)
}
