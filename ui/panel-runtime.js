// Runtime for the bundled panels with Riff translations. The parent only accepts a
// small set of data operations. Never pass a native request or a pairing code.
import { dashboard as runDashboard } from './progress-data.js'
import { summarizeRun } from '../vendor/progress/src/shared/runs.ts'
import { WHATS_NEW } from '../vendor/progress/src/view/whats-new.ts'
import { composeBoard } from '../vendor/tasks/src/shared/board.ts'
import { EMPTY_FILTERS, LANE_ORDER, LANE_STATUS, NO_CAPS } from '../vendor/tasks/src/shared/model.ts'
import { parseSettings } from '../vendor/tasks/src/shared/settings.ts'
const uiLabel = (ru, en) => globalThis.document?.documentElement?.lang === 'en' ? en : ru
const signals = new Map(),
  awaiting = new Map()
const stash = new Map([['whatsNew.seen', WHATS_NEW[0].id]])
const preferences = Object.assign(Object.create(null), { showArchived: false })
let serial = 0,
  filters = EMPTY_FILTERS,
  lane = null,
  data,
  view = {},
  goto = null,
  ready
const start = new Promise((resolve) => {
  ready = resolve
})
const post = (body) => parent.postMessage({ covePanel: 1, ...body }, '*')
export const progressDrafts = new Map()
document.addEventListener('input', ({ target }) => {
  const key = target.dataset?.draft
  if (key) post({ op: 'decision-draft', key, text: target.value })
})
const on = (key, fn) => {
  if (!signals.has(key)) signals.set(key, new Set())
  signals.get(key).add(fn)
  return () => signals.get(key).delete(fn)
}
const emit = (key, payload) => {
  for (const fn of signals.get(key) || []) fn(payload)
}
function ask(op, entry, answer, question) {
  return new Promise((ok, fail) => {
    const seq = ++serial
    const timeout = setTimeout(() => {
      awaiting.delete(seq)
      fail(Error(uiLabel('Нет ответа Мака', 'The Mac did not respond')))
    }, 22000)
    awaiting.set(seq, { ok, fail, timeout })
    post({ op, seq, id: entry.id, rev: entry.rev, answer,
      ...(question && { questionId: question.id, askedAt: question.asked }) })
  })
}
const date = (n) => new Date(n).toISOString()
const focused = () => data.runs.find((a) => a.id === data.active)
const remoteId = (r) => (data?.macs.find((p) => p.id === r?.hostId)?.local ? null : (r?.hostId ?? null))
const followed = () => ({
  sessionId: focused()?.id ?? null,
  hostId: remoteId(focused()),
  remote: !!remoteId(focused()),
})
// A themed but empty document is not a painted panel. Wait for the
// sandbox to populate its root. If it never does, the shell offers Retry.
let paintObserver
function confirmPanelPaint(ticket, dark) {
  paintObserver?.disconnect()
  const root = document.getElementById('app')
  const theme = dark ? 'dark' : 'light'
  const confirm = () => {
    if (!root?.firstElementChild) return
    paintObserver?.disconnect()
    requestAnimationFrame(() => {
      if (data.paintTicket !== ticket) return
      // An entering board can leave all cards transparent while WebView
      // suspends its animation clock. Keep in-place status animations.
      for (const animation of root.getAnimations?.({subtree:true}) || []) {
        const effect = animation.effect
        if (effect?.getTiming().fill !== 'backwards' || effect.getTiming().iterations !== 1) continue
        if (Number(effect.getKeyframes()[0]?.opacity) === 0) animation.finish()
      }
      requestAnimationFrame(() => {
        if (data.paintTicket !== ticket || document.documentElement.classList.contains('dark') !== dark) return
        if (root.firstElementChild) post({op:'painted',theme,ticket})
        else observe()
      })
    })
  }
  const observe = () => {
    if (!root) return
    if (root.firstElementChild) confirm()
    else {
      paintObserver = new MutationObserver(confirm)
      paintObserver.observe(root, {childList:true})
    }
  }
  observe()
}
window.addEventListener('message', (e) => {
  if (e.source !== parent || e.data?.coveShell !== 1) return
  const msg = e.data
  if (msg.seq) {
    const cb = awaiting.get(msg.seq)
    if (!cb) return
    awaiting.delete(msg.seq)
    clearTimeout(cb.timeout)
    return msg.error ? cb.fail(Error(msg.error)) : cb.ok(msg.result)
  }
  if (!msg.state) return
  const old = data
  data = msg.state
  if (!old && msg.drafts) {
    for (const [key, text] of msg.drafts) progressDrafts.set(key, text)
  }
  if (progressDrafts.size) {
    const keys = new Set(data.runs.flatMap((r) =>
      (r.pendingQuestions || []).map((q) => r.id + ':' + q.id + ':' + date(q.asked))))
    for (const key of progressDrafts.keys())
      if (key !== 'save-runs' && !keys.has(key)) progressDrafts.delete(key)
  }
  if (data.locale && old?.locale !== data.locale) {
    window.orca.locale = data.locale
    // Reuse the panel's own preference handler so explicit overrides survive.
    if (old) emit('settings', { key: 'language', value: preferences.language })
  }
  document.documentElement.classList.toggle('dark', data.dark)
  document.documentElement.toggleAttribute('data-mac', !!data.mac)
  if (data.paintTicket && old?.paintTicket !== data.paintTicket)
    confirmPanelPaint(data.paintTicket, !!data.dark)
  if (!old) {
    Object.assign(preferences, data.settings)
    for (const key of ['board.opened', 'board.folded']) {
      const values = data.board?.[key]
      if (Array.isArray(values))
        stash.set(
          key,
          values.filter((v) => LANE_ORDER.includes(v)),
        )
    }
    if (data.ask && focused()?.question && !(focused().pendingQuestions?.length > 1))
      goto = { ...followed(), questionId: focused().qid || 'Q1' }
    if (data.results) {
      view = { stack: [{ kind: 'home' }], historyTab: 'deliverables', target: null, scroll: 0 }
      const reveal = () => {
        const tab = document.querySelector('[data-act="history-tab"][data-id="deliverables"]')
        if (!tab) return false
        requestAnimationFrame(() => tab.scrollIntoView({ block: 'start' }))
        return true
      }
      const observer = new MutationObserver(() => {
        if (reveal()) observer.disconnect()
      })
      observer.observe(document.documentElement, { childList: true, subtree: true })
      setTimeout(() => observer.disconnect(), 3500)
    }
    if (data.all) view = { stack: [{ kind: 'home' }, { kind: 'allmacs' }], target: null, scroll: 0 }
    ready()
  } else {
    emit('progress.changed', {
      reason: old.active !== data.active ? 'focus' : 'data',
      followed: followed(),
    })
    emit('tasks.changed', {})
    if (data.ask && !old.ask && focused()?.question && !(focused().pendingQuestions?.length > 1))
      emit('progress.goto', { ...followed(), questionId: focused().qid || 'Q1' })
  }
})
function chat(r) {
  return {
    sessionId: r.id,
    title: r.title,
    agent: r.provider,
    workspaceId: r.project,
    workspaceName: r.project,
    directory: null,
    state: r.progressClockEnd && r.status === 1 ? 'done' : ['waiting', 'working', 'done', 'done'][r.status],
  }
}
const dashboard = (r) => runDashboard(r, preferences)
let lastDashboard
function runSummary(r) {
  const d = dashboard(r)
  const summary = summarizeRun(chat(r), d)
  if (summary && d.tickets.length && d.tickets.every((t) => t.status === 'skipped')) summary.allSkipped = true
  if (summary && (r.progressClockEnd || r.progressStatus === 2 || r.progressStatus === 0)) summary.working = []
  return summary
}
function childRows(r) {
  return data.runs
    .filter((child) => child.parent === r.id && child.hostId === r.hostId)
    .map((child) => ({
      id: child.id,
      kind: 'agent',
      title: child.title,
      provider: child.provider.toLowerCase(),
      modelLabel: child.model,
      status: child.failed ? 'failed' : LANE_STATUS[LANE_ORDER[child.status]],
      lane: LANE_ORDER[child.status],
    }))
}
function asCard(r) {
  const lane =
      LANE_ORDER[
        r.permission || data.runs.some((v) => v.parent === r.id && (v.status === 0 || v.permission))
          ? 0
          : r.status
      ],
    updated = date(r.updated),
    created = date(r.began)
  return {
    id: r.id,
    sessionId: r.id,
    hostId: r.hostId,
    hostLabel: r.hostLabel,
    remote: true,
    kind: r.terminal ? 'terminal' : 'chat',
    title: r.title,
    lane,
    status: r.failed ? 'failed' : LANE_STATUS[lane],
    provider: r.provider.toLowerCase(),
    providerLabel: r.provider,
    providerMark: null,
    model: r.model === r.provider ? null : r.model,
    modelLabel: r.model === r.provider ? null : r.model,
    thinkingLabel: r.thinking ? uiLabel('Думает…','Thinking…') : null,
    modeLabel: null,
    location: {
      projectId: r.project,
      projectKey: r.project,
      projectName: r.project,
      projectIcon: null,
      workspaceId: r.project,
      workspaceTitle: null,
      workspaceName: null,
      workspaceKind: 'directory',
      branch: r.branch,
      git: null,
      folder: null,
      folderName: r.project,
      cwd: r.project || '',
      pullRequest: null,
    },
    labels: [],
    timing: {
      createdAt: created,
      updatedAt: updated,
      turnStartedAt: r.status < 2 ? created : null,
      attentionAt: r.status === 0 ? updated : null,
      lastUserMessageAt: created,
      lastTurnMs: null,
      lastTurnEndedAt: r.status >= 2 ? updated : null,
    },
    context: null,
    usage: null,
    error: r.failed ? uiLabel('Остановлено или завершено с ошибкой', 'Stopped or failed') : null,
    permission: null,
    parent: r.parent
      ? {
          id: r.parent,
          title: data.runs.find((p) => p.id === r.parent)?.title || null,
          missing: !data.runs.some((p) => p.id === r.parent),
          archived: false,
        }
      : null,
    children: childRows(r),
    openTab: true,
    stoppable: false,
    firstPrompt: r.prompt || null,
    caps: { ...NO_CAPS, open: true },
  }
}
async function request(method, arg = {}) {
  await start
  const r = arg.sessionId
    ? data.runs.find((x) => x.id === arg.sessionId && (!arg.hostId || arg.hostId === x.hostId))
    : focused()
  switch (method) {
    case 'language.sync':
    case 'panel.opened':
    case 'tasks.ping':
      return {}
    case 'view.get':
      return view
    case 'view.set':
      view = arg
      return {}
    case 'goto.take': {
      const g = goto
      goto = null
      return { goto: g }
    }
    case 'dashboard.get': {
      if (!r) return { none: true, followed: followed() }
      // Separate runs can both be waiting for Q1. Link to the owning
      // dashboard so the panel never sends a worker's answer to its parent.
      const workerDecisions = data.runs
        .filter((child) => child.hostId === r.hostId && child.parent === r.id && child.pendingQuestions?.length)
        .map((child) => ({ session: child.id, host: remoteId(child),
          title: child.title, provider: child.provider, count: child.pendingQuestions.length }))
      const key = JSON.stringify([
        r.id,
        r.rev,
        r.restoredPages,
        r.title,
        r.project,
        r.hostLabel,
        r.hasProgress,
        r.status,
        r.progressStatus,
        r.progressClockEnd, r.offline, r.skills, r.permission, r.hostProgress?.at,
        r.status === 1 ? null : r.updated,
        r.events?.length,
        r.events?.at(-1)?.at,
        r.questionPending,
        r.pendingQuestions?.length,
        workerDecisions,
        r.answer,
        preferences,
      ])
      // Staleness and overdue warnings change even when no report arrives.
      // Reuse a dashboard only until the reducer's next clock boundary.
      const now = Date.now()
      if (lastDashboard?.key === key && lastDashboard.version === arg.since &&
          lastDashboard.at <= now && now < lastDashboard.until)
        return { unchanged: true, version: arg.since }
      const result = dashboard(r)
      const until = result.validUntil ?? Infinity
      const version = key + '|' + until
      lastDashboard = { key, version, until, at: now }
      return {
        sessionId: r.id,
        hostId: remoteId(r),
        chat: chat(r),
        dashboard: result,
        workerDecisions,
        configured: r.hasProgress !== false,
        panelOpened: true,
        file: 'progress.jsonl',
        root: null,
        version,
        followed: followed(),
      }
    }
    case 'runs.list':
      return {
        hosts: data.macs.map((m) => ({
          ...m,
          runs: data.runs
            .filter((r) => r.hostId === m.id && r.hasProgress !== false)
            .map(runSummary)
            .filter(Boolean),
        })),
        at: Date.now(),
      }
    case 'answer.send': {
      if (!r || (!r.questionPending && r.status !== 0)) return { result: 'closed' }
      const questions = r.pendingQuestions ?? [
        { id: r.qid || 'Q1', asked: r.asked || r.updated, options: r.options },
      ]
      const question = questions.find((q) => q.id === arg.questionId && date(q.asked) === arg.askedAt)
      if (!question) return { result: 'closed' }
      const answer = arg.answer.words || question.options[arg.answer.choice?.charCodeAt(0) - 65]
      if (!answer) throw Error(uiLabel('Выбери вариант или напиши ответ', 'Select an option or enter a reply'))
      return ask('answer', r, answer, question)
    }
    case 'attachment.open': {
      if (!arg.sessionId || !r || arg.href || arg.reveal)
        throw Error(uiLabel('Доступен просмотр файла на этом устройстве', 'You can preview this file on this device'))
      return ask(arg.source ? 'result-source' : 'full-result', r, arg.ref)
    }
    case 'attachment.preview': {
      if (!r || !r.live) throw Error(uiLabel('Для просмотра нужен подключённый Mac', 'Connect a Mac to preview files'))
      return ask('preview', r, arg.ref)
    }
    case 'chat.reveal':
      return r ? ask('open', r) : { ok: false }
    case 'saveRuns.get':
      return { folder: null, available: false }
    case 'tasks.board': {
      const now = Date.now(),
        settings = parseSettings(preferences)
      const hosts = data.macs.map((m) => ({
        ...m,
        status: m.status === 'online' ? 'ok' : 'offline',
        cards: data.runs.filter((r) => !r.parent && r.hostId === m.id).length,
        lastSeenAt: now,
        note: null,
        environment: null,
      }))
      return {
        ...composeBoard(
          data.runs.filter((r) => !r.parent).map(asCard),
          settings,
          filters,
          hosts,
          now,
          arg.archiveLimit || 50,
        ),
        settings,
        hosts,
        filters,
        generatedAt: now,
        lane,
        version: data.version,
        errors: [],
        home: '',
      }
    }
    case 'tasks.details': {
      const item = data.runs.find((x) => x.id === arg.id)
      if (!item) throw Error(uiLabel('Диалог закрыт', 'Chat closed'))
      return {
        card: asCard(item),
        children: childRows(item),
        texts: { firstPrompt: item.prompt || null, lastPrompt: null, lastReply: item.note || null },
      }
    }
    case 'tasks.action': {
      const item = data.runs.find((x) => x.id === arg.id)
      if (item && arg.action === 'open') return ask('open', item)
      return { ok: false, message: uiLabel('Действие недоступно на этом Маке', 'This action is unavailable on this Mac') }
    }
    case 'tasks.refresh':
      post({ op: 'refresh' })
      return {}
    case 'tasks.filters.set':
      filters = { ...EMPTY_FILTERS, ...arg.filters }
      return {}
    case 'tasks.lane.set':
      lane = arg.lane
      return {}
    default:
      throw Error(uiLabel('Это действие пока недоступно в Riff', 'This action is not available in Riff yet'))
  }
}
window.orca = {
  locale: document.documentElement.lang === 'en' ? 'en-US' : 'ru-RU',
  plugin: { request, on },
  storage: {
    get: async (k) => {
      if (k === 'board.opened' || k === 'board.folded') await start
      return stash.get(k)
    },
    set: async (k, v) => {
      stash.set(k, v)
      if (k === 'board.opened' || k === 'board.folded') post({ op: 'board-setting', key: k, value: v })
    },
  },
  settings: {
    get: async (k) => {
      await start
      return k ? preferences[k] : { ...preferences }
    },
    set: async (k, v) => {
      await start
      preferences[k] = v
      post({ op: 'setting', key: k, value: v })
      emit('settings', { key: k, value: v })
    },
    onDidChange: (fn) => on('settings', fn),
  },
}
// The bundled panel passes the displayed reply's sessionId and hostId to attachment.open.
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !e.defaultPrevented && document.activeElement?.tagName !== 'TEXTAREA')
    post({ op: 'escape' })
})
post({ op: 'ready' })
