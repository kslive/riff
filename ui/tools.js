let frameKind = '',
  panelVersion = 0,
  frameLoaded = false
function pluginData() {
  const macList = macs().map((p) => ({
    id: p.host,
    label: p.name,
    local: !!p.local,
    status: p.offline ? 'offline' : 'online',
  }))
  const runs = chats()
    .filter((c) => !c.local)
    .map(({ messages, draft, retry, submitting, files, inherited, ...safe }) => safe)
  return {
    runs,
    macs: macList,
    active: current()?.id,
    dark: s.dark,
    ask: s.ask,
    all: s.all,
    results: s.openResults,
    version: ++panelVersion,
  }
}
function postToPanel(body) {
  $('#plugslot iframe')?.contentWindow?.postMessage({ coveShell: 1, ...body }, '*')
}
function sendState() {
  if (s.panel?.startsWith('ext.')) return syncPanel()
  if (frameLoaded) {
    postToPanel({ state: pluginData() })
    s.openResults = false
  }
}
function syncPanel() {
  const node = $('#plugslot')
  const extension = customPlugin(s.panel)
  if (extension?.interactive) return syncExtension(node, extension)
  attachedExtension = null
  const next = Object.hasOwn(originalPanels, s.panel) ? s.panel : ''
  if (frameKind !== next || node.dataset.live !== String(s.live)) {
    frameKind = next
    frameLoaded = false
    node.replaceChildren()
    node.dataset.live = String(s.live)
    if (!next) return
    const frame = document.createElement('iframe')
    frame.title = panelName(next)
    frame.setAttribute('sandbox', 'allow-scripts')
    frame.srcdoc = originalPanels[next].replace(
      '<html lang="en">',
      '<html lang="ru" class="' + (s.dark ? 'dark' : '') + '">',
    )
    node.append(frame)
  } else if (next) sendState()
}
window.addEventListener('message', async (event) => {
  if (
    !Object.hasOwn(originalPanels, frameKind) ||
    !event.source ||
    event.source !== $('#plugslot iframe')?.contentWindow ||
    event.data?.covePanel !== 1
  )
    return
  const { op, seq, id, rev, answer } = event.data
  if (op === 'ready') {
    frameLoaded = true
    sendState()
    return
  }
  if (op === 'escape') return back()
  if (op === 'refresh') return s.live ? refreshAll() : sendState()
  const r = chats().find((c) => c.id === id)
  if (!r) return
  if (op === 'open') {
    postToPanel({ seq, result: { ok: true } })
    switchChat(r.id)
    closePanel()
    draw()
    return
  }
  if (
    ['full-result', 'result-source'].includes(op) &&
    frameKind === 'progress' &&
    typeof answer === 'string'
  ) {
    if (!resultList(r).some((e) => e.id === answer))
      return postToPanel({ seq, error: 'Вложение недоступно' })
    postToPanel({ seq, result: { opened: 'tab' } })
    presentDoc(r, answer, op === 'result-source')
    return
  }
  if (op === 'preview' && frameKind === 'progress' && s.live && typeof answer === 'string') {
    try {
      const p = ls.peers.find((p) => p.host === r.hostId)
      if (!p || p.offline) throw Error('Мак с этим результатом недоступен')
      const result = await rpc(p, { type: 'preview', id: r.remote, ref: answer })
      if (event.source === $('#plugslot iframe')?.contentWindow) postToPanel({ seq, result })
    } catch (e) {
      if (event.source === $('#plugslot iframe')?.contentWindow) postToPanel({ seq, error: e.message })
    }
    return
  }
  if (op !== 'answer' || typeof answer !== 'string' || frameKind !== 'progress') return
  try {
    await giveAnswer(r, rev, answer)
    if (event.source === $('#plugslot iframe')?.contentWindow)
      postToPanel({ seq, result: { result: 'sent' } })
  } catch (e) {
    if (event.source === $('#plugslot iframe')?.contentWindow) postToPanel({ seq, error: e.message })
  }
})
async function giveAnswer(r, rev, answer) {
  if (!answer.trim() || rev !== r.rev || r.status !== 0) throw Error('Вопрос уже изменился')
  if (s.live) return liveAnswer(r, answer)
  r.rev++
  r.status = 1
  r.answer = answer
  r.updated = Date.now()
  r.note = 'Применяю ответ и проверяю переход.'
  r.draft = ''
  draw()
}
const demoDevices = [
  [
    ['Pixel Fold', '2208 × 1840', 'smartphone'],
    ['Pixel Tablet', '2560 × 1600', 'tablet'],
    ['iPhone 17 Pro', '393 × 852', 'smartphone'],
  ],
  [['Galaxy Tab', '2560 × 1600', 'tablet']],
  [['Pixel 9', '1080 × 2424', 'smartphone']],
  [],
]
function deviceRow(name, size, ico, i) {
  const shape = /fold/i.test(name) ? 'folded' : ico === 'tablet' ? 'wide' : 'pocket'
  return act(
    'dev:' + i,
    `<i class="model-art ${shape}"><i></i></i><span class="grow"><b>${esc(name)}</b>${hint(size)}</span>${icon('chevron-right', 15)}`,
    'device-row',
    'Открыть ' + name,
  )
}
function viewer(p) {
  const identity = ls.activeDevice
  const demo = demoDevices[macs().indexOf(p)]?.[s.sim || 0]
  const name =
    s.live || identity?.desktop
      ? [identity?.name, identity?.detail].filter(Boolean).join(' · ')
      : demo?.[0]
  const kind = demo?.[2] === 'tablet' ? 'tablet-frame' : /fold/i.test(name) ? '' : 'slim'
  return `<div class="viewer">
   <div class="monitor">${s.live ? '<img id="frame" hidden alt="Последний кадр устройства"><span id="loading">Загружаю кадр…</span>' : identity?.desktop ? desktopExample(identity, p) : `<div class="bezel ${kind}">${recordArt(true)}</div>`}</div>
  </div>`
}
function menu(title) {
  const c = current(),
    p = popupMac()
  const h = (t) =>
    `<header><b class="grow">${esc(t)}</b><span class="spacer"></span>${btn('dismiss', 'x', 'Закрыть', '', 16)}</header>`
  switch (title) {
    case 'chatName':
    case 'chatMenu':
    case 'library':
    case 'destination':
    case 'folderForm':
      return libraryMenu(title)
    case 'access':
    case 'status':
    case 'effort':
    case 'mcp':
      return commandSettings(title, c, p)
    case 'hubProfiles':
    case 'hubModels':
    case 'hubTargets':
      return hubMenu(title)
    case 'workers':
      return workersMenu(c)
    case 'tabSwitcher':
      return tabSwitcher(c, p)
    case 'updates':
      return versions()
    case 'usage':
      return usageModal()
    case 'plugins':
    case 'placement':
      return pluginMenu(title)
    case 'settings':
      return settingsScreen()
    case 'models':
      return modelMenu(c, p)
    case 'connections':
      return (
        h('Маки') +
        macs()
          .map((m, i) =>
            act(
              'machine:' + i,
              macGlyph(m) + `<span class="grow">${esc(m.name)}</span>` + hint(peerRole(m)),
              'line',
            ),
          )
          .join('') +
        (mobilePrimary() ? '' : line('pair', 'qr-code', 'Подключить Mac') + nearbyList())
      )
    case 'profiles':
      return (
        h(macs()[s.creating]?.name || p?.name || 'Новая сессия') + profiles(macs()[s.creating] || p)
      )
    case 'add':
      return attachMenu(c)
    case 'cwd':
      return directoryMenu(c)
    case 'branch':
      return branchMenu(c)
    case 'projectFiles':
      return projectFilesMenu(c)
    case 'contextUsage':
      return contextCard(c)
    case 'pair':
      return h('Подключить Mac') + pairing()
    case 'hostChats':
      return hostChats(macs()[s.target])
    case 'endTerminal':
      return `<header><b>Завершить процесс?</b></header><p>${esc(s.terminal?.profile.label)} · ${esc(s.terminal?.p.name)}</p><div class="team-go">${act('dismiss', 'Отмена', 'cancel-agent')}${act('end-confirm', 'Завершить', 'remove-agent')}</div>`
    case 'disconnect': {
      const target = macs()[s.target]
      return `<header><b>${esc(target?.name)}</b></header><p>${target?.offline ? 'Мак недоступен. Подключение будет удалено с этого устройства.' : 'Терминалы этого подключения закроются. Чтобы вернуться, понадобится новый QR-код.'}</p><div class="team-go">${act('dismiss', 'Отмена', 'cancel-agent')}${act('forget-confirm', target?.offline ? 'Удалить' : 'Отключить', 'remove-agent')}</div>`
    }
    case 'host': {
      const m = macs()[s.target]
      return (
        h(m?.name || 'Mac') +
        line('lib-custom:' + s.target, 'pencil', 'Название и значок') +
        (!m?.offline ? line('mh:' + s.target, 'monitor-smartphone', 'Myness') : '') +
        (s.live && !m?.via && !m?.local
          ? line('disconnect', 'link-2-off', m?.offline ? 'Убрать с устройства' : 'Отключить Mac')
          : '')
      )
    }
    default:
      return h('Cove')
  }
}
function profiles(p) {
  if (!p) return line('pair', 'qr-code', 'Подключить Mac')
  const rows = orderedProfiles(p).filter((v) => v.id !== 'shell' && (!s.live || v.tools))
  const choices = rows
    .map((v) => {
      const provider = ['Kimi', 'GLM', 'DeepSeek', 'OMP', 'Claude', 'Codex'].includes(v.label)
        ? v.label
        : driverFor(v) || v.label
      const model = v.model && v.model !== v.label ? v.model : ''
      const accounts = !s.live && p === demoMacs[0] && v.label === 'Claude'
      return (accounts ? [0, 1, 2] : [0])
        .map((n) =>
          act(
            'run:' + v.i + (n ? ':' + n : ''),
            agentIcon(provider, 18) +
              '<span class="grow">' +
              esc(v.label) +
              (accounts ? ' ' + (n + 1) : '') +
              (model ? hint(model) : '') +
              '</span>',
            'line new-session-profile',
          ),
        )
        .join('')
    })
    .join('')
  return (
    choices +
    (agentTypes(p).length
      ? line('create-profile', 'plus', 'Добавить агента', '', 'add-agent')
      : !choices
        ? '<p>На этом Маке нет доступных агентов.</p>'
        : '')
  )
}
