import { reduceProgress } from '../vendor/progress/src/shared/dashboard.ts'
const uiLabel = (ru, en) => globalThis.document?.documentElement?.lang === 'en' ? en : ru
const date = (n) => new Date(n).toISOString()
export function dashboard(r, preferences = {}) {
  if (r.hasProgress === false) return reduceProgress({ events: [], issues: [] }, new Date()).dashboard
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
    itemLabel: uiLabel('Шаг', 'Step'),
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
  for (const entry of r.results || []) push('deliverable.add', r.updated, entry)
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
  if (r.status === 3) push('run.finish', r.updated, { outcome: r.note || uiLabel('Готово', 'Done') })
  return reduceProgress({ events, issues: [] }, new Date()).dashboard
}
