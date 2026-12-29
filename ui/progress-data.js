import { reduceProgress } from '../vendor/progress/src/shared/dashboard.ts'
import { projectTiming } from './progress-timing.js'
const inEnglish = () => globalThis.document?.documentElement?.lang === 'en'
const uiLabel = (ru, en) => (inEnglish() ? en : ru)
const date = (n) => new Date(n).toISOString()
// Translate only the host's synthetic pause. User-authored notes stay verbatim.
function progressEvent(event) {
  const out = { ...event, v: 1, ts: date(event.at) }
  if (event.interruption && inEnglish()) {
    const text =
      event.interruption === 'cyberPolicy'
        ? 'Paused · Codex safety review'
        : event.interruption === 'workspaceRouting'
          ? 'Paused · Codex workspace unreachable'
          : event.interruption === 'stopped'
            ? 'Paused · request stopped'
            : event.interruption === 'usageLimit'
              ? 'Paused · usage limit reached'
              : /^kimi\.[a-z0-9._-]{1,48}$/.test(event.interruption)
                ? 'Paused · Kimi · ' + event.interruption.slice(5)
                : 'Paused · incomplete turn'
    if (event.type === 'ticket.update') out.note = text
    if (event.type === 'ticker.set') out.text = text
  }
  return out
}
export function dashboard(r, preferences = {}) {
  if (r.hasProgress === false) return reduceProgress({ events: [], issues: [] }, new Date()).dashboard
  if (r.events?.[0]?.type === 'run.start') {
    // Pre-estimate Riff runs with only the old default are ambiguous.
    // Keep source events and subsequent explicit corrections intact.
    const unconfirmed = r.events[0].estimates !== 'explicit' &&
      !r.remote?.startsWith('chat-in-orca-') &&
      r.events.filter((e) => e.type === 'ticket.add' && !e.explicit).every((e) => e.estimateMin === 15)
    // Older hosts send operation receipts in both live and archived events.
    // Filter after page stitching, before activity counts and staleness checks.
    const visible = r.events.filter((e) => e.type !== 'activity.add' || e.host !== true)
    const now = new Date()
    const { dashboard: d, validUntil } = reduceProgress(
      {
        events: visible.map((event, i) => ({
          line: i + 1,
          event: progressEvent(unconfirmed && event.type === 'ticket.add' && !event.explicit
            ? { ...event, estimateMin: 0 }
            : event),
        })),
        issues: [],
      },
      now,
    )
    d.validUntil = validUntil
    if (r.hostProgress || r.skills || r.offline || r.permission) {
      d.riff = {
        progress: r.hostProgress, skills: r.skills, offline: r.offline, permission: r.permission,
        lastReport: r.events.findLast((e) => e.type === 'ticker.set')?.at || 0,
        paused: r.progressStatus === 2 || !!r.progressClockEnd,
      }
      const until = (r.hostProgress?.at || 0) + 60000
      if (until > +now) d.validUntil = Math.min(d.validUntil ?? Infinity, until)
    }
    // An imported plan can be intentionally parked with unfinished steps.
    // A quiet archive isn't a stalled worker. Keep genuine stalls visible.
    if (
      r.remote?.startsWith('chat-in-orca-') &&
      r.status === 3 &&
      r.progressStatus === 3 &&
      !d.run?.finished &&
      !d.questions.open.length &&
      !d.tickets.some((t) => t.status === 'working' || t.status === 'blocked')
    )
      d.stale = false
    return projectTiming(d, r, now.getTime())
  }
  r = { ...r, status: r.progressStatus ?? r.status }
  const events = []
  const push = (type, at, value) =>
    events.push({
      line: events.length + 1,
      event: { type, ts: date(at), v: 1, ...value },
    })
  push('run.start', r.began, {
    title: r.progressTitle || r.title,
    subtitle: r.subtitle,
    itemLabel: uiLabel('Шаг', 'Step'),
  })
  const known = r.tickets?.length
  const entries = known ? r.tickets : [{ title: r.title, status: r.status === 3 ? 'done' : 'working' }]
  entries.forEach((v, i) => {
    const id = 'T' + String(i + 1).padStart(2, '0')
    push('ticket.add', r.began, {
      id,
      title: v.title,
      estimateMin: v.minutes || 0,
    })
    if (v.status !== 'not_started') {
      push('ticket.update', v.at || r.began, {
        id,
        status: v.status,
        stage: v.stage,
        note: v.note,
      })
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
  for (const entry of r.results || []) push('deliverable.add', r.updated, entry)
  if (r.note)
    push(r.status === 3 ? 'activity.add' : 'ticker.set', r.updated, {
      id: 'A0',
      text: r.note,
    })
  if (r.question) {
    push('question.ask', r.asked || r.updated, {
      id: r.qid || 'Q1',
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
    if (r.answer) {
      const index = r.options.indexOf(r.answer)
      push('question.answer', r.updated, { id: r.qid || 'Q1',
        choice: index < 0 ? 'other' : String.fromCharCode(65 + index),
        words: index < 0 ? r.answer : undefined })
    }
  }
  if (r.status === 3)
    push('run.finish', r.updated, {
      outcome: r.note || uiLabel('Готово', 'Done'),
    })
  const now = new Date()
  const { dashboard: d, validUntil } = reduceProgress({ events, issues: [] }, now)
  d.validUntil = validUntil
  return projectTiming(d, r, now.getTime())
}
