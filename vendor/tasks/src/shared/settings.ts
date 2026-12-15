// Настройки доски — перенос shared/tasks-settings.ts из Better Paseo (MIT, © 2026 ABorakati)
// без zod: Orca хранит их плоско (contributes.settings), каждое поле само падает на значение по
// умолчанию. В узкой панели карточка всегда компактная (правила телефона Paseo): статус, название,
// агент с моделью, таймер, действия, разрешение и ошибка есть всегда; переключаются только
// проект, рабочее пространство, ветка, подзадачи, уровень усилий и кольцо контекста (>80%).

export const CARD_FIELDS = ['thinking', 'project', 'workspace', 'branch', 'context', 'subtasks'] as const
export type CardField = (typeof CARD_FIELDS)[number]
export type CardSettings = Record<CardField, boolean>

export const DENSITY_PRESETS = ['minimal', 'standard', 'full'] as const
export type DensityPreset = (typeof DENSITY_PRESETS)[number]
export const DENSITIES = [...DENSITY_PRESETS, 'custom'] as const
export type Density = (typeof DENSITIES)[number]

export const DONE_WINDOWS = ['24h', '7d', 'all'] as const
export type DoneWindow = (typeof DONE_WINDOWS)[number]

/** all: ждут, идут и проверить; input-only: только ждут; none: без чисел. */
export const STATUS_COUNTS = ['all', 'input-only', 'none'] as const
export type StatusCount = (typeof STATUS_COUNTS)[number]

/**
 * Пресеты по таблице Paseo, урезанные правилами компактной карточки: «полный» отличается от
 * «стандартного» только полями, которых компактная карточка не рисует никогда (папка, путь, git, PR).
 */
export const CARD_PRESETS: Readonly<Record<DensityPreset, CardSettings>> = {
  minimal: { thinking: true, project: false, workspace: false, branch: false, context: false, subtasks: false },
  standard: { thinking: true, project: true, workspace: true, branch: true, context: true, subtasks: true },
  full: { thinking: true, project: true, workspace: true, branch: true, context: true, subtasks: true }
}

export interface TasksSettings {
  density: Density
  card: CardSettings
  doneWindow: DoneWindow
  hideSubtasks: boolean
  showArchived: boolean
  statusCount: StatusCount
}

export const DEFAULT_SETTINGS: TasksSettings = {
  density: 'standard',
  card: { ...CARD_PRESETS.standard },
  doneWindow: '7d',
  // Как в Better Paseo: подзадачи по умолчанию живут строками внутри карточки чата.
  hideSubtasks: true,
  showArchived: true,
  statusCount: 'all'
}

/** Ключи в настройках Orca. */
export const SETTING_KEYS = {
  density: 'density',
  doneWindow: 'doneWindow',
  hideSubtasks: 'hideSubtasks',
  showArchived: 'showArchived',
  statusCount: 'statusCount',
  card: {
    thinking: 'cardThinking',
    project: 'cardProject',
    workspace: 'cardWorkspace',
    branch: 'cardBranch',
    context: 'cardContext',
    subtasks: 'cardSubtasks'
  } satisfies Record<CardField, string>
} as const

function pick<T extends string>(values: readonly T[], value: unknown, fallback: T): T {
  return typeof value === 'string' && (values as readonly string[]).includes(value) ? (value as T) : fallback
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

/**
 * Настройки из плоского словаря Orca. Пресет плотности задаёт все переключатели карточки сразу;
 * «custom» берёт их по одному.
 */
export function parseSettings(raw: Record<string, unknown> | null | undefined): TasksSettings {
  const values = raw ?? {}
  const density = pick(DENSITIES, values[SETTING_KEYS.density], DEFAULT_SETTINGS.density)
  const custom = {} as CardSettings
  for (const field of CARD_FIELDS) custom[field] = flag(values[SETTING_KEYS.card[field]], CARD_PRESETS.standard[field])
  return {
    density,
    card: density === 'custom' ? custom : { ...CARD_PRESETS[density] },
    doneWindow: pick(DONE_WINDOWS, values[SETTING_KEYS.doneWindow], DEFAULT_SETTINGS.doneWindow),
    hideSubtasks: flag(values[SETTING_KEYS.hideSubtasks], DEFAULT_SETTINGS.hideSubtasks),
    showArchived: flag(values[SETTING_KEYS.showArchived], DEFAULT_SETTINGS.showArchived),
    statusCount: pick(STATUS_COUNTS, values[SETTING_KEYS.statusCount], DEFAULT_SETTINGS.statusCount)
  }
}

/** Какому пресету соответствуют переключатели, иначе custom. */
export function densityOf(card: CardSettings): Density {
  for (const density of DENSITY_PRESETS) {
    if (CARD_FIELDS.every((field) => CARD_PRESETS[density][field] === card[field])) return density
  }
  return 'custom'
}

/** Сколько назад тянется «готово», мс; null — без окна. */
export function doneWindowMs(window: DoneWindow): number | null {
  if (window === '24h') return 24 * 60 * 60 * 1000
  if (window === '7d') return 7 * 24 * 60 * 60 * 1000
  return null
}
