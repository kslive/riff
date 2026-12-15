import { connectPanelLanguage } from './locale-panel.ts'
import { tr } from '../shared/i18n.ts'
// Панель «Задачи» в правой боковой панели Orca. Доску строит воркер (`tasks.board`), панель
// перерисовывает её по `tasks.changed`, считает таймеры каждую секунду и шлёт действия
// (`tasks.action`). Доска — колонки рядом, как у Better Paseo; уже 420 px — вкладки колонок.
// Подэкраны «Подробности» и «Фильтры» с «‹ Задачи» (Esc тоже).
import { defaultLane, STOP_CONFIRM_MS } from '../shared/actions.ts'
import { EMPTY_FILTERS, LANE_ORDER, type BoardFilters, type LaneId, type TaskCard } from '../shared/model.ts'
import { ARCHIVE_PAGE, type BoardView, type DetailView } from '../shared/protocol.ts'
import { CARD_FIELDS, CARD_PRESETS, DEFAULT_SETTINGS, DENSITIES, DONE_WINDOWS, densityOf, parseSettings, SETTING_KEYS, type CardSettings, type Density } from '../shared/settings.ts'
import { laneLayout, menuPlace } from './geometry.ts'
import { frame, play, syncLoops, tick } from './motion.ts'
import { boardLanes, laneCollapsed, renderApp, shownCollapsed, timerText, viewMode, type Model, type Part, type Screen } from './render.ts'
import { applyGeometry } from './ui/orca-ui.ts'

const PING_MS = 20_000
const DETAIL_TEXTS_MS = 15_000
/**
 * Колонки, развёрнутые руками, в хранилище плагина. Ключи новые: открытые группы старого списка
 * («panel.groups», «panel.folded») доске не подходят — по ним «Готово» открывалась пустой колонкой.
 */
const GROUPS_KEY = 'board.opened'
/** Колонки с задачами, свёрнутые руками в полосу. */
const FOLDED_KEY = 'board.folded'

const model: Model = {
  now: Date.now(),
  width: document.documentElement.clientWidth || window.innerWidth,
  board: null,
  loading: true,
  error: null,
  screen: 'board',
  direction: 'none',
  lane: 'running',
  expanded: new Set(),
  groups: new Set(),
  folded: new Set(),
  lastOpened: null,
  search: false,
  menu: null,
  stopArm: null,
  busy: new Map(),
  notice: null,
  detailId: null,
  detail: null,
  detailLoading: false,
  detailError: null,
  renaming: false,
  unfolded: new Set(),
  archiveLimit: ARCHIVE_PAGE,
  showErrors: false
}

let query = ''
let detailTextsAt = 0
/** Колонку вкладок выбирают один раз по правилу (ждут → идут), дальше — человек или tasks.navigate. */
let laneChosen = false

function errorText(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) {
    const message = String((error as { message: unknown }).message)
    return message.replace(/^Error:\s*/, '') || tr('Не получилось')
  }
  return String(error)
}

// ── отрисовка ───────────────────────────────────────────────────────────────────────────────

const lastHtml = new WeakMap<Element, string>()
const appEl = document.getElementById('app') as HTMLElement

function setHtml(target: HTMLElement, html: string): void {
  if (lastHtml.get(target) === html) return
  lastHtml.set(target, html)
  target.innerHTML = html
}

function patch(container: HTMLElement, parts: Part[]): void {
  const existing = new Map<string, HTMLElement>()
  for (const child of Array.from(container.children)) {
    if (child instanceof HTMLElement && child.dataset.key) existing.set(child.dataset.key, child)
  }
  parts.forEach((part, index) => {
    let node = existing.get(part.key)
    existing.delete(part.key)
    if (node && 'children' in part !== Boolean(node.dataset.container)) {
      node.remove()
      node = undefined
    }
    if (!node) {
      node = document.createElement('div')
      node.dataset.key = part.key
      if ('children' in part) node.dataset.container = '1'
    }
    const className = part.className ?? ''
    if (node.className !== className) node.className = className
    if ('children' in part) patch(node, part.children)
    else setHtml(node, part.html)
    const at = container.children[index]
    if (at !== node) container.insertBefore(node, at ?? null)
  })
  for (const stale of existing.values()) stale.remove()
}

function cardsById(): Map<string, TaskCard> {
  const out = new Map<string, TaskCard>()
  for (const lane of Object.values(model.board?.lanes ?? {})) for (const card of lane.cards) out.set(card.id, card)
  if (model.detail) out.set(model.detail.card.id, model.detail.card)
  return out
}

type Timed = Parameters<typeof timerText>[0]

/** Всё, у чего на экране идёт время: задачи и их подзадачи (подзадача-субагент — «родитель~id»). */
function timedById(): Map<string, Timed> {
  const out = new Map<string, Timed>()
  for (const card of cardsById().values()) {
    out.set(card.id, card)
    for (const child of card.children) {
      if (!child.timing || !child.lane) continue
      const timed = { lane: child.lane, timing: child.timing, waitingOnSubtasks: child.waitingOnSubtasks }
      out.set(child.kind === 'provider' ? `${card.id}~${child.id}` : child.id, out.get(child.id) ?? timed)
    }
  }
  return out
}

/** Таймеры идут каждую секунду без перерисовки. */
function tickTimers(): void {
  const now = Date.now()
  const timed = timedById()
  for (const node of Array.from(document.querySelectorAll<HTMLElement>('[data-timer]'))) {
    const item = timed.get(node.dataset.timer ?? '')
    if (!item) continue
    const text = timerText(item, now, node.dataset.mode === 'full' || node.dataset.mode === 'short' ? node.dataset.mode : 'meta')
    if (text && node.textContent !== text) {
      node.textContent = text
      tick(node)
    }
  }
}

// Строки появляются с коротким подъёмом только при входе на экран, а не при каждом обновлении доски.
let calmTimer: ReturnType<typeof setTimeout> | null = null
let boardShown = false

function render(): void {
  model.now = Date.now()
  const entering = model.direction !== 'none' || !appEl.firstElementChild || (model.board !== null && !boardShown)
  boardShown = model.board !== null
  if (entering) {
    appEl.classList.remove('calm')
    if (calmTimer) clearTimeout(calmTimer)
    calmTimer = setTimeout(() => appEl.classList.add('calm'), 600)
  }
  const before = frame(appEl)
  const focus = focusKey()
  patch(appEl, renderApp(model))
  model.direction = 'none'
  applyGeometry(appEl)
  layoutBoard()
  placeMenu()
  showPickedTab()
  restoreFocus(focus)
  play(appEl, before, lanesById(), entering)
  armCountdown()
  syncLoops()
  const input = document.getElementById('q') as HTMLInputElement | null
  if (input && document.activeElement !== input && input.value !== query) input.value = query
}

/** Колонка каждой карточки доски: motion.ts решает, куда улетела карточка, которой больше не видно. */
function lanesById(): Map<string, LaneId> {
  const out = new Map<string, LaneId>()
  for (const lane of Object.values(model.board?.lanes ?? {})) for (const card of lane.cards) out.set(card.id, lane.id)
  return out
}

/** Пересборка разметки заменяет кнопки: фокус возвращается на ту же кнопку (по её тегу и data-атрибутам). */
function focusKey(): string | null {
  const el = document.activeElement
  if (!(el instanceof HTMLElement) || !appEl.contains(el) || el.id) return null
  const attrs = Object.entries(el.dataset)
  if (attrs.length === 0) return null
  return el.tagName.toLowerCase() + attrs.map(([key, value]) => `[data-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${CSS.escape(value ?? '')}"]`).join('')
}

function restoreFocus(selector: string | null): void {
  const active = document.activeElement
  if (!selector || (active && active !== document.body && active.isConnected)) return
  appEl.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true })
}

/** Взведённый Стоп: полоска на кнопке тает до конца окна подтверждения — с той же точки после пересборки. */
function armCountdown(): void {
  const arm = model.stopArm
  if (!arm) return
  const delay = `${arm.until - Date.now() - STOP_CONFIRM_MS}ms`
  for (const node of Array.from(appEl.querySelectorAll<HTMLElement>('.cbtn.armed, .btn.armed, .m-item.armed'))) {
    node.style.setProperty('--arm-ms', `${STOP_CONFIRM_MS}ms`)
    node.style.setProperty('--arm-delay', delay)
  }
}

/** Ширина колонок доски (geometry.ts) — через CSSOM: стилей в разметке нет. */
function layoutBoard(): void {
  const row = appEl.querySelector<HTMLElement>('.board')
  if (!row) return
  const lanes = Array.from(row.children).filter((node) => node.classList.contains('lane'))
  const layout = laneLayout(row.clientWidth, lanes.map((lane) => lane.classList.contains('collapsed')))
  const width = `${layout.laneWidth}px`
  if (row.style.getPropertyValue('--lane-w') !== width) row.style.setProperty('--lane-w', width)
  row.classList.toggle('scrolls', layout.scroll)
}

/** Меню доски всплывает у своей кнопки, поверх колонок; снизу тесно — над кнопкой. */
function placeMenu(): void {
  const menu = appEl.querySelector<HTMLElement>('.overlay .menu.float')
  if (!menu) return
  const anchor = appEl.querySelector<HTMLElement>(`.screen [data-menu="${CSS.escape(menu.dataset.anchor ?? '')}"]`)
  if (!anchor) return
  const place = menuPlace(anchor.getBoundingClientRect(), { width: menu.offsetWidth, height: menu.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }, menu.dataset.align === 'start' ? 'start' : 'end')
  menu.style.top = `${place.top}px`
  menu.style.left = `${place.left}px`
}

let shownTab: string | null = null

/** Выбранная вкладка узкой панели всегда видна в листающейся строке вкладок. */
function showPickedTab(): void {
  const tab = appEl.querySelector<HTMLElement>('.tabs .tab.on')
  const key = tab?.dataset.lane ?? null
  if (!tab || key === shownTab) return
  shownTab = key
  tab.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

// ── данные ──────────────────────────────────────────────────────────────────────────────────

let boardLoading = false
let boardAgain = false

async function loadBoard(): Promise<void> {
  if (boardLoading) {
    boardAgain = true
    return
  }
  boardLoading = true
  model.loading = true
  try {
    const board = (await orca.plugin.request('tasks.board', { archiveLimit: model.archiveLimit })) as unknown as BoardView
    model.board = withViewFields(board)
    model.error = null
    if (!laneChosen) {
      laneChosen = true
      model.lane = defaultLane(board.lanes.needs_input.cards.length, board.lane)
    }
    if (document.activeElement?.id !== 'q') query = board.filters.query
  } catch (error) {
    model.error = tr('Доска не загрузилась: {0}', errorText(error))
  }
  model.loading = false
  boardLoading = false
  render()
  if (boardAgain) {
    boardAgain = false
    void loadBoard()
  }
}

async function loadDetails(id: string, texts: boolean): Promise<void> {
  model.detailLoading = true
  render()
  try {
    const view = (await orca.plugin.request('tasks.details', { id, texts }, { timeoutMs: 40_000 })) as unknown as DetailView
    if (model.detailId !== id) return
    if (!texts && model.detail?.card.id === id) view.texts = model.detail.texts
    else detailTextsAt = Date.now()
    model.detail = view
    model.detailError = null
  } catch (error) {
    if (model.detailId !== id) return
    model.detailError = errorText(error)
  }
  model.detailLoading = false
  render()
}

async function setFilters(next: BoardFilters): Promise<void> {
  if (!model.board) return
  model.board = { ...model.board, filters: next }
  try {
    await orca.plugin.request('tasks.filters.set', { filters: next as unknown as Record<string, never> })
  } catch (error) {
    model.error = tr('Фильтры не применились: {0}', errorText(error))
  }
  await loadBoard()
}

function currentFilters(): BoardFilters {
  return model.board?.filters ?? { ...EMPTY_FILTERS }
}

// ── переходы ────────────────────────────────────────────────────────────────────────────────

/** Где стояла доска: ряд колонок вбок и каждая колонка вниз — экран «Подробности» её заменяет. */
const boardScroll = { left: 0, lists: new Map<string, number>() }

function saveBoardScroll(): void {
  boardScroll.left = appEl.querySelector<HTMLElement>('.board')?.scrollLeft ?? 0
  boardScroll.lists.clear()
  for (const list of Array.from(appEl.querySelectorAll<HTMLElement>('.lane-list'))) {
    const key = list.parentElement?.dataset.key
    if (key) boardScroll.lists.set(key, list.scrollTop)
  }
}

function restoreBoardScroll(): void {
  const row = appEl.querySelector<HTMLElement>('.board')
  if (row) row.scrollLeft = boardScroll.left
  for (const list of Array.from(appEl.querySelectorAll<HTMLElement>('.lane-list'))) {
    const top = boardScroll.lists.get(list.parentElement?.dataset.key ?? '')
    if (top) list.scrollTop = top
  }
}

function go(screen: Screen, detailId: string | null = null): void {
  if (model.screen === 'board') saveBoardScroll()
  model.direction = screen === 'board' ? 'back' : 'fwd'
  model.screen = screen
  model.menu = null
  model.renaming = false
  if (screen === 'details' && detailId) {
    if (model.detailId !== detailId) {
      model.detail = null
      model.unfolded = new Set()
    }
    model.detailId = detailId
    model.detailError = null
    void loadDetails(detailId, true)
  }
  if (screen !== 'details') {
    model.detailId = null
    model.detail = null
  }
  render()
  window.scrollTo(0, 0)
  if (screen === 'board') restoreBoardScroll()
  if (screen !== 'board') document.querySelector<HTMLElement>('.subhead .back')?.focus({ preventScroll: true })
}

// ── действия ────────────────────────────────────────────────────────────────────────────────

let noticeTimer: ReturnType<typeof setTimeout> | null = null

function notify(text: string, tone: 'ok' | 'error', id?: string): void {
  model.notice = { text, tone, ...(id ? { id } : {}) }
  if (noticeTimer) clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => {
    model.notice = null
    render()
  }, tone === 'error' ? 8_000 : 4_000)
}

async function act(id: string, action: string, extra: Record<string, string | boolean> = {}): Promise<void> {
  model.busy.set(id, action)
  model.menu = null
  render()
  try {
    const result = (await orca.plugin.request('tasks.action', { id, action, ...extra }, { timeoutMs: 45_000 })) as { ok: boolean; message?: string }
    if (!result.ok) notify(result.message ?? tr('Не получилось'), 'error', id)
    else if (result.message) notify(result.message, 'ok', id)
    if (action === 'rename') model.renaming = false
  } catch (error) {
    notify(errorText(error), 'error', id)
  }
  model.busy.delete(id)
  render()
  void loadBoard()
  if (model.screen === 'details' && model.detailId) void loadDetails(model.detailId, action === 'rename' || action === 'read' || action === 'approve')
}

function stopPressed(id: string, withChildren: boolean): void {
  const now = Date.now()
  const arm = model.stopArm
  if (arm && arm.id === id && arm.withChildren === withChildren && arm.until > now) {
    model.stopArm = null
    void act(id, 'stop', { withChildren })
    return
  }
  // Первое нажатие только взводит Стоп; второе в течение 3 с — останавливает. Меню «⋯» остаётся
  // открытым: в нём пункт Стоп стал красным «Точно остановить?».
  model.stopArm = { id, withChildren, until: now + STOP_CONFIRM_MS }
  render()
  setTimeout(() => {
    if (model.stopArm && model.stopArm.until <= Date.now()) {
      model.stopArm = null
      render()
    }
  }, STOP_CONFIRM_MS + 50)
}

async function copy(text: string, id?: string): Promise<void> {
  let done = false
  try {
    await navigator.clipboard.writeText(text)
    done = true
  } catch {
    try {
      await orca.plugin.request('tasks.copy', { text })
      done = true
    } catch {
      done = false
    }
  }
  model.menu = null
  notify(done ? tr('Скопировано') : tr('Не удалось скопировать'), done ? 'ok' : 'error', id)
  render()
}

function findCard(id: string): TaskCard | undefined {
  return cardsById().get(id)
}

const CLICKABLE =
  '[data-act],[data-menu],[data-details],[data-expand],[data-lane],[data-lane-toggle],[data-group],[data-host],[data-facet],[data-go],[data-action],[data-copy],[data-copy-text],[data-rename],[data-fold],[data-view]'

// ── меню «Вид»: те же ключи настроек Orca, что и экран Настроек ─────────────────────────────

/** Настройки Orca как есть (плоский словарь): меню пишет в них, воркер слышит и пересобирает доску. */
let viewRaw: Record<string, unknown> = {}
let viewWrites = 0

async function loadView(): Promise<void> {
  try {
    viewRaw = (await orca.settings.get()) as Record<string, unknown>
    model.view = parseSettings(viewRaw)
  } catch {
    // настроек не прочитать — меню покажет то, с чем воркер собрал доску
  }
}

/** Пока меню пишет настройки, карточки уже рисуются с новыми полями; доска от воркера догонит. */
function withViewFields(board: BoardView): BoardView {
  if (viewWrites === 0 || !model.view) return board
  return { ...board, settings: { ...board.settings, density: model.view.density, card: { ...model.view.card } } }
}

async function writeView(next: Record<string, string | boolean>): Promise<void> {
  const changes = Object.entries(next).filter(([key, value]) => viewRaw[key] !== value)
  if (changes.length === 0) return
  viewRaw = { ...viewRaw, ...next }
  model.view = parseSettings(viewRaw)
  viewWrites += 1
  model.viewPending = true
  if (model.board) model.board = withViewFields(model.board)
  render()
  try {
    for (const [key, value] of changes) await orca.settings.set(key, value)
  } catch (error) {
    notify(tr('Настройка не сохранилась: {0}', errorText(error)), 'error')
    await loadView()
  }
  viewWrites -= 1
  model.viewPending = viewWrites > 0
  render()
  void loadBoard()
}

/**
 * Поля карточки: плотность остаётся пресетом, пока поля с ним совпадают, иначе становится «Свои»;
 * сами поля пишутся в ключи «Своих», чтобы Настройки Orca показывали то же, что доска.
 */
function cardWrites(card: CardSettings, density: Density): Record<string, string | boolean> {
  const keep = density !== 'custom' && CARD_FIELDS.every((field) => CARD_PRESETS[density][field] === card[field])
  const out: Record<string, string | boolean> = { [SETTING_KEYS.density]: keep ? density : densityOf(card) }
  for (const field of CARD_FIELDS) out[SETTING_KEYS.card[field]] = card[field]
  return out
}

function setView(kind: string, value: string): void {
  const view = model.view ?? model.board?.settings
  if (!view) return
  if (kind === 'density' && (DENSITIES as readonly string[]).includes(value)) void writeView({ [SETTING_KEYS.density]: value })
  else if (kind === 'field' && (CARD_FIELDS as readonly string[]).includes(value)) {
    const field = value as keyof CardSettings
    void writeView(cardWrites({ ...view.card, [field]: !view.card[field] }, view.density))
  } else if (kind === 'subtasks') {
    // «Карточками» — у каждой подзадачи своя карточка; «В карточке» и «Скрыть» — строки на карточке чата есть или нет.
    if (value === 'cards') void writeView({ [SETTING_KEYS.hideSubtasks]: false })
    else void writeView({ [SETTING_KEYS.hideSubtasks]: true, ...cardWrites({ ...view.card, subtasks: value === 'rows' }, view.density) })
  } else if (kind === 'window' && (DONE_WINDOWS as readonly string[]).includes(value)) void writeView({ [SETTING_KEYS.doneWindow]: value })
  else if (kind === 'archive') void writeView({ [SETTING_KEYS.showArchived]: !view.showArchived })
  else if (kind === 'reset') {
    void writeView({
      ...cardWrites({ ...DEFAULT_SETTINGS.card }, DEFAULT_SETTINGS.density),
      [SETTING_KEYS.doneWindow]: DEFAULT_SETTINGS.doneWindow,
      [SETTING_KEYS.hideSubtasks]: DEFAULT_SETTINGS.hideSubtasks,
      [SETTING_KEYS.showArchived]: DEFAULT_SETTINGS.showArchived
    })
  }
}

// ── колонки: свернуть и развернуть ──────────────────────────────────────────────────────────

const isLane = (lane: unknown): lane is LaneId => LANE_ORDER.includes(lane as LaneId)

function saveLanes(): void {
  void orca.storage.set(GROUPS_KEY, [...model.groups]).catch(() => undefined)
  void orca.storage.set(FOLDED_KEY, [...model.folded]).catch(() => undefined)
}

async function loadLanes(): Promise<void> {
  try {
    const [groups, folded] = await Promise.all([orca.storage.get(GROUPS_KEY), orca.storage.get(FOLDED_KEY)])
    if (Array.isArray(groups)) model.groups = new Set(groups.filter(isLane))
    if (Array.isArray(folded)) model.folded = new Set(folded.filter(isLane))
  } catch {
    // нет хранилища — колонки свёрнуты по правилу
  }
}

/**
 * Свернуть колонку в полосу или развернуть; open задаёт, что именно. Решает то, что видно на доске:
 * колонка, свёрнутая только потому, что не влезла рядом, разворачивается и забирает место себе.
 */
function toggleLane(lane: LaneId, open?: boolean): void {
  const board = model.board
  if (!board) return
  const index = boardLanes(board).indexOf(lane)
  if (index < 0) return
  const shown = shownCollapsed(board, model)[index]
  const want = open ?? shown
  if (want) model.lastOpened = lane
  else if (model.lastOpened === lane) model.lastOpened = null
  // Хранится только выбор руками; колонка, свёрнутая лишь потому, что не влезла, ничего не пишет.
  const stored = laneCollapsed(board, lane, model)
  if (want === !stored) return
  const groups = new Set(model.groups)
  const folded = new Set(model.folded)
  if (want) {
    folded.delete(lane)
    groups.add(lane)
  } else {
    groups.delete(lane)
    folded.add(lane)
  }
  model.groups = groups
  model.folded = folded
  saveLanes()
}

/** Показать колонку: на вкладках — выбрать её, на доске — развернуть и долистать до неё. */
function showLane(lane: LaneId): void {
  model.lane = lane
  model.menu = null
  if (viewMode(model) === 'lanes') toggleLane(lane, true)
  render()
  if (viewMode(model) === 'lanes') appEl.querySelector<HTMLElement>(`.board [data-key="lane:${lane}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

function openSearch(open: boolean): void {
  model.search = open
  render()
  if (open) document.getElementById('q')?.focus()
}

document.addEventListener('click', (event) => {
  const target = (event.target as Element | null)?.closest<HTMLElement>(CLICKABLE)
  if (!target) {
    // Щелчок по пустому месту меню «Вид» его не закрывает: там переключают несколько настроек подряд.
    if ((event.target as Element | null)?.closest('.vmenu')) return
    if (model.menu) {
      model.menu = null
      render()
    }
    return
  }
  if (target instanceof HTMLButtonElement && target.disabled) return
  const data = target.dataset
  if (data.act && data.id) {
    if (data.act === 'stop') stopPressed(data.id, data.children === '1')
    else if (data.act === 'approve') void act(data.id, 'approve', { buttonKey: data.button ?? '' })
    else if (data.act === 'archive') void act(data.id, 'archive', { scope: data.scope === 'tree' ? 'tree' : 'self' })
    else void act(data.id, data.act)
  } else if (data.view) {
    setView(data.view, data.value ?? '')
  } else if (data.menu) {
    model.menu = model.menu === data.menu ? null : data.menu
    render()
    // С клавиатуры (detail 0) фокус уходит в открытое меню «Вид».
    if (model.menu === 'view' && event.detail === 0) appEl.querySelector<HTMLElement>('.vmenu [data-view]')?.focus({ preventScroll: true })
  } else if (data.details) {
    go('details', data.details)
  } else if (data.expand) {
    const next = new Set(model.expanded)
    if (next.has(data.expand)) next.delete(data.expand)
    else next.add(data.expand)
    model.expanded = next
    render()
  } else if (data.laneToggle) {
    if (isLane(data.laneToggle)) toggleLane(data.laneToggle)
    model.menu = null
    render()
  } else if (data.lane) {
    showLane(data.lane as LaneId)
    void orca.plugin.request('tasks.lane.set', { lane: model.lane }).catch(() => undefined)
  } else if (data.host) {
    const filters = currentFilters()
    const hosts = new Set(filters.hosts ?? [])
    if (hosts.has(data.host)) hosts.delete(data.host)
    else hosts.add(data.host)
    void setFilters({ ...filters, hosts: [...hosts] })
  } else if (data.facet && data.value !== undefined) {
    const filters = currentFilters()
    const key = data.facet === 'workspace' ? 'workspaceIds' : data.facet === 'provider' ? 'providers' : 'hosts'
    const set = new Set((filters[key] as string[] | undefined) ?? [])
    if (set.has(data.value)) set.delete(data.value)
    else set.add(data.value)
    void setFilters({ ...filters, [key]: [...set] })
  } else if (data.go) {
    go(data.go as Screen)
  } else if (data.copy && data.id) {
    const card = findCard(data.id)
    if (card) void copy(data.copy === 'id' ? card.sessionId : card.title, card.id)
  } else if (data.copyText !== undefined) {
    void copy(data.copyText, model.detailId ?? undefined)
  } else if (data.rename) {
    if (model.screen !== 'details' || model.detailId !== data.rename) go('details', data.rename)
    model.renaming = true
    render()
    const input = document.getElementById('rename-input') as HTMLInputElement | null
    input?.focus()
    input?.select()
  } else if (data.fold) {
    const next = new Set(model.unfolded)
    if (next.has(data.fold)) next.delete(data.fold)
    else next.add(data.fold)
    model.unfolded = next
    render()
  } else if (data.action === 'back') {
    go('board')
  } else if (data.action === 'search') {
    if (model.search && query) {
      document.getElementById('q')?.focus()
      return
    }
    openSearch(!model.search)
  } else if (data.action === 'refresh') {
    model.loading = true
    render()
    void orca.plugin
      .request('tasks.refresh', undefined, { timeoutMs: 60_000 })
      .catch(() => undefined)
      .then(() => loadBoard())
  } else if (data.action === 'reset-filters') {
    query = ''
    const input = document.getElementById('q') as HTMLInputElement | null
    if (input) input.value = ''
    void setFilters({ ...EMPTY_FILTERS })
  } else if (data.action === 'more-archive') {
    model.archiveLimit += ARCHIVE_PAGE
    void loadBoard()
  } else if (data.action === 'toggle-errors') {
    model.showErrors = !model.showErrors
    render()
  } else if (data.action === 'rename-cancel') {
    model.renaming = false
    render()
  }
})

document.addEventListener('submit', (event) => {
  const form = event.target as HTMLFormElement
  if (form.dataset.form !== 'rename') return
  event.preventDefault()
  const input = form.querySelector('input') as HTMLInputElement | null
  if (model.detailId && input) void act(model.detailId, 'rename', { title: input.value })
})

let searchTimer: ReturnType<typeof setTimeout> | null = null
document.addEventListener('input', (event) => {
  const input = event.target as HTMLInputElement
  if (input.id !== 'q') return
  query = input.value
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    void setFilters({ ...currentFilters(), query })
  }, 200)
})

document.addEventListener('keydown', (event) => {
  // Строка задачи с кнопками внутри — div с role=button: Enter и пробел открывают её как кнопку.
  const focused = event.target as HTMLElement | null
  if ((event.key === 'Enter' || event.key === ' ') && focused?.getAttribute('role') === 'button' && !(focused instanceof HTMLButtonElement)) {
    event.preventDefault()
    focused.click()
    return
  }
  if (event.key !== 'Escape' || event.defaultPrevented) return
  if (focused?.id === 'q') {
    event.preventDefault()
    if (query) {
      query = ''
      ;(focused as HTMLInputElement).value = ''
      void setFilters({ ...currentFilters(), query: '' })
    } else openSearch(false)
    return
  }
  if (model.menu) {
    const was = model.menu
    model.menu = null
    render()
    if (was === 'view') appEl.querySelector<HTMLElement>('[data-menu="view"]')?.focus({ preventScroll: true })
    event.preventDefault()
    return
  }
  if (model.renaming) {
    model.renaming = false
    render()
    event.preventDefault()
    return
  }
  if (model.screen !== 'board') {
    event.preventDefault()
    go('board')
  }
})

document.addEventListener('visibilitychange', () => {
  syncLoops()
  if (document.hidden) return
  void orca.plugin.request('tasks.ping').catch(() => undefined)
  void loadBoard()
})

// ── запуск ──────────────────────────────────────────────────────────────────────────────────

orca.plugin.on('tasks.changed', () => {
  void loadBoard()
  if (model.screen === 'details' && model.detailId) void loadDetails(model.detailId, Date.now() - detailTextsAt > DETAIL_TEXTS_MS)
})

orca.plugin.on('tasks.navigate', (raw) => {
  const nav = (raw ?? {}) as { lane?: LaneId; details?: string; screen?: Screen; expand?: string[] }
  if (nav.expand) model.expanded = new Set([...model.expanded, ...nav.expand])
  if (nav.details) go('details', nav.details)
  else if (nav.screen) go(nav.screen)
  if (nav.lane && !nav.details && nav.screen !== 'filters') showLane(nav.lane)
  else if (!nav.details && !nav.screen) render()
})

// Ширина панели решает, колонки это или вкладки; ширину колонок пересчитываем на каждом шаге.
const layoutKey = (): string => `${viewMode(model)}:${model.board ? shownCollapsed(model.board, model).join() : ''}`
window.addEventListener('resize', () => {
  const width = document.documentElement.clientWidth || window.innerWidth
  const was = layoutKey()
  model.width = width
  const changed = layoutKey() !== was
  if (changed) {
    model.menu = null
    render()
  } else {
    layoutBoard()
    placeMenu()
  }
})

// Меню у кнопки не едет вместе с колонкой: прокрутка закрывает его.
document.addEventListener(
  'scroll',
  (event) => {
    if (!model.menu || model.screen !== 'board' || (event.target instanceof Element && event.target.closest('.menu'))) return
    model.menu = null
    render()
  },
  true
)

connectPanelLanguage(render, { ru: 'Задачи', en: 'Tasks' })
render()
void loadLanes().then(() => {
  render()
  void loadBoard()
})
void loadView().then(() => render())
orca.settings.onDidChange(() => {
  // Свои записи меню уже учтены; со стороны (экран Настроек Orca) — перечитать.
  if (viewWrites > 0) return
  void loadView().then(() => render())
})
setInterval(tickTimers, 1000)
setInterval(() => {
  if (!document.hidden) void orca.plugin.request('tasks.ping').catch(() => undefined)
}, PING_MS)
