import { tr } from './i18n.ts'
// Чистая логика действий и навигации — перенос из Better Paseo (MIT, © 2026 ABorakati):
// actions/stop-targets.ts, actions/archive-scope.ts, actions/index.ts (кнопки разрешения,
// текст подтверждения Стопа), cards/detail-model.ts (порядок разделов подробностей),
// board/navigation.ts (колонка по умолчанию, счётчики боковой строки).
import { turnRunning, type LaneId, type TaskCard, type TaskPermission, type TaskPermissionAction } from './model.ts'
import { plural } from './format.ts'
import type { StatusCount } from './settings.ts'

// ── Стоп ───────────────────────────────────────────────────────────────────────────────────

/** Второе нажатие Стопа в течение этого времени останавливает. */
export const STOP_CONFIRM_MS = 3_000
/** Принятый Стоп должен проявиться в состоянии чата за это время, иначе он не сработал. */
export const STOP_VERIFY_MS = 10_000

/** Активные прямые дочерние чаты; субагенты внутри чата отдельно не останавливаются. */
export function activeStopChildren(card: TaskCard) {
  return card.children.filter((child) => child.kind !== 'provider' && (child.status === 'running' || child.status === 'needs_input'))
}

/** Кого останавливать: сам чат, если он работает, и (с подзадачами) их дерево. */
export function stopTargets(card: TaskCard, withChildren: boolean, cardById: (id: string) => TaskCard | undefined): string[] {
  if (card.subagent) return []
  const ids: string[] = card.stoppable ? [card.id] : []
  if (!withChildren) return ids
  const visited = new Set([card.id])
  const visit = (parent: TaskCard) => {
    for (const child of parent.children) {
      if (child.kind === 'provider' || visited.has(child.id)) continue
      visited.add(child.id)
      const current = cardById(child.id)
      if (!current || current.subagent) continue
      if (current.stoppable) ids.push(current.id)
      visit(current)
    }
  }
  visit(card)
  return ids
}

/** Подпись подтверждения: кого именно остановит второе нажатие. */
export function stopConfirmText(targets: { self: boolean; children: number }): { title: string; confirm: string } {
  const { self, children } = targets
  const sub = `${children} ${plural(children, tr('подзадачу'), tr('подзадачи'), tr('подзадач'))}`
  return {
    title: !self ? tr('Остановить {0}?', sub) : children > 0 ? tr('Остановить задачу и {0}?', sub) : tr('Остановить задачу?'),
    confirm: children > 0 ? tr('Точно остановить все?') : tr('Точно остановить?')
  }
}

export function stillRunningMessage(count: number): string {
  return count === 1 ? tr('Стоп отправлен, но задача ещё идёт') : tr('Стоп отправлен, но ещё идут задачи: {0}', count)
}

// ── Архив ──────────────────────────────────────────────────────────────────────────────────

export type ArchiveScope = 'self' | 'tree'

/**
 * Что архивировать: только эту задачу (её подзадачи остаются отдельными задачами) или всё
 * дерево, начиная с листьев, как archiveScope у Paseo.
 */
export function archiveTargets(rootId: string, scope: ArchiveScope, childrenOf: (id: string) => readonly string[]): string[] {
  if (scope === 'self') return [rootId]
  const targets: string[] = []
  const visited = new Set([rootId])
  const visit = (id: string) => {
    for (const child of childrenOf(id)) {
      if (visited.has(child)) continue
      visited.add(child)
      visit(child)
    }
    targets.push(id)
  }
  visit(rootId)
  return targets
}

// ── Разрешения ─────────────────────────────────────────────────────────────────────────────

/** Кнопка ответа на первый запрос. `open` открывает чат вместо ответа. */
export interface PermissionButton {
  key: string
  label: string
  variant: 'primary' | 'secondary' | 'danger'
  kind: 'respond' | 'open'
  action: TaskPermissionAction | { behavior: 'allow' | 'deny'; id: null }
}

const ACTION_RU: Record<string, string> = { get Allow() { return tr('Разрешить') }, get Deny() { return tr('Отклонить') }, get Reject() { return tr('Отклонить') }, get Dismiss() { return tr('Отклонить') }, get Implement() { return tr('Выполнить') }, get Approve() { return tr('Разрешить') } }

/** Кнопки первого запроса: вопрос и неизвестный запрос отвечаются в чате, остальные — Разрешить/Отклонить. */
export function permissionButtons(permission: TaskPermission): PermissionButton[] {
  if (permission.kind === 'question' || permission.kind === 'other') {
    return [{ key: 'open', label: tr('Ответить'), variant: 'primary', kind: 'open', action: { behavior: 'deny', id: null } }]
  }
  // Orca примет такой ответ только от человека в чате: не делаем вид, что можно отсюда.
  if (permission.personOnly) {
    return [{ key: 'open', label: tr('Открыть чат'), variant: 'primary', kind: 'open', action: { behavior: 'deny', id: null } }]
  }
  if (permission.actions.length > 0) {
    return permission.actions.map((action) => ({
      key: action.id,
      label: ACTION_RU[action.label] ?? action.label,
      variant: action.variant ?? (action.behavior === 'allow' ? 'primary' : 'secondary'),
      kind: 'respond',
      action
    }))
  }
  return [
    { key: 'allow', label: tr('Разрешить'), variant: 'primary', kind: 'respond', action: { behavior: 'allow', id: null } },
    { key: 'deny', label: tr('Отклонить'), variant: 'secondary', kind: 'respond', action: { behavior: 'deny', id: null } }
  ]
}

/** Ответ на запрос как у Paseo: отказ всегда с текстом «Denied by user». */
/**
 * Ответ мосту Orca: id выбранного варианта, иначе намерение 'allow' | 'deny'. Текст отказа
 * («Denied by user» у Paseo) Orca не принимает — отказ уходит выбранным вариантом.
 */
export function orcaApprovalResponse(action: PermissionButton['action']): string {
  return action.id ?? action.behavior
}

export function permissionResponse(action: PermissionButton['action']):
  | { behavior: 'allow'; selectedActionId?: string }
  | { behavior: 'deny'; message: string; selectedActionId?: string } {
  const selected = action.id === null ? undefined : action.id
  if (action.behavior === 'allow') return selected === undefined ? { behavior: 'allow' } : { behavior: 'allow', selectedActionId: selected }
  return selected === undefined
    ? { behavior: 'deny', message: 'Denied by user' }
    : { behavior: 'deny', message: 'Denied by user', selectedActionId: selected }
}

/** «+N ещё» за первым запросом. */
export function moreRequestsText(permission: TaskPermission): string | null {
  return permission.remaining > 0 ? tr('+{0} ещё', permission.remaining) : null
}

// ── Подробности ────────────────────────────────────────────────────────────────────────────

export type DetailHero = 'turn' | 'permission' | 'error' | 'summary'
export type DetailSection = 'prompt' | 'human' | 'message' | 'properties' | 'subtasks' | 'usage' | 'activity'

/** Блок под шапкой: что карточке нужно в первую очередь. */
export function detailHero(card: TaskCard): DetailHero {
  if (card.lane === 'needs_input' && card.permission) return 'permission'
  if (turnRunning(card)) return 'turn'
  if (card.error) return 'error'
  return 'summary'
}

/**
 * Разделы после ведущего блока: Свойства, Первый запрос, Последнее сообщение, Последний ответ,
 * затем Подзадачи, Использование, Активность (у карточки с ошибкой Активность первой).
 * У карточки субагента нет подзадач, использования и активности.
 */
export function detailSections(card: TaskCard, prompt = false, message = false, human = false): DetailSection[] {
  const hero = detailHero(card)
  let order: DetailSection[] = hero === 'error' ? ['activity', 'usage', 'subtasks'] : ['subtasks', 'usage', 'activity']
  if (card.children.length === 0) order = order.filter((section) => section !== 'subtasks')
  if (card.subagent) order = []
  if (message) order = ['message', ...order]
  if (human) order = ['human', ...order]
  if (prompt) order = ['prompt', ...order]
  return ['properties', ...order]
}

// ── Навигация и счётчики ───────────────────────────────────────────────────────────────────

/** Колонка при открытии: выбранная в этой сессии, иначе «ждут», если там есть карточки, иначе «идут». */
export function defaultLane(needsInput: number, remembered: LaneId | null): LaneId {
  if (remembered) return remembered
  return needsInput > 0 ? 'needs_input' : 'running'
}

export interface CountPart {
  lane: 'needs_input' | 'running' | 'review'
  count: number
}

/** Числа строки: ждут (в цвете предупреждения), и при «все» — идут и проверить; нули скрыты. */
export function countParts(counts: { needsInput: number; running: number; review: number }, mode: StatusCount): CountPart[] {
  if (mode === 'none') return []
  const all: CountPart[] = [
    { lane: 'needs_input', count: counts.needsInput },
    ...(mode === 'all'
      ? ([
          { lane: 'running', count: counts.running },
          { lane: 'review', count: counts.review }
        ] as const)
      : [])
  ]
  return all.filter((part) => part.count > 0)
}

const COUNT_TEXT: Record<CountPart['lane'], (n: number) => string> = {
  needs_input: (n) => `${n} ${plural(n, tr('ждёт'), tr('ждут'), tr('ждут'))}`,
  running: (n) => tr('{0} в работе', n),
  review: (n) => tr('{0} проверить', n)
}

export function countText(part: CountPart): string {
  return COUNT_TEXT[part.lane](part.count)
}

/** Пункты строки состояния: «ждут» отдельным пунктом в цвете предупреждения, остальное — вторым. */
export interface StatusItems {
  input: { visible: boolean; text: string; tooltip: string }
  main: { text: string; tooltip: string }
}

export function statusItems(
  counts: { needsInput: number; running: number; review: number },
  mode: StatusCount,
  hidden: number
): StatusItems {
  const parts = countParts(counts, mode)
  const input = parts.find((part) => part.lane === 'needs_input')
  const rest = parts.filter((part) => part.lane !== 'needs_input')
  const lines = [
    tr('Ждут ответа: {0}', counts.needsInput),
    tr('В работе: {0}', counts.running),
    tr('Проверить: {0}', counts.review),
    ...(hidden > 0 ? [tr('Скрыто фильтрами: {0}', hidden)] : []),
    tr('Нажмите, чтобы открыть задачи.')
  ]
  const tooltip = tr('Задачи\n{0}', lines.join('\n'))
  return {
    input: { visible: input !== undefined, text: input ? countText(input) : '', tooltip },
    main: { text: rest.length ? rest.map(countText).join(' · ') : tr('Задачи'), tooltip }
  }
}
