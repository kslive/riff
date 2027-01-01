const $ = (q) => document.querySelector(q),
  $$ = (q) => [...document.querySelectorAll(q)]
const app = $('#app'),
  lab = $('#lab'),
  surface = $('#surface')
const esc = (v) =>
  String(v ?? '').replace(
    /[<>"'&]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
// HTML strips the first LF directly after a textarea start tag.
// Supply that LF ourselves so Shift+Enter survives a redraw, even at offset 0.
const textareaText = (value) => '\n' + esc(value)
const icon = (k, n = 18) =>
  `<svg class="icon" width="${n}" height="${n}" aria-hidden="true"><use href="#i-${k}"/></svg>`
const btn = (a, ic, t, cl = '', n = 18) =>
  `<button data-a="${esc(a)}" class="btn ${cl}" aria-label="${esc(t)}" title="${esc(t)}">${icon(ic, n)}</button>`
const act = (a, body, cl = '', title = '', expanded) =>
  `<button data-a="${esc(a)}" class="${cl}"${typeof expanded === 'boolean' ? ' aria-expanded="' + expanded + '"' : ''} ${title ? 'title="' + esc(title) + '" aria-label="' + esc(title) + '"' : ''}>${body}</button>`
const line = (a, ic, t, tail = '', cl = '') =>
  act(a, icon(ic) + `<span class="grow">${esc(t)}</span>` + tail, 'line ' + cl)
const hint = (t) => `<span class="hint">${esc(t)}</span>`
const providers = ['Codex', 'Claude', 'Kimi', 'GLM', 'DeepSeek', 'OMP']
const models = ['GPT-5.5', 'Opus 4.8', 'K2', 'GLM', 'DeepSeek', 'OMP']
const statusLabel = (k) => [tr("Ждёт ответа"), tr("В работе"), tr("К проверке"), tr("Готово")][k]
const cNames = ['wait', 'run', 'review', 'ok']
const deviceSizes = { mac: [1440, 920], tab: [1194, 834], fold: [788, 884], phone: [377, 842] }
const panels = {
  get progress(){return ['gauge', tr("Прогресс")]},
  get tasks(){return ['layers', tr("Задачи")]},
  myness: ['monitor-smartphone', 'Myness'],
  get power(){return ['power', tr("Мощности")]},
}
const demoMacs = ['Mac Studio', 'MacBook Pro', 'Mac mini', 'MacBook Air'].map((name, i) => ({
  name,
  host: 'mac-' + i,
  local: i === 0,
  profiles: [
    { id: 'shell', label: 'zsh' },
    ...providers
      .map((label, j) => ({ id: 'agent' + j, label, model: models[j] }))
      .filter((_, j) =>
        [
          [0, 1, 2, 3, 4, 5],
          [0, 1, 5],
          [2, 4, 5],
          [0, 3],
        ][i].includes(j),
      ),
  ],
}))
const baseTime = Date.now()
const ago = (m) => baseTime - 60000 * m
function exampleChats() {
const demos = [
  [tr("Эфир на Fold"), 0, 0, 0, 1, 'Aurora', tr("Плеер готов. Осталось выбрать поведение при сгибе.")],
  [tr("Поиск по транскриптам"), 0, 1, 1, 4, 'Sonar', tr("Проверяю индекс и совпадения.")],
  [tr("Сборка для macOS"), 0, 5, 2, 13, 'Sonar', tr("Архив подписан и готов к проверке.")],
  [tr("Синхронизация заметок"), 1, 1, 1, 6, 'Draft', tr("Проверяю два одновременных изменения.")],
  [tr("Виджет на экран"), 1, 0, 3, 28, 'Aurora', tr("Переключение станции работает с экрана блокировки.")],
  [tr("Экспорт дорожек"), 2, 4, 0, 3, 'Sonar', tr("Выбери формат экспорта.")],
  [tr("Сжатие обложек"), 2, 2, 1, 8, 'Aurora', tr("Проверяю поддержку тёмной темы.")],
  [tr("Подписи в плеере"), 3, 0, 2, 22, 'Aurora', tr("Подписи влезают при размере шрифта 130%.")],
  [tr("Горячие клавиши"), 3, 3, 3, 54, 'Draft', tr("Обновил сочетания для macOS.")],
].map(([title, host, agent, status, mins, project, note], i) => ({
  id: 'run' + i,
  hostId: demoMacs[host].host,
  hostLabel: demoMacs[host].name,
  title,
  project,
  branch: i === 0 ? 'feat/fold' : 'main',
  provider: providers[agent],
  model: models[agent],
  account: 0,
  status,
  rev: 1,
  note,
  began: ago(mins + 19),
  updated: ago(mins),
  draft: '',
  messages: [],
  prompt: [
    '',
    tr("Найди, почему поиск пропускает фразы на стыках транскриптов."),
    tr("Подготовь подписанную сборку для проверки на Маке."),
    tr("Проверь одновременное изменение одной заметки с двух устройств."),
    tr("Дай переключать станции с экрана блокировки."),
    tr("Подготовь дорожки эфира к передаче звукорежиссёру."),
    tr("Уменьши размер обложек. Проверь обе темы."),
    tr("Проверь длинные названия станций при увеличенном тексте."),
    tr("Обнови сочетания клавиш в редакторе заметок."),
  ][i],
  tickets: [
    { title: tr("Проверить исходники"), status: 'done', minutes: 4 },
    { title, status: status < 2 ? 'working' : 'done', minutes: 10 },
    { title: tr("Проверка"), status: status < 2 ? 'not_started' : 'done', minutes: 6 },
  ],
}))
Object.assign(demos[0], {
  results: [
    { id: 'D1', title: tr("Страница эфира"), path: 'aurora.html', kind: 'file' },
    { id: 'D2', title: tr("Переход между экранами"), path: 'fold.mp4', kind: 'file' },
    { id: 'D3', title: tr("Результаты тестов плеера"), path: 'tests.txt', kind: 'report' },
  ],
  prompt:
    tr("Собери экран эфира для Fold. Хочу живую обложку в цвет звука. Покажи, как выглядит на раскрытом экране."),
  progressTitle: tr("Адаптировать плеер к сгибу экрана"),
  note: tr("Проверяю переход между экранами Fold."),
  subject: tr("При складывании"),
  question: tr("Как продолжать эфир на внешнем экране?"),
  options: [tr("Оставить мини-плеер"), tr("Открывать на весь экран")],
  consequences: [
    tr("Обложка свернётся в строку. Эфир не прервётся."),
    tr("После сгиба останется только плеер с обложкой."),
  ],
  recommend: 'A',
  background: tr("В обоих вариантах звук продолжит играть без паузы."),
  ticket: 'T04',
  tickets: [
    [tr("Адаптивная сетка"), 4, 'done'],
    [tr("Живая обложка"), 6, 'done'],
    [tr("Управление эфиром"), 4, 'done'],
    [tr("Переход между экранами"), 5, 'working'],
    [tr("Проверка на планшете"), 3, 'not_started'],
  ].map(([title, minutes, status], i) => ({
    title,
    minutes,
    status,
    at: ago(16 - i * 4),
    stage: i === 3 ? 'Verify' : undefined,
  })),
  activities: [
    { text: tr("Открыл приложение на эмуляторе Fold."), at: ago(5), ticket: 'T04' },
    { text: tr("Прошли все 18 тестов плеера."), at: ago(3), ticket: 'T03' },
    { text: tr("Проверил раскладку на внутреннем экране."), at: ago(2), ticket: 'T04' },
  ],
})
Object.assign(demos[5], {
  question: tr("В каком формате сохранить дорожки?"),
  options: ['WAV', 'FLAC'],
  consequences: [tr("Для монтажа в редакторе."), tr("Для архива без потери качества.")],
  recommend: 'B',
})
return demos
}
const demos = exampleChats()
// Replace only the original fixture fields. Drafts, user-created chats,
// terminal sessions, edits and real provider replies must survive a switch.
function updateSampleCopy(before) {
  const next = exampleChats()
  for (const [i, original] of before.entries()) {
    const current = demos.find((chat) => chat.id === original.id)
    if (!current) continue
    for (const k of Object.keys(original)) {
      if (JSON.stringify(original[k]) !== JSON.stringify(next[i][k]) &&
          JSON.stringify(current[k]) === JSON.stringify(original[k])) current[k]=next[i][k]
    }
  }
}
function fromStore(k, fallback) {
  try {
    return JSON.parse(localStorage.getItem('cove.' + k)) ?? fallback
  } catch {
    return fallback
  }
}
function remember(k, v) {
  try {
    localStorage.setItem('cove.' + k, JSON.stringify(v))
  } catch {}
}
const s = {
  id: demos[0].id,
  panel: 'progress',
  full: false,
  left: true,
  leftSize: fromStore('left', 264),
  motion: fromStore('motion', 'signature'),
  rightSize: fromStore('right', 398),
  termSize: fromStore('term', 277),
  nav: false,
  popup: '',
  tab: '',
  hostId: demoMacs[0].host,
  device: 'auto',
  dark: false,
  folded: new Set(),
  search: '',
  preview: false,
  view: 'studio',
  player: 0,
  playing: false,
  scale: 1,
  ask: false,
  all: false,
  live: false,
  terminal: null,
  actionsOpen: false,
  voice: false,
}
const macs = () => (s.live ? ls.peers : demoMacs)
const chats = () => (s.live ? ls.runs : demos)
const current = () => chats().find((c) => c.id === s.id)
const hostOf = (c) => macs().find((p) => p.host === (c?.hostId || s.hostId)) || macs()[0]
const width = () => app.clientWidth || innerWidth
const small = () => width() < 640
const macLayout = () =>
  desktop() || (edition === 'design' && (s.device === 'mac' || (s.device === 'auto' && width() >= 960)))
const compact = () => width() < 960
const count = (k) => chats().filter((c) => c.status === k).length
const badge = (n, cl = '') => `<span class="badge ${cl}">${n}</span>`
const logo = () => '<span class="logo"></span><strong class="word">Riff</strong>'
const mark = (k) =>
  `<span class="mark ${cNames[k]}" title="${statusLabel(k)}" aria-label="${statusLabel(k)}">${k === 0 ? '' : k === 1 ? '' : icon(k === 2 ? 'circle-dot' : 'check', 14)}</span>`
function panelName(name) {
  return panels[name]?.[1] || customPlugin(name)?.title || tr("Плагин")
}
function since(time) {
  const m = Math.max(0, Math.floor((Date.now() - time) / 60000))
  return !m
    ? tr("сейчас")
    : m < 60
      ? m + tr("м")
      : m < 1440
        ? Math.floor(m / 60) + tr("ч")
        : Math.floor(m / 1440) + tr("д")
}
function getLayout() {
  const w = width(),
    right = !!s.panel,
    full = right && (s.full || small())
  const left = s.left && !small() && (full || !right || w >= 1040)
  const rail = !left && !s.left && w >= (right && !full ? 720 : 640)
  const lw = left ? Math.max(201, Math.min(s.leftSize, w - (right && !full ? 685 : 355), 372)) : 0
  const rw =
    right && !full
      ? Math.max(
          280,
          Math.min(
            s.rightSize,
            w - lw - 314 - (rail ? 58 : 0) - (pinnedAt('right').length ? 44 : 0),
            Math.floor(w * 0.56),
          ),
        )
      : 0
  return { w, left, rail, full, lw, rw, right }
}
function switchChat(id) {
  const c = chats().find((c) => c.id === id)
  if (!c) return
  if (c.parent) return switchChat(c.parent)
  ls.restoreTarget = null
  if (recording && localSpeech()) endDictation(false)
  if (id !== s.id) panelIntents.delete(s.id)
  s.assistant = false
  assistantState.listening = false
  s.voice = false
  s.id = id
  // An explicit choice, including the already selected row, opens the
  // latest message. A snapshot of that chat is not a new navigation.
  s.enterChat = id
  s.hostId = c.hostId
  s.terminal = terminalFor(c)
  s.popup = ''
  s.full = false
  s.nav = false
  s.preview = false
  ls.activeDevice = null
  s.ask = false
  s.openResults = false
  s.all = false
  s.actionsOpen = false
  s.view = 'studio'
  if (s.panel?.startsWith('ext.')) closePanel()
  if (small() || s.panel === 'tasks') s.panel = small() ? '' : 'progress'
}
function openPanel(p, full = false) {
  if (p === 'power' && !powerVisible()) return
  s.nav = false
  s.popup = ''
  s.panel = p
  s.full = full || p === 'tasks'
  s.preview = false
  s.ask = false
  s.openResults = false
  s.all = false
  ls.activeDevice = null
}
function closePanel() {
  s.panel = ''
  s.full = false
  s.preview = false
  s.ask = false
  s.openResults = false
  s.all = false
  s.popup = ''
}
function variant(mode) {
  s.nav = false
  s.popup = ''
  s.live = false
  s.terminal = null
  s.left = true
  switchChat(demos[0].id)
  returnToThread(current())
  s.view = mode
  s.left = mode !== 'solo'
  openPanel(mode === 'board' ? 'tasks' : mode === 'solo' || small() ? '' : 'progress', mode === 'board')
}
function setDevice(device) {
  s.device = device
  sizeSurface()
  if (!s.full && !s.preview && s.view === 'studio') {
    if (small() && s.panel === 'progress') s.panel = ''
    else if (!small() && !s.panel) s.panel = 'progress'
  }
}
function sizeSurface() {
  // Only the design viewer scales a device. Native height changes must
  // preserve the pane sizes and zoom, even if a redraw is unnecessary.
  if (edition !== 'design') return
  const device = deviceSizes[s.device]
  if (!device) {
    for (const key of [
      'width',
      'height',
      'transform',
      'position',
      'left',
      'top',
      'border-radius',
      'box-shadow',
    ])
      app.style.removeProperty(key)
    return
  }
  const [w, h] = device
  const f = Math.min((surface.clientWidth - 18) / w, (surface.clientHeight - 18) / h, 1)
  Object.assign(app.style, {
    width: w + 'px',
    height: h + 'px',
    transform: `translate(-50%,-50%) scale(${f})`,
    position: 'absolute',
    left: '50%',
    top: '50%',
    borderRadius: (s.device === 'phone' ? 32 : 15) + 'px',
    boxShadow: '0 12px 58px #1113',
  })
}
function renderLab() {
  if (edition !== 'design') return
  uiTree.patch(
    lab,
    `<span class="lab-title">${logo()}</span><div class="switch">${[
      ['studio', tr("Диалог")],
      ['solo', tr("Фокус")],
      ['board', tr("Доска")],
    ]
      .map(([k, t]) => act('variant:' + k, t, s.view === k ? 'on' : ''))
      .join('')}</div>
 <div class="switch">${[
   ['auto', tr("Авто")],
   ['mac', 'Mac'],
   ['tab', tr("Планшет")],
   ['fold', 'Fold'],
   ['phone', tr("Телефон")],
 ]
   .map(([k, t]) => act('device:' + k, t, s.device === k ? 'on' : ''))
   .join('')}</div>
 ${act('usage', icon('chart-no-axes-column', 15) + tr("Лимиты"), 'lab-usage')}${btn('dark', s.dark ? 'sun' : 'moon', tr("Сменить тему"))}${btn('reset', 'rotate-ccw', tr("Сбросить макет"))}`,
  )
}
function launchConfig() {
  if (edition !== 'native') window.addEventListener('hashchange', () => location.reload())
  if (edition === 'design') {
    document.body.classList.add('design')
    renderLab()
  }
  let cfg = new URLSearchParams(location.hash.slice(1))
  if (edition === 'design' && Object.hasOwn(deviceSizes, cfg.get('device')))
    s.device = cfg.get('device')
  sizeSurface()
  if (edition !== 'native')
    variant(['board', 'solo'].includes(cfg.get('view')) ? cfg.get('view') : 'studio')
  s.dark = cfg.has('dark')
    ? cfg.get('dark') !== '0'
    : edition === 'native'
      ? fromStore('dark', matchMedia('(prefers-color-scheme: dark)').matches)
      : false
  if (edition === 'native') {
    s.live = true
    s.id = ''
    s.hostId = ''
    closePanel()
    return
  }
  if (cfg.has('welcome') && edition !== 'native') {
    s.live = true
    s.id = ''
    s.hostId = ''
    closePanel()
    return
  }
  if (Object.hasOwn(panels, cfg.get('panel'))) openPanel(cfg.get('panel'), cfg.has('full'))
  if (cfg.has('ask')) {
    openPanel('progress', cfg.has('full'))
    s.ask = true
  }
  if (cfg.has('all')) {
    openPanel('progress', cfg.has('full'))
    s.all = true
  }
  if (cfg.has('screen')) {
    openPanel('myness', true)
    s.preview = true
    ls.activeDevice = { desktop: true, example: 'display', name: tr("Весь экран"), host: peer().host }
  }
  if (cfg.has('viewer')) {
    openPanel('myness', true)
    s.preview = true
  }
  if (cfg.has('nav')) s.nav = true
  for (const name of ['plugins', 'settings']) if (cfg.has(name)) s.popup = name
  if (cfg.has('ota')) {
    appUpdate.preview = true
    s.popup = 'settings'
    setTimeout(() => $('.ota-line')?.scrollIntoView({ block: 'center' }), 80)
  }
  if (s.popup === 'settings') s.prefs = true
  if (cfg.has('voice') || cfg.has('agents-edit') || cfg.has('agents')) {
    s.prefs = true
    s.popup = 'settings'
    s.prefPage = cfg.has('voice') ? 'voice' : 'agents'
  }
  if (cfg.has('mac-edit')) libraryAction('lib-custom:0')
  if (cfg.has('updates')) {
    if (!getLayout().left && !getLayout().rail) s.nav = true
    s.popup = 'updates'
  }
  if (cfg.has('cwd')) {
    const c = demos[1]
    switchChat(c.id)
    closePanel()
    s.pathView = { chat: c.id, host: c.hostId, base: '', ...sampleFolders(hostOf(c), '') }
    s.popup = 'cwd'
  }
  if (cfg.has('folders') && !org(demoMacs[0]).folders.length)
    applyOrg(demoMacs[0], {
      folders: [
        {
          id: 'audio',
          kind: 'folder',
          name: tr("Аудиоплеер"),
          parent: '',
          icon: 'headphones',
          color: '#7554d9',
          pinned: true,
        },
      ],
      chats: { run0: 'audio', run1: 'audio' },
    })
  if (cfg.has('team')) {
    teamExample()
    if (!cfg.has('folded')) s.popup = 'workers'
  }
  if (cfg.has('rename')) {
    s.organizing = demos[0].hostId
    s.organizingChat = demos[0].id
    s.originalAlias = org(demoMacs[0]).aliases?.[demos[0].id] || ''
    s.chatName = demos[0].title
    s.popup = 'chatName'
  }
  if (cfg.has('answer')) {
    const c = demos[0]
    switchChat(c.id)
    closePanel()
    c.formatted = true
    c.prompt = tr("Проверь, что трек продолжает играть при раскрытии Fold.")
    c.draft = ''
    c.status = 3
    c.question = ''
  }
  if (cfg.has('handoff')) {
    const c = demos[1]
    switchChat(c.id)
    closePanel()
    c.offer = {
      id: 'continue',
      label: tr("Подтверждение артефакта"),
      resume: true,
      argv: [],
      status: 'offered',
    }
    c.status = 3
  }
  if (cfg.has('input')) {
    const c = demos[0]
    switchChat(c.id)
    closePanel()
    c.permission = {
      id: 'screen',
      tool: tr("Внешний экран"),
      detail: '',
      question: {
        text: tr("Как продолжить эфир после закрытия Fold?"),
        choices: [
          { label: tr("Оставить мини-плеер"), description: tr("Компактное управление поверх рабочего стола") },
          { label: tr("На весь экран"), description: tr("Показывать плеер с обложкой эфира") },
        ],
      },
    }
  }
  if (cfg.has('approval')) {
    const c = demos[1]
    switchChat(c.id)
    closePanel()
    c.permission = { id: 'one', tool: tr("Сохранить отчёт о проверке"), detail: 'reports/search.md' }
  }
  if (cfg.has('slash')) current().draft = '/'
  if (cfg.has('branch') || cfg.has('permissions') || cfg.has('models') || cfg.has('context'))
    s.popup = cfg.has('branch')
      ? 'branch'
      : cfg.has('models')
        ? 'models'
        : cfg.has('context')
          ? 'contextUsage'
          : 'access'
  if (cfg.has('limits')) s.popup = 'usage'
  if (cfg.has('accounts')) {
    s.creating = 0
    s.popup = 'profiles'
  }
  if (cfg.has('tabs') || cfg.has('term')) openTerminal(demoMacs[0], demoMacs[0].profiles[0])
  if (cfg.has('tabs') || cfg.has('html')) presentDoc(demos[0], 'D1')
  if (cfg.has('tabs') || cfg.has('video')) presentDoc(demos[0], 'D2')
  if (cfg.has('files')) {
    openPanel('progress')
    s.openResults = true
  }
  if (cfg.has('assistant')) {
    openAssistant()
    if (cfg.has('job')) {
      hubAction('hub-sample', '1')
      sendAssistant()
    }
    if (cfg.has('targets')) s.popup = 'hubTargets'
    if (cfg.has('profiles')) s.popup = 'hubProfiles'
  }
}
