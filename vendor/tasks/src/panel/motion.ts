// Движение доски «Задачи»: только то, что на самом деле изменилось между двумя отрисовками.
// main.ts снимает кадр до patch() (frame) и после него зовёт play(): карточка, сменившая колонку,
// перелетает (FLIP с «призраком» поверх колонок), новая — поднимается, ушедшая в свёрнутую колонку —
// улетает в её полосу, числа колонок досчитывают, новый статус отмечается один раз. Бесконечные
// анимации (спиннер, пульс) не перезапускаются при пересборке разметки: их фаза привязана к часам
// документа (startTime = 0), а в скрытой панели они на паузе. Только transform и opacity; при
// «уменьшить движение» ничего не двигается.
import type { LaneId } from '../shared/model.ts'

const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)'
const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)'
/** Больше перелётов за раз — это фильтр или поиск, а не жизнь доски: тогда без призраков. */
const MAX_FLIGHTS = 8
/** Бесконечные анимации из panel.css и ui/orca-ui.css: их фазу держат часы документа. */
const LOOPS: Record<string, true> = { spin: true, 'st-pulse': true, 'st-ping': true, 'st-breathe': true, hourglass: true, 'sk-sweep': true }
/** Сколько живёт отметка нового статуса (галочка рисуется, звонок вздрагивает). */
const FRESH_MS = 900

const reduced = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null

export function motionOff(): boolean {
  return reduced?.matches === true || document.hidden
}

interface Box {
  x: number
  y: number
  w: number
  h: number
}

interface Cell {
  box: Box
  /** Ключ контейнера: «lane:running» на доске, «solo:running» на вкладках. */
  lane: string
  node: HTMLElement
  subs: Set<string>
}

export interface Frame {
  board: boolean
  skeleton: boolean
  layout: string
  solo: string | null
  cells: Map<string, Cell>
  /** Не-карточки списка колонки (пусто, «скрыто фильтрами»): только появление. */
  extras: Set<string>
  /** Полоса свёрнутой колонки или вкладка — куда улетает карточка, ушедшая в невидимую колонку. */
  docks: Map<string, Box>
  lanes: Map<string, { box: Box; collapsed: boolean }>
  counts: Map<string, number>
  status: Map<string, string>
  expanded: Map<string, string>
  slides: Map<string, Box>
  menu: string | null
}

const boxOf = (node: Element): Box => {
  const r = node.getBoundingClientRect()
  return { x: r.left, y: r.top, w: r.width, h: r.height }
}

const laneOfKey = (key: string): string => key.slice(key.indexOf(':') + 1)

function statusOf(node: Element | null): string | null {
  const match = node?.className.toString().match(/\bst-([a-z_]+)/)
  return match ? match[1]! : null
}

/** Кадр до отрисовки: где что стоит и что показано. */
export function frame(root: HTMLElement): Frame {
  const screen = root.querySelector<HTMLElement>(':scope > .screen')
  const board = !!screen?.classList.contains('board-screen')
  const out: Frame = {
    board,
    skeleton: !!root.querySelector('.skel'),
    layout: '',
    solo: null,
    cells: new Map(),
    extras: new Set(),
    docks: new Map(),
    lanes: new Map(),
    counts: new Map(),
    status: new Map(),
    expanded: new Map(),
    slides: new Map(),
    menu: root.querySelector<HTMLElement>(':scope > .overlay .menu')?.dataset.anchor ?? null
  }
  for (const node of Array.from(root.querySelectorAll<HTMLElement>('[data-slide]'))) out.slides.set(node.dataset.slide!, boxOf(node))
  if (!board || !screen) return out
  const layout: string[] = [screen.className.match(/mode-\w+/)?.[0] ?? '', String(window.innerWidth)]
  for (const lane of Array.from(screen.querySelectorAll<HTMLElement>(':scope > .board > .lane, :scope > .lane.solo'))) {
    const key = lane.dataset.key ?? ''
    const collapsed = lane.classList.contains('collapsed')
    layout.push(`${key}${collapsed ? '-' : '+'}`)
    out.lanes.set(key, { box: boxOf(lane), collapsed })
    if (key.startsWith('solo:')) out.solo = key
  }
  out.layout = layout.join('|')
  for (const cell of Array.from(screen.querySelectorAll<HTMLElement>('.lane-list > .cell'))) {
    const key = cell.dataset.key ?? ''
    const lane = cell.closest<HTMLElement>('.lane')?.dataset.key ?? ''
    if (!key.startsWith('card:')) {
      out.extras.add(`${lane}/${key}`)
      continue
    }
    const subs = new Set<string>()
    for (const row of Array.from(cell.querySelectorAll<HTMLElement>('.sub-row[data-details]'))) subs.add(row.dataset.details!)
    out.cells.set(key.slice(5), { box: boxOf(cell), lane, node: cell, subs })
  }
  for (const dock of Array.from(screen.querySelectorAll<HTMLElement>('.strip[data-lane-toggle], .tab[data-lane]'))) {
    out.docks.set(dock.dataset.laneToggle ?? dock.dataset.lane ?? '', boxOf(dock))
  }
  for (const node of Array.from(screen.querySelectorAll<HTMLElement>('[data-count]'))) out.counts.set(node.dataset.count!, Number(node.dataset.value ?? node.textContent))
  for (const node of Array.from(screen.querySelectorAll<HTMLElement>('.tcard[data-details], .sub-row[data-details]'))) {
    const kind = statusOf(node.querySelector(node.classList.contains('tcard') ? ':scope > .c-title > .st' : '.st'))
    if (kind) out.status.set(node.dataset.details!, kind)
  }
  for (const node of Array.from(screen.querySelectorAll<HTMLElement>('.sub-more[data-expand]'))) out.expanded.set(node.dataset.expand!, node.getAttribute('aria-expanded') ?? '')
  return out
}

// ── слой призраков ─────────────────────────────────────────────────────────────────────────

let layer: HTMLElement | null = null

function fxLayer(): HTMLElement {
  if (layer?.isConnected) return layer
  layer = document.createElement('div')
  layer.className = 'fx-layer'
  layer.setAttribute('aria-hidden', 'true')
  document.body.appendChild(layer)
  return layer
}

/** Копия карточки поверх колонок, в точке box; снимается сама по окончании полёта. */
function ghost(source: HTMLElement, box: Box): HTMLElement {
  const copy = source.cloneNode(true) as HTMLElement
  copy.removeAttribute('data-key')
  copy.classList.add('fx-ghost')
  for (const node of Array.from(copy.querySelectorAll('[id]'))) node.removeAttribute('id')
  copy.style.left = `${box.x}px`
  copy.style.top = `${box.y}px`
  copy.style.width = `${box.w}px`
  copy.style.height = `${box.h}px`
  fxLayer().appendChild(copy)
  return copy
}

const center = (box: Box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 })

/** Видна ли карточка в своём списке (не уехала за край прокрутки). */
function inView(node: HTMLElement, box: Box): boolean {
  const list = node.closest('.lane-list')
  if (!list) return true
  const area = list.getBoundingClientRect()
  return box.y + box.h > area.top + 4 && box.y < area.bottom - 4
}

/** Перелёт из from в to: летит копия новой карточки, настоящая проявляется в конце. */
function fly(node: HTMLElement, from: Box, to: Box, fromDock = false): void {
  const copy = ghost(node, to)
  const dx = from.x - to.x
  const dy = from.y - to.y
  const start = fromDock
    ? { transform: `translate(${center(from).x - center(to).x}px, ${center(from).y - center(to).y}px) scale(0.2)`, opacity: 0 }
    : { transform: `translate(${dx}px, ${dy}px)`, opacity: 1 }
  const duration = fromDock ? 420 : 460
  const run = copy.animate([start, { opacity: 1, offset: 0.35 }, { transform: 'none', opacity: 1 }], { duration, easing: EASE })
  node.animate([{ opacity: 0 }, { opacity: 0, offset: 0.9 }, { opacity: 1 }], { duration: duration + 40 })
  void run.finished.then(() => copy.remove(), () => copy.remove())
}

/** Карточка ушла в свёрнутую колонку или на другую вкладку: копия улетает в полосу и тает. */
function flyToDock(old: HTMLElement, from: Box, dock: Box): void {
  const copy = ghost(old, from)
  const to = center(dock)
  const at = center(from)
  const run = copy.animate(
    [{ transform: 'none', opacity: 1 }, { transform: `translate(${to.x - at.x}px, ${to.y - at.y}px) scale(0.12)`, opacity: 0 }],
    { duration: 440, easing: EASE_IN }
  )
  void run.finished.then(() => copy.remove(), () => copy.remove())
}

/** Карточки больше нет на доске (или её спрятал фильтр): копия тает на месте. */
function fadeOut(old: HTMLElement, from: Box): void {
  const copy = ghost(old, from)
  const run = copy.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateY(-4px) scale(0.97)', opacity: 0 }], { duration: 220, easing: EASE_IN })
  void run.finished.then(() => copy.remove(), () => copy.remove())
}

function enter(node: HTMLElement, index: number, dx = 0): void {
  node.animate(
    [{ opacity: 0, transform: `translate(${dx}px, ${dx ? 0 : 8}px) scale(0.985)` }, { opacity: 1, transform: 'none' }],
    { duration: 280, delay: Math.min(index, 8) * 35, easing: EASE, fill: 'backwards' }
  )
}

// ── числа, статусы, фаза петель ───────────────────────────────────────────────────────────

const tweens = new Map<string, number>()

/** Число колонки досчитывает от старого к новому и коротко подпрыгивает. */
function countUp(root: HTMLElement, lane: string, from: number, to: number): void {
  const started = performance.now()
  const span = Math.abs(to - from)
  const duration = Math.min(700, 260 + span * 40)
  const token = (tweens.get(lane) ?? 0) + 1
  tweens.set(lane, token)
  const node = root.querySelector<HTMLElement>(`[data-count="${lane}"]`)
  node?.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.28)', offset: 0.35 }, { transform: 'scale(1)' }], { duration: 420, easing: EASE })
  const step = (now: number): void => {
    if (tweens.get(lane) !== token) return
    const target = root.querySelector<HTMLElement>(`[data-count="${lane}"]`)
    // Узел уже показывает другое число (пока панель была скрыта, счёт сменился ещё раз): не затирать его.
    if (!target || target.dataset.value !== String(to)) return
    const t = Math.min(1, (now - started) / duration)
    const eased = 1 - (1 - t) ** 3
    const value = String(Math.round(from + (to - from) * eased))
    if (target.textContent !== value) target.textContent = value
    if (t < 1) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

/** Новый статус: id → когда сменился. Отметка переживает пересборку разметки в своём окне. */
const fresh = new Map<string, { kind: string; at: number }>()

function markFresh(root: HTMLElement): void {
  const now = performance.now()
  for (const [id, item] of fresh) {
    const elapsed = now - item.at
    if (elapsed > FRESH_MS) {
      fresh.delete(id)
      continue
    }
    const sel = CSS.escape(id)
    for (const st of Array.from(root.querySelectorAll<HTMLElement>(`.tcard[data-details="${sel}"] > .c-title > .st, .sub-row[data-details="${sel}"] .st`))) {
      if (statusOf(st) !== item.kind) continue
      st.style.setProperty('--fx-delay', `${-Math.round(elapsed)}ms`)
      st.classList.add('fx', `fx-${item.kind}`)
    }
  }
}

/**
 * Бесконечные анимации на общих часах документа: спиннер, собранный заново той же отрисовкой,
 * продолжает с той же фазы, а не прыгает в начало. В скрытой панели они стоят.
 */
export function syncLoops(): void {
  if (typeof document.getAnimations !== 'function') return
  const hidden = document.hidden
  for (const animation of document.getAnimations()) {
    const name = (animation as Animation & { animationName?: string }).animationName
    if (!name || !LOOPS[name]) continue
    if (hidden) {
      if (animation.playState === 'running') animation.pause()
    } else if (animation.startTime !== 0) animation.startTime = 0
  }
}

/** Время карточки сменило текст: короткий подъём цифр. */
export function tick(node: HTMLElement): void {
  if (motionOff()) return
  node.animate([{ opacity: 0.25, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: EASE })
}

// ── кадр после отрисовки ──────────────────────────────────────────────────────────────────

/** Где карточка была в прошлой доске: для тех, что появились из свёрнутой колонки. */
let lastLane = new Map<string, LaneId>()

/**
 * Сравнить кадр до отрисовки с тем, что на экране теперь, и сыграть разницу. lanes — колонка каждой
 * карточки текущей доски; calm — смена экрана или первая доска: ничего не двигать.
 */
export function play(root: HTMLElement, before: Frame, lanes: Map<string, LaneId>, calm: boolean): void {
  const prevLane = lastLane
  lastLane = lanes
  const after = frame(root)
  const off = motionOff()
  if (!off) slide(root, before, after)
  if (!off && after.menu && after.menu !== before.menu) {
    root.querySelector<HTMLElement>(':scope > .overlay .menu')?.animate(
      [{ opacity: 0, transform: 'translateY(-4px) scale(0.98)' }, { opacity: 1, transform: 'none' }],
      { duration: 160, easing: EASE }
    )
  }
  if (!after.board || !before.board) return
  const fromSkeleton = before.skeleton && !after.skeleton
  if (calm && !fromSkeleton) return

  // Статусы: новый один раз отмечается (галочка рисуется, ждущая вздрагивает).
  const now = performance.now()
  for (const [id, kind] of after.status) {
    const was = before.status.get(id)
    if (!off && was && was !== kind) fresh.set(id, { kind, at: now })
  }
  if (!off) markFresh(root)
  if (off) return

  // Числа колонок.
  for (const [lane, value] of after.counts) {
    const was = before.counts.get(lane)
    if (was !== undefined && was !== value) countUp(root, lane, was, value)
  }

  const screen = root.querySelector<HTMLElement>(':scope > .screen')!
  // Свёрнутая полоса стала колонкой и наоборот.
  for (const lane of Array.from(screen.querySelectorAll<HTMLElement>(':scope > .board > .lane'))) {
    const was = before.lanes.get(lane.dataset.key ?? '')
    const collapsed = lane.classList.contains('collapsed')
    if (!was || was.collapsed === collapsed) {
      const box = was ? boxOf(lane) : null
      if (was && box && Math.abs(was.box.x - box.x) > 1) lane.animate([{ transform: `translateX(${was.box.x - box.x}px)` }, { transform: 'none' }], { duration: 300, easing: EASE })
      continue
    }
    lane.animate(
      collapsed ? [{ opacity: 0, transform: 'scaleY(0.96)' }, { opacity: 1, transform: 'none' }] : [{ opacity: 0, transform: 'translateX(-10px)' }, { opacity: 1, transform: 'none' }],
      { duration: collapsed ? 200 : 260, easing: EASE }
    )
  }

  // Вкладка сменилась: список въезжает с той стороны, где новая вкладка.
  const order = ['needs_input', 'running', 'review', 'done', 'archived']
  const tabSwitch = !!before.solo && !!after.solo && before.solo !== after.solo
  const tabDx = tabSwitch ? (order.indexOf(laneOfKey(after.solo!)) > order.indexOf(laneOfKey(before.solo!)) ? 14 : -14) : 0

  const cells = Array.from(screen.querySelectorAll<HTMLElement>('.lane-list > .cell'))
  const moves: { node: HTMLElement; from: Box; to: Box; dock: boolean }[] = []
  const leaves: { cell: Cell; dock: Box | null }[] = []
  const entering: HTMLElement[] = []
  const shifts: { node: HTMLElement; dx: number; dy: number }[] = []
  const grows: { node: HTMLElement; from: number; to: number }[] = []
  const rows: HTMLElement[] = []
  const shown = new Set<string>()
  for (const node of cells) {
    const key = node.dataset.key ?? ''
    const laneKey = node.closest<HTMLElement>('.lane')?.dataset.key ?? ''
    if (!key.startsWith('card:')) {
      if (!before.extras.has(`${laneKey}/${key}`)) entering.push(node)
      continue
    }
    const id = key.slice(5)
    shown.add(id)
    const box = boxOf(node)
    const prev = before.cells.get(id)
    if (prev && prev.lane === laneKey) {
      if (Math.abs(prev.box.w - box.w) < 1 && (Math.abs(prev.box.x - box.x) > 1 || Math.abs(prev.box.y - box.y) > 1)) shifts.push({ node, dx: prev.box.x - box.x, dy: prev.box.y - box.y })
      if (box.h - prev.box.h > 4 && Math.abs(prev.box.w - box.w) < 1) grows.push({ node, from: prev.box.h, to: box.h })
      for (const row of Array.from(node.querySelectorAll<HTMLElement>('.sub-row[data-details]'))) if (!prev.subs.has(row.dataset.details!)) rows.push(row)
      continue
    }
    if (prev && !tabSwitch) {
      if (inView(node, box)) moves.push({ node, from: prev.box, to: box, dock: false })
      else entering.push(node)
      continue
    }
    const came = prevLane.get(id)
    const dock = came && came !== laneOfKey(laneKey) ? before.docks.get(came) : undefined
    if (dock && !tabSwitch && inView(node, box)) moves.push({ node, from: dock, to: box, dock: true })
    else entering.push(node)
  }
  if (!tabSwitch) {
    for (const [id, cell] of before.cells) {
      if (shown.has(id)) continue
      const lane = lanes.get(id)
      if (lane && lane === laneOfKey(cell.lane)) continue // колонку свернули, карточка на месте
      leaves.push({ cell, dock: lane ? (after.docks.get(lane) ?? null) : null })
    }
  }
  const busy = moves.length + leaves.length > MAX_FLIGHTS
  for (const { node, dx, dy } of shifts) node.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 320, easing: EASE })
  for (const { node, from, to } of grows) node.animate([{ clipPath: `inset(0 0 ${to - from}px 0 round 8px)` }, { clipPath: 'inset(0 0 0 0 round 8px)' }], { duration: 300, easing: EASE })
  rows.forEach((row, index) => row.animate([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { duration: 240, delay: Math.min(index, 10) * 22, easing: EASE, fill: 'backwards' }))
  for (const move of moves) {
    if (busy) entering.push(move.node)
    else fly(move.node, move.from, move.to, move.dock)
  }
  if (!busy) {
    for (const { cell, dock } of leaves) {
      if (dock) flyToDock(cell.node, cell.box, dock)
      else fadeOut(cell.node, cell.box)
    }
  }
  entering.forEach((node, index) => enter(node, index, tabDx))

  // «ещё N» раскрыли или свернули: галочка поворачивается.
  for (const node of Array.from(screen.querySelectorAll<HTMLElement>('.sub-more[data-expand]'))) {
    const was = before.expanded.get(node.dataset.expand!)
    const now = node.getAttribute('aria-expanded') ?? ''
    if (was !== undefined && was !== now) node.querySelector('svg')?.animate([{ transform: `rotate(${now === 'true' ? -180 : 180}deg)` }, { transform: 'none' }], { duration: 260, easing: EASE })
  }
}

/** Бегунок переключателя и выделение сегмента: едут от старого места, а не появляются. */
function slide(root: HTMLElement, before: Frame, after: Frame): void {
  for (const [key, box] of after.slides) {
    const was = before.slides.get(key)
    if (!was || (Math.abs(was.x - box.x) < 0.5 && Math.abs(was.w - box.w) < 0.5)) continue
    const node = root.querySelector<HTMLElement>(`[data-slide="${CSS.escape(key)}"]`)
    node?.animate([{ transform: `translateX(${was.x - box.x}px) scaleX(${box.w ? was.w / box.w : 1})` }, { transform: 'none' }], { duration: 220, easing: EASE })
  }
}
