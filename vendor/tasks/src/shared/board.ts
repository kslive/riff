import { language } from './i18n.ts'
// Доска из всех карточек: колонки с окном истории, карточки субагентов, фильтры и поиск, счётчики
// и списки для фильтров. Порядок шагов как у getSnapshot Better Paseo (MIT, © 2026 ABorakati):
// колонки → карточки субагентов → фильтры.
import { buildLanes, filterLanes, hiddenByFilters, laneCounts, withSubagentCards } from './lanes.ts'
import { LANE_ORDER, type BoardFilters, type LaneId, type TaskCard } from './model.ts'
import type { Facet, HostView, LaneView } from './protocol.ts'
import type { TasksSettings } from './settings.ts'

export interface ComposedBoard {
  lanes: Record<LaneId, LaneView>
  counts: ReturnType<typeof laneCounts>
  hidden: Record<LaneId, number>
  facets: { workspaces: Facet[]; providers: Facet[]; hosts: Facet[] }
  /** Все карточки после окна истории (для действий и подробностей). */
  visible: TaskCard[]
}

function facet(cards: readonly TaskCard[], key: (card: TaskCard) => { id: string; label: string } | null): Facet[] {
  const out = new Map<string, Facet>()
  for (const card of cards) {
    const value = key(card)
    if (!value) continue
    const item = out.get(value.id)
    if (item) item.count += 1
    else out.set(value.id, { ...value, count: 1 })
  }
  return [...out.values()].sort((left, right) => right.count - left.count || left.label.localeCompare(right.label, language()))
}

export function composeBoard(
  cards: readonly TaskCard[],
  settings: TasksSettings,
  filters: BoardFilters,
  hosts: readonly HostView[],
  now: number,
  archiveLimit: number
): ComposedBoard {
  const effective: BoardFilters = { ...filters, hideSubtasks: settings.hideSubtasks }
  const lanes = withSubagentCards(buildLanes(cards, { doneWindow: settings.doneWindow, showArchived: settings.showArchived }, now))
  const filtered = filterLanes(lanes, effective)
  const hidden = {} as Record<LaneId, number>
  const views = {} as Record<LaneId, LaneView>
  for (const id of LANE_ORDER) {
    hidden[id] = hiddenByFilters(lanes, effective, [id])
    const laneCards = filtered[id].cards
    views[id] = { id, cards: id === 'archived' ? laneCards.slice(0, Math.max(0, archiveLimit)) : laneCards, total: laneCards.length }
  }
  const all = LANE_ORDER.flatMap((id) => lanes[id].cards).filter((card) => !card.subagent)
  const hostLabel = new Map(hosts.map((host) => [host.id, host.label]))
  return {
    lanes: views,
    counts: laneCounts(filtered),
    hidden,
    facets: {
      workspaces: facet(all, (card) => {
        const id = card.location.workspaceId
        if (!id) return null
        const label = [card.location.projectName, card.location.workspaceTitle].filter(Boolean).join(' · ') || id
        return { id, label }
      }),
      providers: facet(all, (card) => ({ id: card.provider, label: card.providerLabel })),
      hosts: hosts.length > 1 ? facet(all, (card) => ({ id: card.hostId ?? 'local', label: hostLabel.get(card.hostId ?? 'local') ?? card.hostLabel ?? '' })) : []
    },
    visible: LANE_ORDER.flatMap((id) => lanes[id].cards)
  }
}
