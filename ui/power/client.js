// One shadow tree and one cancellable poll for the current chat’s Mac. Opening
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
    const tree = powerView.render(view.value, view.main, powerMacs(), view.permission, view.selection, view.storage)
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
  async function manageStorage(view, action) {
    const read = async (storage, row, kind) => {
      const host = row.peer === view.owner ? undefined : row.peer.host
      const target = host ? view.broker : view.owner
      if (!valid(view) || !powerMacs().includes(row.peer) || storage !== view.storage) return
      row.usage = await rpc(target, { type: 'power_storage', host, action: kind ? 'clear' : 'inspect', kind,
          snapshot: kind === 'outputs' ? row.usage?.snapshot : undefined })
        .catch(() => ({ error: true }))
      if (!Number.isFinite(row.usage?.cache)) row.usage = { error: true }
      if (valid(view) && storage === view.storage) paint(view)
    }
    const current = view.storage
    if (current?.busy) return
    if (action === 'storage') {
      if (current) { view.storage = null; paint(view); return }
      const rows = powerMacs().filter((p) => p === view.owner || (p !== view.broker && view.broker)).map((peer) => ({ peer }))
      const storage = view.storage = { rows }
      paint(view)
      await Promise.all(rows.map((row) => read(storage, row)))
    } else if (current) {
      const [verb, index, kind] = action.split('-')
      const row = current.rows[index]
      const confirm = current.confirm
      current.confirm = ''
      if (row && ['work', 'cache', 'tools', 'outputs'].includes(kind)) {
        const id = index + '-' + kind
        if (verb === 'ask') current.confirm = id
        if (verb === 'clear' && confirm === id) {
          current.busy = true
          paint(view)
          try { await read(current, row, kind) } finally { current.busy = false }
        }
      }
      paint(view)
    }
  }
  async function actOn(view, action) {
    if (!valid(view)) return
    if (/^(storage$|keep$|ask-|clear-)/.test(action)) return manageStorage(view, action)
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
    const broker = peers.find((p) => p.primary && !p.via)
    const main = peers.find((p) => p === activeMac()) || broker || peers[0]
    const owner = peers.find((p) => p.local && !p.via)
    if (currentView?.shell === shell && currentView.main === main && currentView.owner === owner && currentView.broker === broker) {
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
    const view = { main, broker, owner, shell, mount, selection: { index: 0, detail: false } }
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
  // A local file picker and a separate review keep the general "idle"
  // preference from silently authorizing code in a repository.
  function projectSettings(container, owner, initial) {
    const form = document.createElement('div')
    form.className = 'compute-projects'
    container.insertBefore(form, container.querySelector('.share-issue'))
    const uiLabel = (ru, en) => (appLanguage === 'en' ? en : ru)
    let projects = initial, proposal, pending = false
    const here = () => form.isConnected && window.coveOwner === owner.host && ['invite', 'ended'].includes(sharing.page)
    const action = (id, label) => `<button type="button" data-compute="${id}">${esc(label)}</button>`
    function render(restoreFocus = false) {
      if (!here()) return
      form.innerHTML = proposal
        ? `<strong>${esc(proposal.label)}</strong><small>${esc(proposal.tasks.map((t) => t.id).join(' · '))}</small>
           <p>${uiLabel('Разрешить сопряжённым Макам запускать задания из этой копии с правами твоего пользователя? Проверь riff.compute.json и код проекта.','Allow paired Macs to run tasks from this checkout as your user? Review riff.compute.json and the project code.')}</p>
           ${proposal.prepare && proposal.setupKey ? `<label><input type="checkbox">${uiLabel('Разрешить установку зависимостей через', 'Allow dependency setup using')} <code>${esc(proposal.prepare)}</code></label>` : ''}
           <div>${action('cancel', uiLabel('Отмена', 'Cancel'))}${action('allow', uiLabel('Доверять проекту', 'Trust project'))}</div>`
        : `<div><strong>${uiLabel('Проекты для сборки','Build projects')}</strong>${action('pick',uiLabel('Добавить…','Add…'))}</div>` +
          projects.map((p, i) => `<div><span>${esc(p.label)}${p.setup ? uiLabel(' · с установкой', ' · setup enabled') : ''}</span>${action(i, uiLabel('Отозвать','Revoke'))}</div>`).join('')
      // Replacing the focused action can leave keyboard events outside the dialog.
      if (restoreFocus) form.querySelector('button')?.focus({ preventScroll: true })
      requestAnimationFrame(alignShareQR)
    }
    async function apply(request) {
      if (!here() || pending) return
      pending = true
      const issue = container.querySelector('.share-issue')
      issue.textContent = ''
      try {
        const result = await rpc(owner, { type: 'power_project', ...request })
        if (!here()) return
        if (request.action === 'inspect') proposal = { ...result, path: request.path, label: request.path.split('/').pop() }
        else { projects = result; proposal = null }
        render(true)
        if (currentView) poll(currentView)
      } catch {
        if (here()) issue.textContent = uiLabel('Проверь чистую копию Git и файл riff.compute.json в корне.', 'Check the clean Git checkout and riff.compute.json at its root.')
      } finally { pending = false }
    }
    window.riffComputePicked = (path) => {
      if (typeof path === 'string' && here()) apply({ action: 'inspect', path })
    }
    form.addEventListener('click', (event) => {
      const key = event.target.closest('button[data-compute]')?.dataset.compute
      if (!event.isTrusted || pending || !here() || !key) return
      if (key === 'pick') shareMessage('compute-project')
      else if (key === 'cancel') { proposal = null; render(true) }
      else if (key === 'allow' && proposal) apply({ action: 'allow', key: proposal.key, path: proposal.path, setupKey: form.querySelector('input')?.checked ? proposal.setupKey : undefined })
      else if (projects[Number(key)]) apply({ action: 'remove', key: projects[Number(key)].key })
    })
    render()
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
      `<span><b>${tr('Помогать в простое')}</b><small>${tr('Разрешить сопряжённым Макам передавать операции C/C++ и PNG по локальной сети. Для сборок и тестов отдельно выбери доверенные проекты.')}</small></span><input type="checkbox" role="switch">`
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
    if (Array.isArray(settings.projects)) projectSettings(container, owner, settings.projects)
    requestAnimationFrame(alignShareQR)
  }
  document.addEventListener('visibilitychange', sync)
  return { sync, ownerSetting }
})()
