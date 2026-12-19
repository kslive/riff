import { ticketTimeline } from '../vendor/progress/src/shared/ticket-story.ts'

// Active time excludes blocked intervals. Parallel intervals count once for
// the run clock, independently for each step. An imported "done" has no clock.
function spans(ticket, now) {
  now = Math.min(now, ticket.clockEnd ?? now)
  return ticketTimeline(ticket, now)
    .filter((step) => step.status === 'working' && step.minutes > 0)
    .map((step) => [Date.parse(step.at), step.until ? Date.parse(step.until) : now])
}
export function elapsed(ticket, now) {
  return spans(ticket, now).reduce((sum, [a, b]) => sum + (b - a) / 60000, 0)
}
export function activeTime(tickets, now) {
  const ranges = tickets.flatMap((t) => spans(t, now)).sort((a, b) => a[0] - b[0])
  let end = 0
  let ms = 0
  for (const [a, b] of ranges) {
    ms += Math.max(0, b - Math.max(end, a))
    end = Math.max(end, b)
  }
  return ms / 60000
}

// Estimates include time already spent. An exhausted forecast needs a
// revision, not a zero-minute ETA. Never present parallel effort as a deadline.
export function forecast(tickets, now) {
  const pending = tickets.filter((t) => t.status !== 'done' && t.status !== 'skipped')
  const parallel = pending.filter((t) => t.status === 'working').length > 1
  const blocked = pending.some((t) => t.status === 'blocked')
  let left = 0
  for (const t of pending) {
    if (!(t.estimateMin > 0)) return { missing: true }
    const spent = elapsed(t, now)
    if (spent >= t.estimateMin) return { expired: true }
    const reported = (t.progress?.percent ?? 0) / 100
    left += Math.min(t.estimateMin - spent, t.estimateMin * (1 - reported))
  }
  return { left: Math.ceil(left), parallel, blocked }
}

export function projectTiming(d, run) {
  if (run.live && run.status !== 1 && run.updated > 0) {
    for (const t of d.tickets) if (t.status === 'working') t.clockEnd = run.updated
  }
  const counted = d.tickets.filter((t) => t.status !== 'skipped')
  const p = d.progress
  if (counted.length && counted.some((t) => !(t.estimateMin > 0))) {
    // Equal shares until all weights are known. Do not invent minutes.
    const allDone = counted.every((t) => t.status === 'done')
    const credit = counted.reduce((v, t) => v + (t.status === 'done' ? 100 : t.progress?.percent ?? 0), 0)
    p.percent = allDone ? 100 : Math.min(99, Math.round(credit / counted.length))
    p.totalMin = p.doneMin = 0
    for (const s of p.segments) s.estimateMin = 0
    d.stuck = d.stuck.filter((v) => v.kind !== 'overdue' || v.estimateMin > 0)
  }
  if (p.tookMin !== undefined) p.tookMin = activeTime(d.tickets, Date.now()) || undefined
  return d
}
