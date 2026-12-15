// Геометрия доски: ширина колонок и место меню. Чистые функции без зависимостей — их зовут
// main.ts (после каждой отрисовки) и тесты; доска Better Paseo (MIT, © 2026 ABorakati) считает так же
// (board/navigation.ts laneLayout), но в боковой панели колонкам разрешено быть уже.

/**
 * Отступы ряда колонок. У Paseo края 12, между колонками 8, полоса 40; боковая панель Orca уже
 * (например, 420 px), поэтому края 8, между колонками 6, полоса 32: тогда одна колонка
 * с полосами остальных получает около 250 px.
 */
export const LANE = {
  edge: 8,
  gap: 6,
  strip: 32,
  /** Уже не бывает: у Paseo 220, в боковой панели 200. */
  min: 200,
  /** Шире не бывает: карточка Linear 322 + отступы, как у Paseo. */
  max: 340,
  /** Когда колонки не влезают: ширина пары, следующая колонка выглядывает на столько. */
  peek: 32,
  /** Ширина колонки, пока ряд листается вбок. */
  scrollMax: 300
} as const

/** Самая узкая доска: одна развёрнутая колонка и полосы остальных. */
export function boardMinWidth(lanes: number): number {
  return 2 * LANE.edge + Math.max(0, lanes - 1) * (LANE.gap + LANE.strip) + LANE.min
}

export type BoardMode = 'lanes' | 'tabs'

/**
 * Колонки рядом или вкладки (телефон Paseo). Колонки, пока входит хотя бы одна развёрнутая колонка
 * с полосами остальных; уже — вкладки и одна колонка под ними. lanes — сколько колонок на доске.
 */
export function boardMode(width: number, lanes: number): BoardMode {
  if (width <= 0 || lanes <= 0) return 'lanes'
  return width >= boardMinWidth(lanes) ? 'lanes' : 'tabs'
}

export interface LaneLayout {
  /** Ширина каждой развёрнутой колонки, px. */
  laneWidth: number
  /** Ряд не влезает и листается вбок. */
  scroll: boolean
}

/**
 * Развёрнутые колонки делят ширину поровну, до 340 px. Если по 200 px они не влезают, ширину делят
 * первые две развёрнутые (с полосами перед ними), а следующая выглядывает на 32 px: видно, что ряд
 * листается вбок. collapsed — по колонке в порядке доски: true у свёрнутой в полосу.
 */
export function laneLayout(width: number, collapsed: readonly boolean[]): LaneLayout {
  const expanded = collapsed.filter((flag) => !flag).length
  const strips = collapsed.length - expanded
  if (expanded === 0 || width <= 0) return { laneWidth: 0, scroll: false }
  const fixed = 2 * LANE.edge + (collapsed.length - 1) * LANE.gap + strips * LANE.strip
  const share = (width - fixed) / expanded
  if (share >= LANE.min) return { laneWidth: Math.floor(Math.min(share, LANE.max)), scroll: false }
  if (expanded === 1) return { laneWidth: LANE.min, scroll: true }
  let seen = 0
  let lead = 0
  for (const flag of collapsed) {
    if (flag) lead += 1
    else if (++seen === 2) break
  }
  const room = width - LANE.edge - lead * (LANE.strip + LANE.gap) - 2 * LANE.gap - LANE.peek
  return { laneWidth: Math.floor(Math.max(LANE.min, Math.min(LANE.scrollMax, room / 2))), scroll: true }
}

/**
 * Колонки, которые не влезают рядом, сворачиваются в полосы, чтобы ряд не листался вбок и ничего не
 * обрезалось. Первой сворачивается последняя в order (order — номера колонок, от самой нужной к
 * наименее нужной); одна развёрнутая колонка остаётся всегда.
 */
export function fitLanes(width: number, collapsed: readonly boolean[], order: readonly number[]): boolean[] {
  const shown = [...collapsed]
  if (width <= 0) return shown
  const open = order.filter((index, at) => index >= 0 && index < shown.length && !shown[index] && order.indexOf(index) === at)
  for (let i = open.length - 1; i > 0 && laneLayout(width, shown).scroll; i--) shown[open[i]] = true
  return shown
}

export interface Box {
  top: number
  left: number
  right: number
  bottom: number
}

/**
 * Место всплывающего меню у кнопки: под ней, по её правому краю (align 'end') или левому ('start');
 * если снизу не хватает места — над кнопкой. Не выходит за окно (отступ 8).
 */
export function menuPlace(anchor: Box, size: { width: number; height: number }, view: { width: number; height: number }, align: 'start' | 'end'): { top: number; left: number } {
  const pad = 8
  let left = align === 'end' ? anchor.right - size.width : anchor.left
  left = Math.max(pad, Math.min(left, view.width - size.width - pad))
  let top = anchor.bottom + 4
  if (top + size.height > view.height - pad && anchor.top - 4 - size.height >= pad) top = anchor.top - 4 - size.height
  top = Math.max(pad, Math.min(top, view.height - size.height - pad))
  return { top: Math.round(top), left: Math.round(left) }
}
