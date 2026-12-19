// One shadow tree and one cancellable poll for the visible primary. Opening
// this panel only reads existing state. It cannot assess or dispatch work.
const powerPanel = (() => {
  let currentView = null
  function leave() {
    if (currentView) clearTimeout(currentView.timer)
    currentView = null
  }
  function valid(view) {
    return (
      view === currentView &&
      s.panel === 'power' &&
      !document.hidden &&
      view.shell.isConnected &&
      powerVisible() &&
      powerMacs().includes(view.main)
    )
  }
  function paint(view) {
    if (!valid(view)) return
    const tree = powerView.render(view.value, view.main, powerMacs(), view.permission, view.selection)
    uiTree.patch(view.mount, tree)
  }
  async function poll(view) {
    if (!valid(view) || view.pending) return
    clearTimeout(view.timer)
    view.pending = true
    const read = (p) => rpc(p, { type: 'power_status' }).catch(() => ({ error: true }))
    try {
      const [value, owner] = await Promise.all([
        read(view.main),
        view.owner && view.owner !== view.main ? read(view.owner) : null,
      ])
      if (!valid(view)) return
      if (view.value?.job?.id !== value?.job?.id) view.selection = { index: 0, detail: false }
      view.value = value
      view.permission = view.owner ? owner || value : null
      paint(view)
    } finally {
      view.pending = false
      if (valid(view))
        view.timer = setTimeout(() => poll(view), view.value?.job && !view.value.job.finished ? 900 : 2600)
    }
  }
  async function actOn(view, action) {
    if (!valid(view)) return
    if (action.startsWith('node-') || action === 'detail') {
      if (action === 'detail') view.selection.detail = !view.selection.detail
      else view.selection.index = Number(action.slice(5))
      paint(view)
      return
    }
    if (view.sending) return
    view.sending = true
    const job = view.value?.job
    try {
      if (['local', 'cancel'].includes(action) && job?.id && !job.finished) {
        await rpc(view.main, { type: 'power_stop', mode: action, id: job.id })
      } else if (['enable', 'disable'].includes(action) && view.permission?.manage && view.owner?.local) {
        await rpc(view.owner, { type: 'power_permission', enabled: action === 'enable' })
      }
      if (valid(view)) await poll(view)
    } catch {
      if (valid(view)) toast(tr('Не удалось изменить режим вычислений'))
    } finally {
      view.sending = false
    }
  }
  function sync() {
    const shell = $('#power-panel')
    if (!shell || s.panel !== 'power' || document.hidden || !powerVisible()) return leave()
    const peers = powerMacs().filter((p) => p.snapshot.power === 1)
    const main = peers.find((p) => p.primary && p === activeMac()) || peers.find((p) => p.primary) || peers[0]
    const owner = peers.find((p) => p.local && !p.via)
    if (currentView?.shell === shell && currentView.main === main && currentView.owner === owner) {
      paint(currentView)
      return
    }
    leave()
    const root = shell.shadowRoot || shell.attachShadow({ mode: 'open' })
    const style = document.createElement('style'),
      mount = document.createElement('div')
    style.textContent = powerStyles
    mount.className = 'lb-mount'
    root.replaceChildren(style, mount)
    const view = { main, owner, shell, mount, selection: { index: 0, detail: false } }
    currentView = view
    mount.addEventListener('click', (event) => {
      const b = event.target.closest('button[data-action]')
      if (!b || !event.isTrusted || b.disabled) return
      event.stopPropagation()
      actOn(view, b.dataset.action)
    })
    paint(view)
    poll(view)
  }
  // A helper can be paired from another Mac without having a directory
  // of its own. Its permission belongs to the local invitation screen.
  async function ownerSetting(container) {
    const host = window.coveOwner
    if (!container || !desktop() || !host) return
    const owner = { host }
    const settings = await rpc(owner, { type: 'power_status' }).catch(() => null)
    if (!settings?.manage || !container.isConnected || window.coveOwner !== host) return
    const label = document.createElement('label')
    label.className = 'host-toggle compute-grant'
    label.innerHTML =
      icon('power', 17) +
      `<span><b>${tr('Помогать в простое')}</b><small>${tr('Разрешить сопряжённым Макам передавать операции C/C++ и PNG по локальной сети.')}</small></span><input type="checkbox" role="switch">`
    const field = label.querySelector('input')
    field.checked = !!settings.helper?.enabled
    field.addEventListener('change', async (event) => {
      if (!event.isTrusted || field.disabled || window.coveOwner !== host) return
      field.disabled = true
      try {
        const result = await rpc(owner, { type: 'power_permission', enabled: field.checked })
        field.checked = !!result.enabled
        if (currentView) poll(currentView)
      } catch {
        field.checked = !field.checked
        if (container.isConnected)
          container.querySelector('.share-issue').textContent = tr('Не удалось изменить режим вычислений')
      } finally {
        field.disabled = false
      }
    })
    container.insertBefore(label, container.querySelector('.share-issue'))
    requestAnimationFrame(alignShareQR)
  }
  document.addEventListener('visibilitychange', sync)
  return { sync, ownerSetting }
})()
