// The parent maps this one frame to the selected host, panel and version.
// A plugin cannot name another plugin, call a native method or read chat data.
let attachedExtension
function postExtension(x) {
  if (x !== attachedExtension || !x.ready || !x.data) return
  if (x.sent === x.data.state.revision && x.dark === s.dark && x.language === appLanguage && !x.resend) return
  x.resend = false
  prepareFrame(x.frame)
  x.frame.contentWindow.postMessage(
    {
      coveExtension: 1,
      language: appLanguage,
      theme: s.dark ? 'dark' : 'light',
      value: x.data.state.value,
      ...(x.sent == null ? { view: x.data.view, api: extensionApi } : {}),
    },
    '*',
  )
  x.dark = s.dark
  x.language = appLanguage
  x.sent = x.data.state.revision
}
async function loadExtension(x) {
  if (x.loading || x !== attachedExtension || x.busy) return
  x.loading = true
  try {
    const data = s.live ? await rpc(x.p, { type: 'panel', id: x.id, version: x.version }) : x.sample
    if (!data || data.version !== x.version) throw Error(tr("Плагин изменился"))
    x.data = data
    postExtension(x)
  } catch (e) {
    if (x === attachedExtension) {
      x.frame.remove()
      $('#plugslot').innerHTML = `<p class="my-empty">${tr("Плагин недоступен. Обнови список.")}</p>`
      attachedExtension = null
    }
  } finally {
    x.loading = false
  }
}
function syncExtension(node, v) {
  const p = activeMac()
  const prev = attachedExtension
  if (prev && prev.p === p && prev.id === v.id && prev.version === v.version) {
    if ((prev.data?.state.revision ?? -1) < (v.stateRevision ?? 0)) loadExtension(prev)
    else postExtension(prev)
    return
  }
  const frame = document.createElement('iframe')
  frame.title = v.title
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.referrerPolicy = 'no-referrer'
  const x = { frame, p, id: v.id, version: v.version, sample: v.example }
  attachedExtension = x
  frameKind = 'ext.' + v.id
  frameLoaded = false
  node.dataset.live = String(s.live)
  prepareFrame(frame)
  frame.srcdoc = extensionDocument()
  node.replaceChildren(frame)
  panelCover(frame)
  loadExtension(x)
}
window.addEventListener('message', async (event) => {
  const x = attachedExtension
  if (
    !x ||
    event.source !== x.frame.contentWindow ||
    event.data?.coveExtension !== 1 ||
    !x.frame.isConnected ||
    activeMac() !== x.p ||
    s.panel !== 'ext.' + x.id
  )
    return
  const op = event.data.op
  if (op === 'painted') return revealFrame(x.frame, event.data.theme)
  if (op === 'escape') return back()
  if (op === 'ready') {
    x.ready = true
    postExtension(x)
    return
  }
  if (op !== 'save' || x.busy || !x.data || x.loading) return
  x.busy = true
  try {
    const value = event.data.value
    if (JSON.stringify(value).length > 16384) throw Error(tr("Данные плагина слишком большие"))
    const revision = x.data.state.revision
    const state = s.live
      ? await rpc(x.p, { type: 'panel_action', id: x.id, version: x.version, revision, value })
      : { value, revision: revision + 1 }
    x.data.state = state
    postExtension(x)
  } catch (e) {
    if (x === attachedExtension) {
      toast(e.message)
      x.resend = true
      x.busy = false
      await loadExtension(x)
    }
  } finally {
    x.busy = false
  }
})
