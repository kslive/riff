let frameKind = '',
  panelVersion = 0,
  frameLoaded = false,
  panelSignature = '',
  retirePanel = null
// The panel iframe is disposable. Keep private drafts in this window only,
// scoped to the host-qualified session, exact Q id and creation time.
const decisionDrafts = new Map()
const decisionDraftKey = (c, q) => c.id + ':' + q.id + ':' + new Date(q.asked).toISOString()
function pruneDecisionDrafts() {
  if (!decisionDrafts.size) return
  const keys = new Set(chats().flatMap((c) => progressQuestions(c).map((q) => decisionDraftKey(c, q))))
  for (const key of decisionDrafts.keys()) if (!keys.has(key)) decisionDrafts.delete(key)
}
const panelFields =
  'id remote hostId hostLabel live title provider model project branch parent status failed terminal prompt rev questionRev questionPending began updated hasProgress events progressStatus progressClockEnd progressTitle subtitle ticket tickets activities results note total step asked qid question subject options consequences recommend background answer'.split(
    ' ',
  )
const panelSettingKeys = new Set(
  'language questions.mode answers.whenWorking density doneWindow hideSubtasks showArchived statusCount cardThinking cardProject cardWorkspace cardBranch cardContext cardSubtasks'.split(
    ' ',
  ),
)
function panelRow(c) {
  const row = { permission: !!c.permission }
  for (const field of panelFields) if (c[field] !== undefined) row[field] = c[field]
  if (s.panel === 'progress') row.pendingQuestions = progressQuestions(c)
  if (s.panel === 'progress' && c.id === current()?.id) {
    row.hostProgress = c.hostProgress
    row.skills = c.skills
    row.offline = !!hostOf(c)?.offline
  }
  row.thinking = !!c.thinkingSince
  if (s.panel === 'tasks') row.status = taskLane(c)
  if (c.local) row.hasProgress = false
  return row
}
// The live events alone paint the current state, including all clocks,
// results and pending questions. Only the open panel needs older activity.
let progressHistory
function includeProgressHistory(row) {
  const archive = row?.events?.[0]?.eventArchive
  const p = archive && ls.peers.find((peer) => peer.host === row.hostId)
  if (!p?.snapshot?.progressPaging || !row.remote || !Number.isSafeInteger(archive.generation) ||
      !Number.isSafeInteger(archive.pages) || archive.pages < 1 ||
      !Number.isSafeInteger(archive.skip) || archive.skip < 1 || archive.skip > row.events.length) {
    progressHistory = null
    return
  }
  const { generation, pages, skip } = archive
  if (progressHistory?.peer !== p || progressHistory.id !== row.remote ||
      progressHistory.generation !== generation || progressHistory.epoch !== p.chatEpoch)
    progressHistory = { peer: p, id: row.remote, epoch: p.chatEpoch, generation, events: [], pages: 0 }
  const history = progressHistory
  if (history.pages === pages) {
    if (history.source !== row.events) {
      history.source = row.events
      history.all = history.events.concat(row.events.slice(skip))
    }
    row.events = history.all
    row.restoredPages = pages
  } else if (history.pages < pages && !history.loading && !p.offline &&
             !(history.retryAt > Date.now())) {
    loadProgressHistory(history, pages)
  }
}
async function loadProgressHistory(history, pages) {
  const { peer: p, id, epoch, generation } = history
  history.loading = true
  try {
    while (history.pages < pages && s.panel === 'progress') {
      const page = history.pages
      const data = await rpc(p, { type: 'snapshot', progressPage: { id, generation, page } })
      if (history !== progressHistory || epoch !== p.chatEpoch || !ls.peers.includes(p)) return
      if (data.id !== id || data.generation !== generation || data.page !== page ||
          !Array.isArray(data.events) || (!data.events.length && data.hostOnly !== true)) throw Error('Invalid progress page')
      for (const event of data.events) history.events.push(event)
      history.pages++
      history.source = null
    }
  } catch {
    history.retryAt = Date.now() + 5000
    setTimeout(() => {
      if (history === progressHistory && s.panel === 'progress') sendState()
    }, 5100)
  } finally {
    history.loading = false
  }
  if (history === progressHistory && s.panel === 'progress') sendState()
}
function pluginData() {
  const target = s.assistant ? assistantRoom()?.target : null
  const active = s.assistant
    ? target
      ? chats().find((c) => c.hostId === target.host && localKey(c) === target.chat)?.id
      : assistantState.previous
    : current()?.id
  const macList = macs().map((p) => ({
    id: p.host,
    label: p.name,
    local: !!p.local,
    status: p.offline ? 'offline' : 'online',
  }))
  const runs = chats()
    .filter((c) => !c.local || (s.panel === 'progress' && c.id === active))
    .map(panelRow)
  if (s.live && s.panel === 'progress') includeProgressHistory(runs.find((r) => r.id === active))
  else progressHistory = null
  return {
    runs,
    macs: macList,
    active,
    dark: s.dark,
    locale: appLocale(),
    mac: macLayout(),
    ask: s.ask,
    all: s.all,
    results: s.openResults,
    settings: fromStore('panel.' + s.panel, {}),
    board: s.panel === 'tasks' ? fromStore('taskLanes', {}) : undefined,
  }
}
// The WebView can present the parent a few frames before its sandboxed
// child. Keep the parent readable until that child confirms the first paint.
function loadingView(title) {
  const view = document.createElement('div')
  view.className = 'loading-view'
  view.setAttribute('role', 'status')
  view.innerHTML = (title ? '<strong>' + esc(title) + '</strong>' : '') +
    '<span>' + mark(1) + tr("Загружаю…") + '</span>'
  return view
}
function panelCover(frame) {
  if (!frame?.isConnected || !frame.hasAttribute('aria-busy')) return
  const chat = frameKind === 'progress' && !s.assistant && current()
  const label = (chat && (chat.progressTitle || chat.title)) || frame.title
  const prev = frame.parentElement.querySelector('.panel-loading')
  if (prev?.querySelector('strong')?.textContent === label) return
  prev?.remove()
  const view = loadingView(label)
  view.classList.add('panel-loading')
  if (chat?.hasProgress && chat.total > 0 && chat.step >= 0) {
    const row = document.createElement('small')
    row.textContent = chat.step + ' / ' + chat.total
    view.querySelector('span').append(row)
  }
  const lines = document.createElement('div')
  lines.setAttribute('aria-hidden', 'true')
  lines.innerHTML = '<i></i><i></i><i></i>'
  view.append(lines)
  frame.after(view)
  // Recreate only on an explicit retry. A slow extension might be doing work.
  clearTimeout(frame.loadingTimer)
  frame.loadingTimer = setTimeout(() => {
    if (view.isConnected && frame.isConnected && frame.hasAttribute('aria-busy'))
      view.insertAdjacentHTML('beforeend', act('retry-panel', icon('refresh-cw', 15) + tr("Загрузить ещё раз"), 'panel-retry'))
  }, 8000)
}
function retryPanel() {
  const frame = $('#plugslot iframe[aria-busy]')
  if (!frame || frameKind !== s.panel) return
  clearTimeout(frame.loadingTimer)
  attachedExtension = null
  frameKind = panelSignature = ''
  frameLoaded = false
  syncPanel()
}
// A new WebKit subframe may display its blank page before srcdoc loads.
// Keep the themed slot visible until this exact frame paints the requested theme.
function prepareFrame(frame, context) {
  const wanted = s.dark ? 'dark' : 'light'
  if (frame.dataset.theme === wanted && frame.panelContext === context) return
  frame.panelContext = context
  frame.paintTicket = ++panelVersion
  frame.dataset.theme = wanted
  frame.inert = true
  frame.setAttribute('aria-busy', 'true')
  panelCover(frame)
}
function revealFrame(frame, theme) {
  if (frame?.isConnected && frame.dataset.theme === theme) {
    clearTimeout(frame.loadingTimer)
    frame.parentElement.querySelector('.panel-loading')?.remove()
    frame.inert = false
    frame.removeAttribute('aria-busy')
  }
}
function extensionDocument() {
  return extensionFrame.replace(
    '<html lang="ru">',
    '<html lang="' + appLanguage + '" data-theme="' + (s.dark ? 'dark' : 'light') + '">',
  )
}
function postToPanel(body) {
  $('#plugslot iframe')?.contentWindow?.postMessage({ coveShell: 1, ...body }, '*')
}
function sendState(force = false) {
  if (s.panel?.startsWith('ext.')) return syncPanel()
  if (frameLoaded && s.panel === frameKind && frameKind) {
    const state = pluginData()
    // Progress events already have a monotonic revision. Ignore their
    // potentially long bodies when checking a live snapshot for changes.
    const signature = JSON.stringify(
      state,
      s.live
        ? function (k, v) {
            return k === 'events' && this.rev != null ? undefined : v
          }
        : undefined,
    )
    if (!force && !state.results && signature === panelSignature) return
    panelSignature = signature
    const frame = $('#plugslot iframe')
    if (frame) {
      frame.title = panelName(frameKind)
      prepareFrame(frame, frameKind === 'progress' ? state.active : undefined)
    }
    postToPanel({ state: { ...state, version: ++panelVersion, paintTicket:frame?.paintTicket },
      drafts: force && frameKind === 'progress' ? [...decisionDrafts] : undefined })
    s.openResults = false
  }
}
function syncPanel() {
  const node = $('#plugslot')
  const extension = customPlugin(s.panel)
  const next = Object.hasOwn(originalPanels, s.panel) ? s.panel : ''
  if (
    !next &&
    !extension?.interactive &&
    Object.hasOwn(originalPanels, frameKind) &&
    node.dataset.live === String(s.live)
  ) {
    // Reopen instantly after a short detour. A long-closed plug-in should
    // release its document, fonts and timers instead of running indefinitely.
    if (!retirePanel)
      retirePanel = setTimeout(() => {
        retirePanel = null
        if (s.panel === frameKind || !Object.hasOwn(originalPanels, frameKind)) return
        node.replaceChildren()
        frameKind = panelSignature = ''
        frameLoaded = false
      }, 20000)
    return
  }
  clearTimeout(retirePanel)
  retirePanel = null
  if (extension?.interactive) {
    panelSignature = ''
    return syncExtension(node, extension)
  }
  attachedExtension = null
  if (frameKind !== next || node.dataset.live !== String(s.live)) {
    panelSignature = ''
    frameKind = next
    frameLoaded = false
    node.replaceChildren()
    node.dataset.live = String(s.live)
    if (!next) return
    const frame = document.createElement('iframe')
    prepareFrame(frame)
    frame.title = panelName(next)
    frame.setAttribute('sandbox', 'allow-scripts')
    frame.srcdoc = originalPanels[next].replace(
      '<html lang="en">',
      '<html lang="' + appLanguage + '"' + (macLayout() ? ' data-mac' : '') + ' class="' + (s.dark ? 'dark' : '') + '">',
    )
    node.append(frame)
  } else if (next) sendState()
  if (next) panelCover(node.querySelector('iframe'))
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
  if (op === 'painted') {
    const frame = $('#plugslot iframe')
    if (frame?.paintTicket === event.data.ticket) revealFrame(frame, event.data.theme)
    return
  }
  if (op === 'ready') {
    frameLoaded = true
    sendState(true)
    return
  }
  if (s.panel !== frameKind) return
  if (op === 'decision-draft' && frameKind === 'progress') {
    const { key, text } = event.data
    if (typeof text !== 'string' || typeof key !== 'string') return
    if (!chats().some((c) => progressQuestions(c).some((q) => decisionDraftKey(c, q) === key))) return
    if (text) decisionDrafts.set(key, text)
    else decisionDrafts.delete(key)
    return
  }
  if (op === 'board-setting' && frameKind === 'tasks') {
    const { key, value } = event.data
    if (
      !['board.opened', 'board.folded'].includes(key) ||
      !Array.isArray(value) ||
      value.length > 5 ||
      !value.every((v) => ['needs_input', 'running', 'review', 'done', 'archived'].includes(v))
    )
      return
    remember('taskLanes', { ...fromStore('taskLanes', {}), [key]: value })
    return
  }
  if (op === 'setting') {
    const { key, value } = event.data
    if (
      !panelSettingKeys.has(key) ||
      !(typeof value === 'boolean' || (typeof value === 'string' && value.length <= 64))
    )
      return
    const store = 'panel.' + frameKind
    remember(store, { ...fromStore(store, {}), [key]: value })
    return
  }
  if (op === 'escape') return back()
  if (op === 'refresh') return s.live ? refreshAll() : sendState(true)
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
      return postToPanel({ seq, error: tr("Вложение недоступно") })
    postToPanel({ seq, result: { opened: 'tab' } })
    presentDoc(r, answer, op === 'result-source')
    return
  }
  if (op === 'preview' && frameKind === 'progress' && s.live && typeof answer === 'string') {
    try {
      const p = ls.peers.find((p) => p.host === r.hostId)
      if (!p || p.offline) throw Error(tr("Мак с этим результатом недоступен"))
      const result = await rpc(p, { type: 'preview', id: r.remote, ref: answer })
      if (event.source === $('#plugslot iframe')?.contentWindow) postToPanel({ seq, result })
    } catch (e) {
      if (event.source === $('#plugslot iframe')?.contentWindow) postToPanel({ seq, error: e.message })
    }
    return
  }
  if (op !== 'answer' || typeof answer !== 'string' || frameKind !== 'progress') return
  try {
    await giveAnswer(r, rev, answer, event.data.questionId, event.data.askedAt)
    if (event.source === $('#plugslot iframe')?.contentWindow)
      postToPanel({ seq, result: { result: 'sent' } })
  } catch (e) {
    if (event.source === $('#plugslot iframe')?.contentWindow) postToPanel({ seq, error: e.message })
  }
})
function progressQuestions(r) {
  if (!r || (!r.questionPending && r.status !== 0)) return []
  if (r.pendingQuestions) return r.pendingQuestions
  // An older host (or the demo) has just one open decision.
  return r.question ? [{ id: r.qid || 'Q1', asked: r.asked || r.updated, question: r.question,
    questionRev: r.questionRev ?? r.rev, options: r.options }] : []
}
async function giveAnswer(r, rev, answer, questionId, askedAt) {
  const q = progressQuestions(r).find((q) => q.id === questionId && q.asked === askedAt)
  if (!q || !answer.trim() || !Number.isSafeInteger(rev) || rev < q.questionRev || rev > r.rev)
    throw Error(tr("Вопрос уже изменился"))
  if (s.live) return liveAnswer(r, answer, rev, q)
  r.rev++
  r.status = 1
  r.answer = answer
  r.updated = Date.now()
  r.note = tr("Применяю ответ и проверяю переход.")
  pruneDecisionDrafts()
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
  return act(
    'dev:' + i,
    `<span class="sim-icon">${icon(ico, 19)}</span><span class="grow"><b>${esc(name)}</b>${hint(size)}</span>${icon('chevron-right', 14)}`,
    'device-row',
    tr("Открыть ") + name,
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
   <div class="monitor">${s.live ? `<img id="frame" hidden alt="${tr("Последний кадр устройства")}"><span id="loading">${tr("Загружаю кадр…")}</span>` : identity?.desktop ? desktopExample(identity, p) : `<div class="bezel ${kind}">${recordArt(true)}</div>`}</div>
  </div>`
}
function menu(title) {
  const c = current(),
    p = popupMac()
  const h = (t) =>
    `<header><b class="grow">${esc(t)}</b><span class="spacer"></span>${btn('dismiss', 'x', tr("Закрыть"), '', 16)}</header>`
  switch (title) {
    case 'chatDelete':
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
    case 'hubTargets':
      return hubMenu(title)
    case 'workers':
      return workersMenu(c)
    case 'tabSwitcher':
      return tabSwitcher(c, p)
    case 'updates':
      return versions()
    case 'wake':
      return wakeMenu()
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
        h(tr("Маки")) +
        macs()
          .map((m, i) =>
            act(
              'machine:' + i,
              macGlyph(m) + `<span class="grow">${esc(m.name)}</span>` + hint(peerRole(m)),
              'line',
            ),
          )
          .join('') +
        (mobilePrimary()
          ? ''
          : line('pair', 'qr-code', tr("Подключить Mac")) + '<div data-nearby>' + nearbyList() + '</div>')
      )
    case 'iconMotion':
      return motionMenu()
    case 'profiles':
      return agentPicker(macs()[s.creating] || p, 'create')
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
      return h(tr("Подключить Mac")) + pairing()
    case 'hostChats':
      return hostChats(macs()[s.target])
    case 'endTerminal':
      return `<header><b>${tr("Завершить процесс?")}</b></header><p>${esc(s.terminal?.profile.label)} · ${esc(s.terminal?.p.name)}</p><div class="team-go">${act('dismiss', tr("Отмена"), 'cancel-agent')}${act('end-confirm', tr("Завершить"), 'remove-agent')}</div>`
    case 'disconnect': {
      const target = macs()[s.target]
      return `<header><b>${esc(target?.name)}</b></header><p>${target?.offline ? tr("Мак недоступен. Подключение будет удалено с этого устройства.") : tr("Терминалы этого подключения закроются. Чтобы вернуться, понадобится новый QR-код.")}</p><div class="team-go">${act('dismiss', tr("Отмена"), 'cancel-agent')}${act('forget-confirm', target?.offline ? tr("Удалить") : tr("Отключить"), 'remove-agent')}</div>`
    }
    case 'host': {
      const m = macs()[s.target]
      return (
        h(m?.name || 'Mac') +
        line('lib-custom:' + s.target, 'pencil', tr("Название и значок")) +
        (!m?.offline ? line('mh:' + s.target, 'monitor-smartphone', 'Myness') : '') +
        (s.live && !m?.via && !m?.local
          ? line('disconnect', 'link-2-off', m?.offline ? tr("Убрать с устройства") : tr("Отключить Mac"))
          : '')
      )
    }
    default:
      return h('Riff')
  }
}
