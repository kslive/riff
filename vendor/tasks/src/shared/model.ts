// Модель доски «Задачи» — перенос client/tasks/model.ts из Better Paseo (MIT, © 2026 ABorakati).
// Что рисуют карточки и панель: простые данные без объектов Orca, поэтому карточка одинаково
// строится из живых чатов этого Мака, из снимка другого Мака и из образцов в тестах.
// Времена — ISO-строки; «12 мин 30 с» каждая карточка считает от своих часов.
//
// Отличия от Paseo: у чатов Orca нет меток, PR, git-статуса и иконок проектов, поэтому эти поля
// остались в типе ради перенесённых функций (поиск, сортировка), но всегда пустые; добавлены поля
// Orca: sessionId, хост, вид (чат или терминал), первый запрос и токены.

/** Колонки слева направо: сначала то, что ждёт человека. */
export type LaneId = 'needs_input' | 'running' | 'review' | 'done' | 'archived'

export const LANE_ORDER: readonly LaneId[] = ['needs_input', 'running', 'review', 'done', 'archived']

/** Четыре колонки, пока архив выключен. */
export const ACTIVE_LANE_ORDER: readonly LaneId[] = ['needs_input', 'running', 'review', 'done']

export function boardLaneOrder(showArchived: boolean): readonly LaneId[] {
  return showArchived ? LANE_ORDER : ACTIVE_LANE_ORDER
}

/** Колонки с историей и окном «готово»: готово и архив. */
export function isHistoryLane(lane: LaneId): boolean {
  return lane === 'done' || lane === 'archived'
}

/** Значок статуса карточки, вкладки, счётчика и строки подзадачи. */
export type StatusKind = 'needs_input' | 'running' | 'unread' | 'failed' | 'done' | 'archived'

export const LANE_STATUS: Readonly<Record<LaneId, StatusKind>> = {
  needs_input: 'needs_input',
  running: 'running',
  review: 'unread',
  done: 'done',
  archived: 'archived'
}

export type WorkspaceKind = 'local_checkout' | 'worktree' | 'checkout' | 'directory'

export interface TaskLabel {
  name: string
  color: string | null
}

export interface TaskLocation {
  projectId: string | null
  projectKey: string | null
  projectName: string | null
  projectIcon: string | null
  workspaceId: string | null
  /** Пусто, когда совпадает с проектом, веткой или названием задачи (как в Paseo). */
  workspaceName: string | null
  /** Название рабочего пространства до удаления повторов. */
  workspaceTitle: string | null
  workspaceKind: WorkspaceKind | null
  branch: string | null
  git: { dirty: boolean | null; ahead: number | null; behind: number | null } | null
  folder: string | null
  folderName: string | null
  cwd: string
  pullRequest: { number: number | null; title: string; url: string } | null
}

export interface TaskTiming {
  createdAt: string
  updatedAt: string
  /** Начало идущего хода: от него считает таймер «в работе». */
  turnStartedAt: string | null
  /** С какого момента ждёт человека: от него считает «Ждёт 4 мин». */
  attentionAt: string | null
  lastUserMessageAt: string | null
  /** Длина последнего хода в мс, «~8 мин». */
  lastTurnMs: number | null
  lastTurnEndedAt: string | null
  /** Когда ушла в архив; без него архив берёт updatedAt. */
  archivedAt?: string | null
}

/**
 * Когда работа карточки в последний раз закончилась: конец последнего хода, иначе последний
 * запрос, иначе создание. Не updatedAt: его двигает любое касание чата.
 */
export function settledAt(timing: Pick<TaskTiming, 'createdAt' | 'lastUserMessageAt' | 'lastTurnEndedAt'>): string {
  return timing.lastTurnEndedAt ?? timing.lastUserMessageAt ?? timing.createdAt
}

export interface TaskContext {
  usedTokens: number
  maxTokens: number
}

export interface TaskUsage {
  inputTokens: number | null
  cachedInputTokens: number | null
  outputTokens: number | null
  totalCostUsd: number | null
  /** Всего токенов за сессию (agent.listSessions); у Paseo такого поля не было. */
  totalTokens?: number | null
  messageCount?: number | null
}

export type PermissionKind = 'tool' | 'plan' | 'question' | 'mode' | 'other'

export interface TaskPermissionAction {
  id: string
  label: string
  behavior: 'allow' | 'deny'
  variant: 'primary' | 'secondary' | 'danger' | null
}

/** Первый ждущий запрос; `remaining` — сколько ещё за ним. */
export interface TaskPermission {
  requestId: string
  kind: PermissionKind
  title: string
  summary: string | null
  actions: TaskPermissionAction[]
  remaining: number
  /** Orca принимает ответ только от человека в самом чате: вместо кнопок — «Открыть чат». */
  personOnly?: boolean
}

export interface TaskParentRef {
  id: string
  title: string | null
  /** Родителя нет на доске: в архиве или вне окна и фильтров. */
  missing: boolean
  archived: boolean | null
  archivedAs?: 'agent' | 'workspace'
  detached?: true
}

export interface TaskChild {
  id: string
  title: string
  status: StatusKind
  /** "provider": субагент внутри сессии родителя, своей карточки-чата нет, открывается родитель. */
  kind?: 'agent' | 'provider'
  subtitle?: string | null
  subagentType?: string | null
  provider?: string
  modelLabel?: string | null
  thinkingLabel?: string | null
  modeLabel?: string | null
  context?: TaskContext | null
  lane?: LaneId
  timing?: TaskTiming
  waitingOnSubtasks?: boolean
}

/** Хост карточки: этот Мак или подключённый сервер Orca. */
export interface TaskHost {
  id: string
  label: string
  environment: string | null
}

/** Что можно сделать с карточкой на её хосте; невозможное не рисуется. */
export interface TaskCaps {
  open: boolean
  stop: boolean
  approve: boolean
  read: boolean
  archive: boolean
  unarchive: boolean
  rename: boolean
}

export const NO_CAPS: TaskCaps = { open: false, stop: false, approve: false, read: false, archive: false, unarchive: false, rename: false }

export interface TaskCard {
  /** С хостом для чужих Маков (`host:<env>:<id>`), просто id сессии для этого Мака. */
  id: string
  /** id чата Orca (orcaSessionId) без хоста. */
  sessionId: string
  hostId?: string
  hostLabel?: string
  remote?: boolean
  /** Чат Orca, агент в терминале или прошлая сессия из истории агентов (только архив). */
  kind?: 'chat' | 'terminal' | 'history'
  paneKey?: string | null
  terminalId?: string | null
  /** id сессии самого агента (Claude, Codex…) — по нему agent.resume и история. */
  providerSessionId?: string | null
  title: string
  lane: LaneId
  status: StatusKind
  provider: string
  providerLabel: string
  providerMark: string | null
  model: string | null
  modelLabel: string | null
  thinkingLabel: string | null
  modeLabel: string | null
  location: TaskLocation
  labels: TaskLabel[]
  timing: TaskTiming
  context: TaskContext | null
  usage: TaskUsage | null
  error: string | null
  errorOccurredAt?: number
  stoppedManually?: boolean
  permission: TaskPermission | null
  parent: TaskParentRef | null
  children: TaskChild[]
  waitingOnSubtasks?: boolean
  openTab: boolean
  stoppable: boolean
  readable?: boolean
  closed?: boolean
  archived?: 'agent' | 'workspace'
  subagent?: { subtitle: string | null; type?: string | null }
  /** Начало первого запроса — для поиска и строки «Первый запрос» без отдельного чтения. */
  firstPrompt?: string | null
  caps?: TaskCaps
}

/** Его чат открывается в Orca; чат в архиве закрыт — сначала вернуть. */
export function opensInOrca(card: { archived?: 'agent' | 'workspace' }): boolean {
  return card.archived !== 'agent'
}

/** Свой ход агента идёт: колонка «в работе», и не только ради подзадач. */
export function turnRunning(card: { lane?: LaneId; waitingOnSubtasks?: boolean }): boolean {
  return card.lane === 'running' && card.waitingOnSubtasks !== true
}

export interface LaneModel {
  id: LaneId
  cards: TaskCard[]
  hasMore: boolean
  initialLoading?: boolean
  loading: boolean
}

export interface BoardCounts {
  needsInput: number
  running: number
  review: number
  done: number
  archived: number
}

/** Фильтры доски. hosts — новое у Orca: показывать только эти Маки. */
export interface BoardFilters {
  query: string
  workspaceIds: string[]
  providers: string[]
  labels: string[]
  hideSubtasks: boolean
  hosts?: string[]
}

export const EMPTY_FILTERS: BoardFilters = {
  query: '',
  workspaceIds: [],
  providers: [],
  labels: [],
  hideSubtasks: false,
  hosts: []
}

export function emptyLanes(): Record<LaneId, LaneModel> {
  const out = {} as Record<LaneId, LaneModel>
  for (const id of LANE_ORDER) out[id] = { id, cards: [], hasMore: false, loading: false }
  return out
}
