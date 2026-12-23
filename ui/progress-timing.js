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

// Only steps running together are known to overlap. Count their longest
// remainder once for the clock and all their minutes for the workload.
// Keep future steps sequential until the agent starts them together.
export function forecast(tickets, now) {
  let work = 0
  let queued = 0
  let longest = 0
  let active = 0
  let blocked = false
  let missing = false
  let expired = false
  for (const t of tickets) {
    if (t.status === 'done' || t.status === 'skipped') continue
    if (t.status === 'blocked' || t.clockEnd) blocked = true
    if (!(t.estimateMin > 0)) {
      missing = true
      continue
    }
    const spent = elapsed(t, now)
    if (spent >= t.estimateMin) {
      expired = true
      continue
    }
    const remainingPercent = 100 - (t.progress?.percent ?? 0)
    const left = Math.min(t.estimateMin - spent, (t.estimateMin * remainingPercent) / 100)
    work += left
    if (t.status === 'working') {
      active++
      longest = Math.max(longest, left)
    } else queued += left
  }
  return {
    left: Math.ceil(queued + longest),
    work: Math.ceil(work),
    parallel: active > 1,
    blocked,
    missing,
    expired,
  }
}

// Only an explicit update for this ticket can reset its inactivity warning.
// The upstream reducer omits estimate-only edits and repeated stages from
// the ticket story. They still confirm work, without resetting elapsed time.
function reconcileWarnings(d, run, now) {
  const paused = run.progressClockEnd || run.progressStatus === 2 || run.progressStatus === 0
  if (paused) d.stale = false
  if (!d.stuck.length) return
  const touched = new Map()
  const interrupted = new Set()
  for (const e of run.events || []) {
    if (e.type !== 'ticket.update') continue
    touched.set(e.id, e.at)
    if (e.status) {
      if (e.interruption) interrupted.add(e.id)
      else interrupted.delete(e.id)
    }
  }
  d.stuck = d.stuck.filter((v) => {
    if (v.kind === 'blocked') return !interrupted.has(v.ticketId)
    if (v.kind !== 'overdue') return true
    if (paused || !(v.estimateMin > 0)) return false
    const at = touched.get(v.ticketId)
    if (!(at > Date.parse(v.since))) return true
    const due = at + v.estimateMin * 60000 + 1
    if (due > now) {
      d.validUntil = Math.min(d.validUntil, due)
      return false
    }
    v.since = new Date(at).toISOString()
    return true
  })
  d.headline = d.headline.filter((part) => part.tone !== 'danger')
  if (d.stuck.length) d.headline.push({ text: d.stuck.length + ' stuck', tone: 'danger' })
}

export function projectTiming(d, run, now = Date.now()) {
  reconcileWarnings(d, run, now)
  const clockEnd = run.progressClockEnd || (run.status !== 1 && run.updated)
  if (run.live && clockEnd > 0) {
    for (const t of d.tickets) if (t.status === 'working') t.clockEnd = clockEnd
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
  }
  if (p.tookMin !== undefined) p.tookMin = activeTime(d.tickets, now) || undefined
  return d
}
