// Обмен воркера и панели, и воркера с воркером другого Мака (tasks.snapshot).
import type { BoardCounts, BoardFilters, LaneId, TaskCard } from './model.ts'
import type { TasksSettings } from './settings.ts'

// The CLI permits remote worker requests only to development folders.
export const REMOTE_PLUGIN_KEY = 'local.tasks'
export const PANEL_ID = 'main'
/** Сколько карточек архива отдавать за раз; панель просит ещё по столько же. */
export const ARCHIVE_PAGE = 50

export type HostStatus = 'ok' | 'loading' | 'basic' | 'offline'

/** Мак на доске: этот или подключённый сервер Orca. */
export interface HostView {
  id: string
  label: string
  environment: string | null
  local: boolean
  /** basic — на том Маке нет плагина «Задачи», видны только открытые чаты; offline — нет связи, показан последний снимок. */
  status: HostStatus
  lastSeenAt: number | null
  note: string | null
  cards: number
}

export interface LaneView {
  id: LaneId
  cards: TaskCard[]
  /** Всего в колонке после фильтров (у архива карточек может быть отдано меньше). */
  total: number
}

export interface Facet {
  id: string
  label: string
  count: number
}

export interface BoardView {
  version: number
  generatedAt: number
  lanes: Record<LaneId, LaneView>
  counts: BoardCounts
  /** Сколько карточек спрятали фильтры и поиск, по колонкам. */
  hidden: Record<LaneId, number>
  hosts: HostView[]
  facets: { workspaces: Facet[]; providers: Facet[]; hosts: Facet[] }
  settings: TasksSettings
  filters: BoardFilters
  /** Колонка, выбранная в этой сессии Orca (null — выбрать по правилу). */
  lane: LaneId | null
  errors: string[]
  home: string
}

export interface BoardRequest {
  archiveLimit?: number
}

export interface DetailTexts {
  firstPrompt: string | null
  lastPrompt: string | null
  lastReply: string | null
}

export interface DetailView {
  card: TaskCard
  /** Карточки подзадач-чатов (для строк «Подзадачи»), если они на доске. */
  children: TaskCard[]
  texts: DetailTexts | null
}

/** Ответ tasks.snapshot: все карточки того Мака, без хоста в id. */
export interface RemoteSnapshot {
  version: 1
  generatedAt: number
  cards: TaskCard[]
}
