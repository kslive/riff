import { tr } from './i18n.ts'
// Времена карточки от часов — перенос client/tasks/cards/card-time.ts из Better Paseo
// (MIT, © 2026 ABorakati): таймер внизу карточки, начало хода, «сколько назад закончилось».
// Чистые функции: карточка, её строки подзадач и подзадачи в подробностях считают одинаково.
import { settledAt, turnRunning, type TaskCard, type TaskChild } from './model.ts'
import {
  formatApprox,
  formatClockTime,
  formatDuration,
  formatFooterStamp,
  formatFullStamp,
  formatRelative,
  formatWait,
  formatWaited,
  formatWaitLength,
  since
} from './format.ts'

export interface TimerView {
  text: string
  /** "warning" красит часы в цвет предупреждения. */
  tone: 'muted' | 'warning' | 'running'
}

export type Timed = Pick<TaskCard, 'lane' | 'timing' | 'waitingOnSubtasks'> & {
  children?: ReadonlyArray<Pick<TaskChild, 'status' | 'timing'>>
}

/** Когда карточка, ждущая подзадачи, увидела их за работой: самое раннее начало идущей подзадачи. */
function subtasksStartedAt(card: Timed): string | null {
  if (card.lane !== 'running' || card.waitingOnSubtasks !== true) return null
  let first: string | null = null
  for (const child of card.children ?? []) {
    if (child.status !== 'running' && child.status !== 'needs_input') continue
    const at = child.timing?.turnStartedAt ?? null
    if (at === null || Number.isNaN(Date.parse(at))) continue
    if (first === null || Date.parse(at) < Date.parse(first)) first = at
  }
  return first
}

/** «12 мин назад» в тот же день, полная отметка раньше; `short` без секунд и года. */
export function formatEnded(iso: string | null, now: number, short = false): string | null {
  const ago = since(iso, now)
  if (ago === null) return null
  const at = new Date(iso!)
  const sameDay = at.toDateString() === new Date(now).toDateString()
  if (sameDay && ago < 86_400_000) return formatRelative(ago)
  return short ? formatFooterStamp(at, new Date(now)) : formatFullStamp(at, new Date(now))
}

function waitStart(card: Timed, now: number): string | null {
  if (card.lane !== 'needs_input') return null
  const { attentionAt, turnStartedAt } = card.timing
  return since(attentionAt, now) !== null ? attentionAt : since(turnStartedAt, now) !== null ? turnStartedAt : null
}

function waitedFor(card: Timed, now: number): number | null {
  return since(waitStart(card, now), now)
}

/** Ожидание рядом со значком часов: «4 мин»; пусто, когда карточка не ждёт. */
export function cardWaitLength(card: Timed, now: number): string {
  const waited = waitedFor(card, now)
  return waited === null ? '' : formatWaitLength(waited)
}

export function waitedLabel(card: Timed, now: number): string | null {
  const waited = waitedFor(card, now)
  return waited === null ? null : formatWaited(waited)
}

/**
 * Таймер внизу карточки: «Ждёт 4 мин» у ждущей, «12 мин 30 с» у идущей (от начала хода),
 * иначе «~8 мин · 5 мин назад»; null, когда считать нечего.
 */
export function cardTimer(card: Timed, now: number, short = false): TimerView | null {
  const timing = card.timing
  if (card.lane === 'needs_input') {
    const waited = waitedFor(card, now)
    return waited === null ? null : { text: formatWait(waited), tone: 'warning' }
  }
  if (turnRunning(card)) {
    const ran = since(timing.turnStartedAt, now)
    return ran === null ? { text: tr('Запускается'), tone: 'running' } : { text: formatDuration(ran), tone: 'muted' }
  }
  // Ждущая подзадачи карточка считает их работу как свой ход.
  const working = since(subtasksStartedAt(card), now)
  if (working !== null) return { text: formatDuration(working), tone: 'muted' }
  const parts: string[] = []
  if (timing.lastTurnMs !== null) parts.push(formatApprox(timing.lastTurnMs))
  const ended = formatEnded(settledAt(timing), now, short)
  if (ended !== null) parts.push(ended)
  return parts.length ? { text: parts.join(' · '), tone: 'muted' } : null
}

/** Начало идущего хода (или подзадач) по местному времени; null иначе. */
export function cardStart(card: Timed, now: number): string | null {
  const iso = turnRunning(card) ? card.timing.turnStartedAt : subtasksStartedAt(card)
  if (!iso) return null
  const at = Date.parse(iso)
  return Number.isNaN(at) ? null : formatClockTime(at, now)
}

/** Подсказка к таймеру: что значат его времена, с полными отметками. */
export function timerHint(card: Timed, now: number): string | null {
  const timing = card.timing
  const stamp = (iso: string | null) => (since(iso, now) === null ? null : formatFullStamp(new Date(iso!), new Date(now)))
  if (card.lane === 'needs_input') {
    const at = stamp(timing.attentionAt) ?? stamp(timing.turnStartedAt)
    return at === null ? null : tr('Ждёт ответа с {0}', at)
  }
  if (turnRunning(card)) {
    const ran = since(timing.turnStartedAt, now)
    return ran === null ? tr('Запускается') : tr('Ход идёт {0}', formatDuration(ran))
  }
  const working = since(subtasksStartedAt(card), now)
  if (working !== null) return tr('Подзадачи идут {0}', formatDuration(working))
  const lines: string[] = []
  if (timing.lastTurnMs !== null) lines.push(tr('Последний ход: {0}', formatApprox(timing.lastTurnMs)))
  const updated = stamp(timing.updatedAt)
  if (updated !== null) lines.push(tr('Обновлено: {0}', updated))
  return lines.length ? lines.join('\n') : null
}
