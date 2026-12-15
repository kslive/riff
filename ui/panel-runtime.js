// Runtime for the bundled, unmodified Orca panels. The parent only accepts a
// small set of data operations. Never pass a native request or a pairing code.
import { reduceProgress } from '../vendor/progress/src/shared/dashboard.ts'
import { summarizeRun } from '../vendor/progress/src/shared/runs.ts'
import { WHATS_NEW } from '../vendor/progress/src/view/whats-new.ts'
import { composeBoard } from '../vendor/tasks/src/shared/board.ts'
import { EMPTY_FILTERS, LANE_ORDER, LANE_STATUS, NO_CAPS } from '../vendor/tasks/src/shared/model.ts'
import { parseSettings } from '../vendor/tasks/src/shared/settings.ts'
const signals = new Map(),
  awaiting = new Map()
const stash = new Map([
  ['whatsNew.seen', WHATS_NEW[0].id],
  ['board.opened', ['done']],
])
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
const on = (key, fn) => {
  if (!signals.has(key)) signals.set(key, new Set())
  signals.get(key).add(fn)
  return () => signals.get(key).delete(fn)
}
const emit = (key, payload) => {
  for (const fn of signals.get(key) || []) fn(payload)
}
function ask(op, entry, answer) {
  return new Promise((ok, fail) => {
    const seq = ++serial
    const timeout = setTimeout(() => {
      awaiting.delete(seq)
      fail(Error('Нет ответа Мака'))
    }, 22000)
    awaiting.set(seq, { ok, fail, timeout })
    post({ op, seq, id: entry.id, rev: entry.rev, answer })
  })
}
const date = (n) => new Date(n).toISOString()
const focused = () => data.runs.find((a) => a.id === data.active)
const followed = () => ({
  sessionId: focused()?.id ?? null,
  hostId: focused()?.hostId ?? null,
  remote: !!focused(),
})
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
  document.documentElement.classList.toggle('dark', data.dark)
  if (!old) {
    if (data.ask && focused()?.question) goto = { ...followed(), questionId: focused().qid || 'Q1' }
    if (data.all) view = { stack: [{ kind: 'home' }, { kind: 'allmacs' }], target: null, scroll: 0 }
    ready()
  } else {
    emit('progress.changed', {
      reason: old.active !== data.active ? 'focus' : 'data',
      followed: followed(),
    })
    emit('tasks.changed', {})
    if (data.ask && !old.ask && focused()?.question)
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
    state: ['waiting', 'working', 'done', 'done'][r.status],
  }
}
function dashboard(r) {
  if (r.events?.[0]?.type === 'run.start') {
    return reduceProgress(
      {
        events: r.events.map((event, i) => ({
          line: i + 1,
          event: { ...event, v: 1, ts: date(event.at) },
        })),
        issues: [],
      },
      new Date(),
    ).dashboard
  }
  r = { ...r, status: r.progressStatus ?? r.status }
  const events = []
  const push = (type, at, value) =>
    events.push({ line: events.length + 1, event: { type, ts: date(at), v: 1, ...value } })
  push('run.start', r.began, {
    title: r.progressTitle || r.title,
    subtitle: r.subtitle,
    itemLabel: 'Шаг',
  })
  const known = r.tickets?.length
  const entries = known ? r.tickets : [{ title: r.title, status: r.status === 3 ? 'done' : 'working' }]
  entries.forEach((v, i) => {
    const id = 'T' + String(i + 1).padStart(2, '0')
    push('ticket.add', r.began, { id, title: v.title, estimateMin: v.minutes || 1 })
    if (v.status !== 'not_started') {
      push('ticket.update', v.at || r.began, { id, status: v.status, stage: v.stage, note: v.note })
    }
    if (!known && r.total > 1)
      push('ticket.update', r.updated, {
        id,
        detail: r.step + ' / ' + r.total,
        progress: Math.round((100 * r.step) / r.total),
      })
  })
  for (const [i, activity] of (r.activities || []).entries())
    push('activity.add', activity.at, {
      text: activity.text,
      id: 'A' + (i + 1),
      ticket: activity.ticket,
    })
  if (r.note)
    push(r.status === 3 ? 'activity.add' : 'ticker.set', r.updated, { id: 'A0', text: r.note })
  if (r.question) {
    push('question.ask', r.asked || r.updated, {
      id: 'Q1',
      question: r.question,
      title: r.subject || r.title,
      options: r.options.map((label, i) => ({
        letter: String.fromCharCode(i + 65),
        label,
        consequence: r.consequences?.[i],
      })),
      mode: preferences['questions.mode'] || 'work-around',
      recommend: r.recommend,
      background: r.background,
      ticket: r.ticket,
    })
    if (r.answer) push('question.answer', r.updated, { id: 'Q1', choice: r.answer })
  }
  if (r.status === 3) push('run.finish', r.updated, { outcome: r.note || 'Готово' })
  return reduceProgress({ events, issues: [] }, new Date()).dashboard
}
function asCard(r) {
  const lane = LANE_ORDER[r.status],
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
    status: LANE_STATUS[lane],
    provider: r.provider.toLowerCase(),
    providerLabel: r.provider,
    providerMark: null,
    model: r.model === r.provider ? null : r.model,
    modelLabel: r.model === r.provider ? null : r.model,
    thinkingLabel: null,
    modeLabel: null,
    location: {
      projectId: r.project,
      projectKey: r.project,
      projectName: r.project,
      projectIcon: null,
      workspaceId: r.project,
      workspaceTitle: r.branch,
      workspaceName: r.branch,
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
    error: null,
    permission: null,
    parent: null,
    children: [],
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
      if (!r || r.hasProgress === false) return { none: true, followed: followed() }
      const version = JSON.stringify([r.id, r.rev, r.status, r.answer, preferences])
      if (version === arg.since) return { unchanged: true, version }
      return {
        sessionId: r.id,
        hostId: r.hostId,
        chat: chat(r),
        dashboard: dashboard(r),
        configured: true,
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
            .map((r) => summarizeRun(chat(r), dashboard(r)))
            .filter(Boolean),
        })),
        at: Date.now(),
      }
    case 'answer.send': {
      if (
        !r ||
        arg.questionId !== (r.qid || 'Q1') ||
        arg.askedAt !== date(r.asked || r.updated) ||
        r.status !== 0
      )
        return { result: 'closed' }
      const answer = arg.answer.words || r.options[arg.answer.choice?.charCodeAt(0) - 65]
      if (!answer) throw Error('Выбери вариант или напиши ответ')
      return ask('answer', r, answer)
    }
    case 'attachment.preview': {
      if (!r || !r.live) throw Error('Для просмотра нужен подключённый Mac')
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
        cards: data.runs.filter((r) => r.hostId === m.id).length,
        lastSeenAt: now,
        note: null,
        environment: null,
      }))
      return {
        ...composeBoard(data.runs.map(asCard), settings, filters, hosts, now, arg.archiveLimit || 50),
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
      if (!item) throw Error('Диалог закрыт')
      return {
        card: asCard(item),
        children: [],
        texts: { firstPrompt: item.prompt || null, lastPrompt: null, lastReply: item.note || null },
      }
    }
    case 'tasks.action': {
      const item = data.runs.find((x) => x.id === arg.id)
      if (item && arg.action === 'open') return ask('open', item)
      return { ok: false, message: 'Действие недоступно на этом Маке' }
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
      throw Error('Это действие пока недоступно в Cove')
  }
}
window.orca = {
  locale: 'ru-RU',
  plugin: { request, on },
  storage: { get: async (k) => stash.get(k), set: async (k, v) => stash.set(k, v) },
  settings: {
    get: async (k) => (k ? preferences[k] : preferences),
    set: async (k, v) => {
      preferences[k] = v
      emit('settings', { key: k, value: v })
    },
    onDidChange: (fn) => on('settings', fn),
  },
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !e.defaultPrevented && document.activeElement?.tagName !== 'TEXTAREA')
    post({ op: 'escape' })
})
post({ op: 'ready' })
