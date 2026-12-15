// Колонка и значок одного агента — перенос client/tasks/agent-state-bucket.ts из Better Paseo
// (MIT, © 2026 ABorakati), который сам копирует deriveAgentStateBucket из @getpaseo/protocol.
// Правила и их порядок не менялись; ниже добавлен переход от состояний Orca к входу этих правил.
import type { LaneId, StatusKind } from './model.ts'

export type AgentLifecycleStatus = 'initializing' | 'idle' | 'running' | 'error' | 'closed'
export type AgentAttentionReason = 'finished' | 'error' | 'permission' | null | undefined
export type WorkspaceStateBucket = 'needs_input' | 'failed' | 'running' | 'attention' | 'done'

export interface AgentStateBucketInput {
  status: AgentLifecycleStatus
  pendingPermissionCount?: number
  requiresAttention?: boolean
  attentionReason?: AgentAttentionReason
}

/** Первое подходящее правило: разрешение → ошибка → работает → непрочитано → готово. */
export function deriveAgentStateBucket(input: AgentStateBucketInput): WorkspaceStateBucket {
  if ((input.pendingPermissionCount ?? 0) > 0 || input.attentionReason === 'permission') {
    return 'needs_input'
  }
  if (input.status === 'error' || input.attentionReason === 'error') {
    return 'failed'
  }
  if (input.status === 'running') {
    return 'running'
  }
  if (input.requiresAttention) {
    return 'attention'
  }
  return 'done'
}

export interface TaskClassification {
  lane: LaneId
  status: StatusKind
}

const BY_BUCKET: Readonly<Record<WorkspaceStateBucket, TaskClassification>> = {
  needs_input: { lane: 'needs_input', status: 'needs_input' },
  failed: { lane: 'review', status: 'failed' },
  running: { lane: 'running', status: 'running' },
  attention: { lane: 'review', status: 'unread' },
  done: { lane: 'done', status: 'done' }
}

export interface TaskClassificationInput extends AgentStateBucketInput {
  lastError?: string | null
  lastUserMessageAt?: string | null
  hasActiveTurn?: boolean
  previouslySettled?: boolean
}

/**
 * Как у Paseo: новый агент в `initializing` идёт в «в работе», а загрузка истории известного
 * агента — нет; агент, который остался с lastError, — «с ошибкой», даже когда внимание снято.
 */
export function classifyAgent(input: TaskClassificationInput): TaskClassification {
  const bucket = deriveAgentStateBucket(input)
  const restoring =
    input.status === 'initializing' && (input.previouslySettled || !!input.lastUserMessageAt) && !input.hasActiveTurn
  if (bucket === 'done' && input.status === 'initializing' && !restoring) return BY_BUCKET.running
  if (
    (bucket === 'done' || bucket === 'attention') &&
    input.lastError &&
    (input.status === 'idle' || input.status === 'closed' || restoring)
  ) {
    return BY_BUCKET.failed
  }
  return BY_BUCKET[bucket]
}

// ── Orca ────────────────────────────────────────────────────────────────────────────────────

/** Состояние чата у Orca: blocked и waiting оба значат «ждёт человека». */
export type OrcaChatState = 'working' | 'blocked' | 'waiting' | 'done' | 'unknown'

export interface OrcaChatFacts {
  /** Есть в `orca agent list` (живой чат или терминал); null — состояние неизвестно. */
  live: boolean
  state: OrcaChatState | null
  /** Ждущих запросов разрешения (pendingApprovals). */
  pendingApprovals: number
  /** Непрочитано по отметкам Orca (agentActivity) или по статусу рабочего пространства. */
  unread: boolean
  /** Ход закончился ошибкой после последнего запроса. */
  turnFailed: boolean
  /** Чат закрыт (вкладки нет): кандидат в архив. */
  closed: boolean
}

/**
 * Вход правил Paseo из фактов Orca: blocked/waiting/разрешение → needs_input; working → running;
 * непрочитано или ошибка → review; иначе done. Закрытый чат — `closed`, его архив добавляет
 * `withArchived` после всех правил, как у Paseo.
 */
export function orcaBucketInput(facts: OrcaChatFacts): TaskClassificationInput {
  const asking = facts.state === 'blocked' || facts.state === 'waiting'
  const working = facts.live && facts.state === 'working'
  return {
    status: working ? 'running' : facts.closed ? 'closed' : 'idle',
    pendingPermissionCount: Math.max(facts.pendingApprovals, asking ? 1 : 0),
    requiresAttention: facts.unread || facts.turnFailed,
    attentionReason: asking ? 'permission' : facts.turnFailed ? 'error' : facts.unread ? 'finished' : null
  }
}

export function classifyOrcaChat(facts: OrcaChatFacts): TaskClassification {
  return classifyAgent(orcaBucketInput(facts))
}
