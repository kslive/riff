const $ = (q) => document.querySelector(q),
  $$ = (q) => [...document.querySelectorAll(q)]
const app = $('#app'),
  lab = $('#lab'),
  surface = $('#surface')
const esc = (v) =>
  String(v ?? '').replace(
    /[<>"'&]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
  )
const icon = (k, n = 18) =>
  `<svg class="icon" width="${n}" height="${n}" aria-hidden="true"><use href="#i-${k}"/></svg>`
const btn = (a, ic, t, cl = '', n = 18) =>
  `<button data-a="${esc(a)}" class="btn ${cl}" aria-label="${esc(t)}" title="${esc(t)}">${icon(ic, n)}</button>`
const act = (a, body, cl = '', title = '') =>
  `<button data-a="${esc(a)}" class="${cl}" ${title ? 'title="' + esc(title) + '" aria-label="' + esc(title) + '"' : ''}>${body}</button>`
const line = (a, ic, t, tail = '', cl = '') =>
  act(a, icon(ic) + `<span class="grow">${esc(t)}</span>` + tail, 'line ' + cl)
const hint = (t) => `<span class="hint">${esc(t)}</span>`
const providers = ['Codex', 'Claude', 'Kimi', 'GLM', 'DeepSeek', 'OMP']
const models = ['GPT-5.5', 'Opus 4.8', 'K2', 'GLM', 'DeepSeek', 'OMP']
const labels = ['Ждёт ответа', 'В работе', 'Проверить', 'Готово']
const cNames = ['wait', 'run', 'review', 'ok']
const deviceSizes = { mac: [1440, 920], tab: [1194, 834], fold: [788, 884], phone: [377, 842] }
const panels = {
  progress: ['gauge', 'Прогресс'],
  tasks: ['layers', 'Задачи'],
  myness: ['monitor-smartphone', 'Myness'],
  extensions: ['blocks', 'Плагины'],
}
const demoMacs = ['Mac Studio', 'MacBook Pro', 'Mac mini', 'MacBook Air'].map((name, i) => ({
  name,
  host: 'mac-' + i,
  local: i === 0,
  profiles: [
    { id: 'shell', label: 'zsh' },
    ...providers.map((label, j) => ({ id: 'agent' + j, label })),
  ],
}))
const baseTime = Date.now()
const ago = (m) => baseTime - 60000 * m
const demos = [
  ['Эфир на Fold', 0, 0, 0, 1, 'Aurora', 'Плеер готов. Осталось выбрать поведение при сгибе.'],
  ['Поиск по транскриптам', 0, 1, 1, 4, 'Sonar', 'Проверяю индекс и совпадения.'],
  ['Сборка для macOS', 0, 5, 2, 13, 'Sonar', 'Архив подписан и готов к проверке.'],
  ['Синхронизация заметок', 1, 1, 1, 6, 'Draft', 'Проверяю два одновременных изменения.'],
  ['Виджет на экран', 1, 0, 3, 28, 'Aurora', 'Переключение станции работает с экрана блокировки.'],
  ['Экспорт дорожек', 2, 4, 0, 3, 'Sonar', 'Выбери формат экспорта.'],
  ['Сжатие обложек', 2, 2, 1, 8, 'Aurora', 'Проверяю поддержку тёмной темы.'],
  ['Подписи в плеере', 3, 0, 2, 22, 'Aurora', 'Подписи влезают при размере шрифта 130%.'],
  ['Горячие клавиши', 3, 3, 3, 54, 'Draft', 'Обновил сочетания для macOS.'],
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
  prompt: 'Проверь, как работает «' + title + '», и собери результат.',
  tickets: [
    { title: 'Проверить исходники', status: 'done', minutes: 4 },
    { title, status: status < 2 ? 'working' : 'done', minutes: 10 },
    { title: 'Проверка', status: status < 2 ? 'not_started' : 'done', minutes: 6 },
  ],
}))
Object.assign(demos[0], {
  prompt:
    'Собери экран эфира для Fold. Хочу живую обложку в цвет звука. Покажи, как выглядит на раскрытом экране.',
  subtitle: 'Плеер для Android',
  note: 'Проверяю переход между экранами Fold.',
  subject: 'При складывании',
  question: 'Как продолжать эфир на внешнем экране?',
  options: ['Оставить мини-плеер', 'Открывать на весь экран'],
  consequences: [
    'Обложка свернётся в строку. Эфир не прервётся.',
    'После сгиба останется только плеер с обложкой.',
  ],
  recommend: 'A',
  background: 'В обоих вариантах звук продолжит играть без паузы.',
  ticket: 'T04',
  tickets: [
    ['Адаптивная сетка', 4, 'done'],
    ['Живая обложка', 6, 'done'],
    ['Управление эфиром', 4, 'done'],
    ['Переход между экранами', 5, 'working'],
    ['Проверка на планшете', 3, 'not_started'],
  ].map(([title, minutes, status], i) => ({
    title,
    minutes,
    status,
    at: ago(16 - i * 4),
    stage: i === 3 ? 'Verify' : undefined,
  })),
  activities: [
    { text: 'Открыл приложение на эмуляторе Fold.', at: ago(5), ticket: 'T04' },
    { text: 'Прошли все 18 тестов плеера.', at: ago(3), ticket: 'T03' },
    { text: 'Проверил раскладку на внутреннем экране.', at: ago(2), ticket: 'T04' },
  ],
})
Object.assign(demos[5], {
  question: 'В каком формате сохранить дорожки?',
  options: ['WAV', 'FLAC'],
  consequences: ['Для монтажа в редакторе.', 'Для архива без потери качества.'],
  recommend: 'B',
})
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
  rightSize: fromStore('right', 398),
  nav: false,
  popup: '',
  tab: '',
  hostId: demoMacs[0].host,
  device: 'auto',
  dark: false,
  folded: new Set(),
  search: '',
  preview: false,
  deviceHost: null,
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
const compact = () => width() < 960
const count = (k) => chats().filter((c) => c.status === k).length
const badge = (n, cl = '') => `<span class="badge ${cl}">${n}</span>`
const logo = () => '<span class="logo"></span><strong class="word">Cove</strong>'
const mark = (k) =>
  `<span class="mark ${cNames[k]}" title="${labels[k]}" aria-label="${labels[k]}">${k === 0 ? '' : k === 1 ? '' : icon(k === 2 ? 'circle-dot' : 'check', 14)}</span>`
function panelName(name) {
  return panels[name]?.[1] || 'Плагин'
}
function since(time) {
  const m = Math.max(0, Math.floor((Date.now() - time) / 60000))
  return !m
    ? 'сейчас'
    : m < 60
      ? m + 'м'
      : m < 1440
        ? Math.floor(m / 60) + 'ч'
        : Math.floor(m / 1440) + 'д'
}
function getLayout() {
  const w = width(),
    right = !!s.panel,
    full = right && (s.full || small())
  const left = !full && s.left && !small() && (!right || w >= 1040)
  const rail = !left && !s.left && !full && w >= (right ? 720 : 640)
  const lw = left ? Math.max(201, Math.min(s.leftSize, w - (right ? 685 : 355), 372)) : 0
  const rw =
    right && !full
      ? Math.max(280, Math.min(s.rightSize, w - lw - 326 - (rail ? 58 : 0), Math.floor(w * 0.56)))
      : 0
  return { w, left, rail, full, lw, rw, right }
}
function switchChat(id) {
  const c = chats().find((c) => c.id === id)
  if (!c) return
  s.id = id
  s.hostId = c.hostId
  s.terminal = null
  s.popup = ''
  s.full = false
  s.nav = false
  s.preview = false
  s.deviceHost = null
  s.ask = false
  s.all = false
  s.actionsOpen = false
  s.view = 'studio'
  if (small() || s.panel === 'tasks') s.panel = small() ? '' : 'progress'
}
function openPanel(p, full = false) {
  s.nav = false
  s.popup = ''
  s.panel = p
  s.full = full
  s.preview = false
  s.ask = false
  s.all = false
  s.deviceHost = null
}
function closePanel() {
  s.panel = ''
  s.full = false
  s.preview = false
  s.ask = false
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
  lab.innerHTML = `<span class="lab-title">${logo()}<small>Пример</small></span><div class="switch">${[
    ['studio', 'Диалог'],
    ['solo', 'Фокус'],
    ['board', 'Доска'],
  ]
    .map(([k, t]) => act('variant:' + k, t, s.view === k ? 'on' : ''))
    .join('')}</div>
 <div class="switch">${[
   ['auto', 'Авто'],
   ['mac', 'Mac'],
   ['tab', 'Планшет'],
   ['fold', 'Fold'],
   ['phone', 'Телефон'],
 ]
   .map(([k, t]) => act('device:' + k, t, s.device === k ? 'on' : ''))
   .join('')}</div>
 ${act('usage', icon('gauge', 15) + 'Лимиты', 'lab-usage')}${btn('dark', s.dark ? 'sun' : 'moon', 'Сменить тему')}${btn('reset', 'rotate-ccw', 'Сбросить пример')}`
}
function launchConfig() {
  if (edition === 'design') {
    document.body.classList.add('design')
    renderLab()
  }
  let cfg = new URLSearchParams(location.hash.slice(1))
  if (edition === 'design' && Object.hasOwn(deviceSizes, cfg.get('device')))
    s.device = cfg.get('device')
  sizeSurface()
  variant(['board', 'solo'].includes(cfg.get('view')) ? cfg.get('view') : 'studio')
  s.dark = cfg.has('dark')
    ? cfg.get('dark') !== '0'
    : edition === 'native'
      ? fromStore('dark', matchMedia('(prefers-color-scheme: dark)').matches)
      : false
  if (edition === 'native' && !cfg.has('demo')) {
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
  if (cfg.has('viewer')) {
    openPanel('myness', true)
    s.preview = true
  }
  if (cfg.has('nav')) s.nav = true
  if (cfg.has('limits')) s.popup = 'usage'
  if (cfg.has('accounts')) {
    demos[0].provider = 'Claude'
    demos[0].model = models[1]
    demos[0].account = 0
    s.popup = 'accounts'
  }
  if (cfg.has('term')) openTerminal(demoMacs[0], demoMacs[0].profiles[0])
}
