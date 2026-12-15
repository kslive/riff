import { tr, language } from './i18n.ts'
// Правила доски — перенос client/tasks/data/index.ts (модификаторы карточки, порядок колонок,
// карточки субагентов, окно «готово», фильтры и скрытие подзадач) и data/search.ts из Better
// Paseo (MIT, © 2026 ABorakati). Порядок модификаторов тот же, что в refreshFinalCard:
// withArchived(withActiveSubtasks(withUnreadMark(withReadMark(withSubagents(withTurnError(base)))))).
import { formatTokens } from './format.ts'
import {
  isHistoryLane,
  LANE_ORDER,
  settledAt,
  type BoardCounts,
  type BoardFilters,
  type LaneId,
  type LaneModel,
  type TaskCard,
  type TaskChild,
  type TaskTiming
} from './model.ts'
import { doneWindowMs, type DoneWindow } from './settings.ts'

function epoch(value: string | null | undefined): number {
  const parsed = value ? Date.parse(value) : Number.NaN
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY
}

// ── субагенты внутри чата ──────────────────────────────────────────────────────────────────

/** Субагент провайдера внутри сессии родителя (у Orca — блок «subagent» в журнале чата). */
export interface ProviderSubagent {
  id: string
  title: string | null
  description?: string | null
  /** Тип субагента: Explore, general-purpose, fork… */
  type: string | null
  model: string | null
  tokens: number | null
  status: 'running' | 'completed' | 'failed' | 'canceled'
  createdAt: string
  updatedAt: string
  lastMessage?: string | null
}

/** Субагенты родителя по времени создания. */
export function shownSubagents(subagents: readonly ProviderSubagent[] | undefined): ProviderSubagent[] {
  if (!subagents?.length) return []
  return [...subagents].sort((left, right) => epoch(left.createdAt) - epoch(right.createdAt))
}

function subagentError(count: number): string {
  return count === 1 ? tr('Субагент завершился с ошибкой') : tr('Субагентов с ошибкой: {0}', count)
}

/** Строка фактов субагента: «Explore · Opus 5.5 · 189k токенов». */
export function subagentSubtitle(subagent: Pick<ProviderSubagent, 'type' | 'model' | 'tokens'>): string | null {
  const parts = [subagent.type, subagent.model, subagent.tokens ? tr('{0} токенов', formatTokens(subagent.tokens)) : null].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}

/** Субагент как строка подзадачи: своей карточки-чата нет, строка открывает родителя. */
function subagentChild(subagent: ProviderSubagent, parent: TaskCard): TaskChild {
  const running = subagent.status === 'running'
  const startedAt = epoch(subagent.createdAt)
  const endedAt = epoch(subagent.updatedAt)
  return {
    id: subagent.id,
    title: subagent.description?.trim() || subagent.title?.trim() || tr('Субагент'),
    status: running ? 'running' : subagent.status === 'failed' ? 'failed' : 'done',
    kind: 'provider',
    subtitle: subagentSubtitle(subagent),
    subagentType: subagent.type,
    provider: parent.provider,
    modelLabel: subagent.model,
    lane: running ? 'running' : subagent.status === 'failed' ? 'review' : 'done',
    timing: {
      createdAt: subagent.createdAt,
      updatedAt: subagent.updatedAt,
      turnStartedAt: running ? subagent.createdAt : null,
      attentionAt: null,
      lastUserMessageAt: null,
      lastTurnMs:
        !running && Number.isFinite(startedAt) && Number.isFinite(endedAt) && endedAt >= startedAt ? endedAt - startedAt : null,
      lastTurnEndedAt: running ? null : subagent.updatedAt
    }
  }
}

/**
 * Карточка со своими субагентами: их строки после дочерних чатов; ошибка субагента после
 * последнего запроса переводит закончившего родителя в «проверить». Работающий родитель
 * остаётся в своей колонке, а строки говорят, что упало.
 */
export function withSubagents(card: TaskCard, subagents: readonly ProviderSubagent[] | undefined): TaskCard {
  const shown = shownSubagents(subagents)
  if (shown.length === 0) return card
  const failed = shown.filter(
    (subagent) => subagent.status === 'failed' && epoch(subagent.updatedAt) > epoch(card.timing.lastUserMessageAt)
  ).length
  const finished = card.lane === 'review' || card.lane === 'done'
  return {
    ...card,
    ...(failed > 0 && finished
      ? { lane: 'review' as const, status: 'failed' as const, error: card.error ?? subagentError(failed) }
      : null),
    children: [...card.children, ...shown.map((subagent) => subagentChild(subagent, card))]
  }
}

// ── ход, ошибка, отметки прочтения ─────────────────────────────────────────────────────────

export interface TurnSpan {
  startedAt: number | null
  endedAt: number
}

/** Последний ход в таймингах карточки; ход до последнего запроса — прошлый. */
export function withLastTurn(timing: TaskTiming, turn: TurnSpan | undefined, working: boolean): TaskTiming {
  if (!turn) return timing
  const prompted = timing.lastUserMessageAt ? Date.parse(timing.lastUserMessageAt) : Number.NaN
  if (!working && turn.endedAt < prompted) return timing
  const startedAt = turn.startedAt ?? (prompted <= turn.endedAt ? prompted : null)
  if (startedAt === null || startedAt > turn.endedAt) return timing
  return { ...timing, lastTurnMs: turn.endedAt - startedAt, lastTurnEndedAt: new Date(turn.endedAt).toISOString() }
}

export interface TurnError {
  endedAt: number
  message: string
}

/** Ход, закончившийся ошибкой, — «с ошибкой» в «проверить», пока не пришёл новый запрос. */
export function withTurnError(card: TaskCard, turnError: TurnError | undefined): TaskCard {
  if (!turnError || card.status === 'failed' || (card.lane !== 'done' && card.lane !== 'review')) return card
  const prompted = card.timing.lastUserMessageAt ? Date.parse(card.timing.lastUserMessageAt) : Number.NaN
  if (turnError.endedAt < prompted) return card
  return { ...card, lane: 'review', status: 'failed', error: turnError.message }
}

/**
 * Отметка «прочитано» после последнего запроса переводит карточку из «проверить» в «готово»,
 * если после отметки ничего не упало (`failedAt`). Прочитать можно любую карточку «проверить».
 */
export function withReadMark(card: TaskCard, readAt: number | undefined, failedAt: number): TaskCard {
  if (card.lane !== 'review') return card.readable ? { ...card, readable: false } : card
  if (readAt !== undefined && readAt >= epoch(card.timing.lastUserMessageAt) && failedAt <= readAt) {
    return { ...card, lane: 'done', status: 'done', readable: false }
  }
  return card.readable ? card : { ...card, readable: true }
}

/** «Оставить непрочитанным» после последнего запроса и после прочтения возвращает «готово» в «проверить». */
export function withUnreadMark(card: TaskCard, unreadAt: number | undefined, readAt: number | undefined): TaskCard {
  if (unreadAt === undefined || card.lane !== 'done' || card.archived) return card
  if (unreadAt < epoch(card.timing.lastUserMessageAt)) return card
  if (readAt !== undefined && readAt >= unreadAt) return card
  return { ...card, lane: 'review', status: 'unread', readable: true }
}

/**
 * Закончивший родитель, чьи подзадачи ещё идут или ждут ответа, не готов: он в «в работе»
 * с кольцом, его таймер считает работу подзадач. Родитель с ошибкой остаётся в «проверить».
 */
export function withActiveSubtasks(card: TaskCard): TaskCard {
  if ((card.lane !== 'review' && card.lane !== 'done') || card.status === 'failed') return card
  if (!card.children.some((child) => child.status === 'running' || child.status === 'needs_input')) return card
  return { ...card, lane: 'running', status: 'running', readable: false, waitingOnSubtasks: true }
}

/** Карточка в архиве: значок коробки, без «Прочитано»; Стоп остаётся, пока агент работает. */
export function withArchived(card: TaskCard, archived: 'agent' | 'workspace' | null): TaskCard {
  if (!archived) return card
  const { waitingOnSubtasks: _waiting, ...rest } = card
  return { ...rest, lane: 'archived', status: 'archived', readable: false, archived }
}

// ── порядок колонок и карточки субагентов ──────────────────────────────────────────────────

function timestamp(value: string | null, missing: number): number {
  if (!value) return missing
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : missing
}

function archivedOrderAt(card: TaskCard): string {
  return card.timing.archivedAt ?? card.timing.updatedAt
}

/** Окно архива: задача из удалённого рабочего пространства — по своему updatedAt. */
function archivedWindowAt(card: TaskCard): string {
  return card.archived === 'workspace' ? card.timing.updatedAt : archivedOrderAt(card)
}

/** Порядок колонки: ждущие и идущие — старые сверху, остальные — новые сверху; архив по времени архива. */
export function laneCompare(lane: LaneId): (left: TaskCard, right: TaskCard) => number {
  if (lane === 'needs_input')
    return (left, right) =>
      timestamp(left.timing.attentionAt, Number.POSITIVE_INFINITY) - timestamp(right.timing.attentionAt, Number.POSITIVE_INFINITY)
  if (lane === 'running')
    return (left, right) =>
      timestamp(left.timing.turnStartedAt, Number.POSITIVE_INFINITY) - timestamp(right.timing.turnStartedAt, Number.POSITIVE_INFINITY)
  if (lane === 'review')
    return (left, right) =>
      timestamp(right.timing.attentionAt ?? right.timing.updatedAt, Number.NEGATIVE_INFINITY) -
      timestamp(left.timing.attentionAt ?? left.timing.updatedAt, Number.NEGATIVE_INFINITY)
  if (lane === 'done')
    return (left, right) =>
      timestamp(settledAt(right.timing), Number.NEGATIVE_INFINITY) - timestamp(settledAt(left.timing), Number.NEGATIVE_INFINITY)
  return (left, right) => timestamp(archivedOrderAt(right), Number.NEGATIVE_INFINITY) - timestamp(archivedOrderAt(left), Number.NEGATIVE_INFINITY)
}

/** Субагенты родителя как карточки только для чтения: место, агент и хост родителя. */
export function subagentCardsOf(parent: TaskCard): TaskCard[] {
  return parent.children
    .filter((child) => child.kind === 'provider' && child.lane && child.timing)
    .map(
      (child): TaskCard => ({
        id: `${parent.id}~${child.id}`,
        sessionId: parent.sessionId,
        hostId: parent.hostId,
        hostLabel: parent.hostLabel,
        remote: parent.remote,
        kind: parent.kind,
        paneKey: parent.paneKey,
        title: child.title,
        lane: child.lane!,
        status: child.status,
        provider: parent.provider,
        providerLabel: parent.providerLabel,
        providerMark: parent.providerMark,
        model: null,
        modelLabel: child.modelLabel ?? null,
        thinkingLabel: null,
        modeLabel: null,
        location: parent.location,
        labels: parent.labels,
        timing: child.timing!,
        context: null,
        usage: null,
        error: null,
        permission: null,
        parent: { id: parent.id, title: parent.title, missing: false, archived: false },
        children: [],
        openTab: false,
        stoppable: false,
        subagent: { subtitle: child.subtitle ?? null, type: child.subagentType ?? null },
        caps: parent.caps ? { ...parent.caps, stop: false, approve: false, read: false, archive: false, unarchive: false, rename: false } : undefined
      })
    )
}

/** Колонки с карточкой на каждого субагента (кроме субагентов родителя в архиве), в порядке колонки. */
export function withSubagentCards(lanes: Record<LaneId, LaneModel>): Record<LaneId, LaneModel> {
  const added = new Map<LaneId, TaskCard[]>()
  for (const id of LANE_ORDER) {
    if (id === 'archived') continue
    for (const card of lanes[id].cards) {
      if (!card.children.some((child) => child.kind === 'provider')) continue
      for (const sub of subagentCardsOf(card)) {
        const list = added.get(sub.lane)
        if (list) list.push(sub)
        else added.set(sub.lane, [sub])
      }
    }
  }
  if (added.size === 0) return lanes
  const out = { ...lanes }
  for (const [id, cards] of added) out[id] = { ...lanes[id], cards: [...lanes[id].cards, ...cards].sort(laneCompare(id)) }
  return out
}

// ── окно «готово» и колонки ─────────────────────────────────────────────────────────────────

/**
 * Карточки по колонкам, как getSnapshot у Paseo: история (готово, архив) только в окне,
 * архив — только когда он включён, каждая колонка в своём порядке.
 */
export function buildLanes(
  cards: readonly TaskCard[],
  options: { doneWindow: DoneWindow; showArchived: boolean },
  now: number
): Record<LaneId, LaneModel> {
  const cutoff = doneWindowMs(options.doneWindow)
  const kept = cards.filter((card) => {
    if (!isHistoryLane(card.lane)) return true
    if (card.lane === 'archived' && !options.showArchived) return false
    if (cutoff === null) return true
    const at = Date.parse(card.lane === 'done' ? settledAt(card.timing) : archivedWindowAt(card))
    return Number.isFinite(at) && now - at <= cutoff
  })
  const lanes = {} as Record<LaneId, LaneModel>
  for (const lane of LANE_ORDER) {
    const laneCards = kept.filter((card) => card.lane === lane).sort(laneCompare(lane))
    lanes[lane] = { id: lane, cards: laneCards, hasMore: false, loading: false }
  }
  return lanes
}

export function laneCounts(lanes: Record<LaneId, LaneModel>): BoardCounts {
  return {
    needsInput: lanes.needs_input.cards.length,
    running: lanes.running.cards.length,
    review: lanes.review.cards.length,
    done: lanes.done.cards.length,
    archived: lanes.archived.cards.length
  }
}

// ── поиск и фильтры ─────────────────────────────────────────────────────────────────────────

/** Всё, по чему ищет строка поиска, в том числе скрытое настройками карточки. */
export function taskSearchText(card: TaskCard): string {
  const { location } = card
  const pr = location.pullRequest
  return [
    card.title, location.projectName, location.workspaceTitle, location.workspaceName, location.branch,
    location.folderName, location.folder, location.cwd,
    ...card.labels.map((label) => label.name),
    card.provider, card.providerLabel, card.model, card.modelLabel, card.sessionId, card.hostLabel,
    pr?.number == null ? null : `#${pr.number}`, pr?.title, pr?.url
  ].filter(Boolean).join(' ').toLowerCase()
}

/** `query` уже обрезан и в нижнем регистре; каждое слово — в метаданных или в первом запросе. */
export function matchesTaskSearch(card: TaskCard, query: string, firstMessage?: string | null): boolean {
  const text = taskSearchText(card)
  const message = (firstMessage ?? card.firstPrompt ?? '').toLowerCase()
  return query.split(/\s+/).filter(Boolean).every((word) => text.includes(word) || message.includes(word))
}

const compareText = (left: string, right: string) => left.localeCompare(right, language(), { numeric: true, sensitivity: 'base' })

/** Ключ фильтра «рабочее пространство»: id, а у карточек без id — название проекта. */
export function workspaceKey(card: TaskCard): string | null {
  return card.location.workspaceId
}

/**
 * Колонки после фильтров и поиска. Скрытые подзадачи остаются строками на карточке родителя;
 * своя карточка остаётся только у подзадачи с работой (идёт, ждёт ответа, с ошибкой), пока ни одна
 * карточка родителя на доске её не показывает, или — ждущей ответа — пока родитель в другой колонке.
 */
export function filterLanes(lanes: Record<LaneId, LaneModel>, filters: BoardFilters): Record<LaneId, LaneModel> {
  const query = filters.query.trim().toLowerCase()
  const hosts = filters.hosts ?? []
  const matches = (card: TaskCard) =>
    matchesTaskSearch(card, query) &&
    (filters.workspaceIds.length === 0 || (card.location.workspaceId !== null && filters.workspaceIds.includes(card.location.workspaceId))) &&
    (filters.providers.length === 0 || filters.providers.includes(card.provider)) &&
    (filters.labels.length === 0 || card.labels.some((label) => filters.labels.includes(label.name))) &&
    (hosts.length === 0 || hosts.includes(card.hostId ?? 'local'))
  const byId = new Map<string, TaskCard>()
  if (filters.hideSubtasks) for (const id of LANE_ORDER) for (const card of lanes[id].cards) byId.set(card.id, card)
  const hasChild = (parent: TaskCard, id: string) => parent.children.some((child) => child.id === id || `${parent.id}~${child.id}` === id)
  const shown = (card: TaskCard) => {
    if (!matches(card)) return false
    if (!filters.hideSubtasks || card.parent === null || card.parent.detached) return true
    if (card.status !== 'running' && card.status !== 'needs_input' && card.status !== 'failed') return false
    const parent = byId.get(card.parent.id)
    if (!parent || !matches(parent) || !hasChild(parent, card.id)) return true
    return card.status === 'needs_input' && parent.lane !== card.lane
  }
  // История: отсоединённые архивные подзадачи складываются в архивного родителя, который на доске.
  const historicalRows = new Map<string, TaskChild[]>()
  const foldedHistory = new Set<string>()
  const linked = new Map<string, TaskCard>()
  const undecided = new Map<string, number>()
  if (filters.hideSubtasks)
    for (const card of lanes.archived.cards) {
      if (!card.parent?.detached) continue
      linked.set(card.id, card)
      undecided.set(card.parent.id, (undecided.get(card.parent.id) ?? 0) + 1)
    }
  const holders = new Set<string>()
  const queue = [...linked.values()].filter((card) => !undecided.has(card.id))
  for (let index = 0; index < queue.length; index++) {
    const card = queue[index]!
    const parentId = card.parent!.id
    const parent = byId.get(parentId)
    if (matches(card) && !holders.has(card.id) && card.children.length === 0 && parent?.lane === 'archived' && shown(parent)) {
      foldedHistory.add(card.id)
      holders.add(parentId)
      if (!hasChild(parent, card.id)) {
        const rows = historicalRows.get(parentId) ?? []
        rows.push({ id: card.id, title: card.title, status: card.status, provider: card.provider, modelLabel: card.modelLabel, thinkingLabel: card.thinkingLabel, modeLabel: card.modeLabel, context: card.context, lane: card.lane, timing: card.timing })
        historicalRows.set(parentId, rows)
      }
    }
    const left = (undecided.get(parentId) ?? 1) - 1
    undecided.set(parentId, left)
    const next = linked.get(parentId)
    if (left === 0 && next) queue.push(next)
  }
  const keep = (card: TaskCard) => !foldedHistory.has(card.id) && shown(card)
  const out = {} as Record<LaneId, LaneModel>
  for (const id of LANE_ORDER)
    out[id] = {
      ...lanes[id],
      cards: lanes[id].cards.filter(keep).map((card) => {
        const rows = historicalRows.get(card.id)
        return rows ? { ...card, children: [...card.children, ...rows].sort((left, right) => compareText(left.title, right.title)) } : card
      })
    }
  return out
}

/** Сколько карточек спрятали фильтры и поиск (скрытие подзадач не в счёт), в указанных колонках. */
export function hiddenByFilters(
  lanes: Record<LaneId, LaneModel>,
  filters: BoardFilters,
  only: readonly LaneId[] = LANE_ORDER
): number {
  const filtered = filterLanes(lanes, filters)
  const unfiltered = filterLanes(lanes, { query: '', workspaceIds: [], providers: [], labels: [], hosts: [], hideSubtasks: filters.hideSubtasks })
  let hidden = 0
  for (const id of only) hidden += Math.max(0, unfiltered[id].cards.length - filtered[id].cards.length)
  return hidden
}

export function filtersActive(filters: BoardFilters): boolean {
  return (
    filters.query.trim() !== '' ||
    filters.workspaceIds.length > 0 ||
    filters.providers.length > 0 ||
    filters.labels.length > 0 ||
    (filters.hosts ?? []).length > 0
  )
}
