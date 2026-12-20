// Terminal control lives with the client that opened the PTY. Provider events
// are read-only and never carry a system PID, arguments or launch environment.
function chatJobs(c) {
  const rows = (c?.activeCommands || []).map((job) => ({ ...job, provider: c.provider }))
  for (const t of ls.sessions.values()) {
    if (
      !t.job ||
      !c ||
      t.chatId !== c.id ||
      t.p.host !== c.hostId ||
      t.closed ||
      t.ending ||
      t.p.offline
    )
      continue
    rows.push({
      id: t.job.key,
      started: t.job.started,
      checked: t.jobChecked,
      title: t.profile.offer
        ? t.profile.label
        : t.profile.id === 'shell'
          ? tr("Терминал")
          : t.profile.label,
      sid: t.sid,
    })
  }
  return rows
}
function jobElapsed(started) {
  const secs = Math.max(0, Math.floor((Date.now() - started) / 1000))
  const pair = (v) => String(v).padStart(2, '0')
  return secs < 3600
    ? Math.floor(secs / 60) + ':' + pair(secs % 60)
    : Math.floor(secs / 3600) + ':' + pair(Math.floor(secs / 60) % 60) + ':' + pair(secs % 60)
}
function jobSummary(n) {
  const end = n % 10
  const many = n % 100 >= 11 && n % 100 <= 14
  return (
    n +
    ' ' +
    (!many && end === 1
      ? tr("фоновая команда")
      : !many && end > 1 && end < 5
        ? tr("фоновые команды")
        : tr("фоновых команд"))
  )
}
// Short tool calls belong in the activity log. Age each command separately so
// a burst cannot show the dock or change the count beside a long-running job.
const jobDelay = 1500
function backgroundJobs(dock, c) {
  const jobs = chatJobs(c)
  if (!jobs.length) {
    dock.__jobPending = false
    dock.__jobTimes = null
    return jobs
  }
  const previous = dock.__jobChat === c.id ? dock.__jobTimes : null
  const times = new Map()
  const now = performance.now()
  const wall = Date.now()
  const visible = jobs.filter((job) => {
    // Account for work already running on entry. Keep time locally afterwards,
    // even if the device clock changes or the Mac's clock is ahead.
    const key = job.sid ? 'terminal-' + job.sid + '-' + job.id : job.id
    const since = previous?.get(key) ?? now - Math.max(0, wall - (job.started || wall))
    times.set(key, since)
    // A terminal process can exit between inspections. A clock tick alone
    // must not promote the previous observation to a background job.
    return (job.checked ?? now) - since >= jobDelay
  })
  dock.__jobChat = c.id
  dock.__jobTimes = times
  dock.__jobPending = visible.length < jobs.length
  return visible
}
function jobDock(c, jobs) {
  if (!jobs.length) return ''
  return `<details data-keep="jobs-${esc(c.id)}" class="job-list">
    <summary>${icon('square-terminal', 14)}<span>${jobSummary(jobs.length)}</span>${icon('chevron-up', 13)}</summary>
    <div class="job-pop" aria-label="${tr("Выполняющиеся команды")}">
      ${jobs
        .map(
          (j) => `<div class="job-row" data-keep="job-${esc(c.id)}-${esc(j.id)}">
        <i></i>${j.sid ? act('job-open:' + j.sid, esc(j.title) + icon('arrow-up-right', 13), 'job-title', tr("Открыть в терминале")) : `<div class="job-title">${commandRow(j.title, j.id, 'job-' + esc(c.id) + '-' + j.id)}</div>`}
        ${j.provider ? hint(j.provider) : ''}<time data-started="${Number(j.started) || Date.now()}">${jobElapsed(j.started)}</time>
        ${j.sid ? btn('job-interrupt:' + j.sid + ':' + j.id, 'square', tr("Прервать команду в терминале · Ctrl+C"), 'job-interrupt', 12) : ''}</div>`,
        )
        .join('')}
    </div>
  </details>`
}
function updateJobs(c) {
  if (!c || c !== current() || s.assistant || s.terminal) return
  const dock = $('#jobs')
  if (!dock) return
  const html = jobDock(c, backgroundJobs(dock, c))
  const view = !!html !== !!dock.firstElementChild ? $('.transcript') : null
  const follow = view && endDistance(view) <= 3 && window.getSelection()?.isCollapsed
  uiTree.patch(dock, html)
  if (follow) view.scrollTop = view.scrollHeight
}
function inspectJob(t, interrupt) {
  return rpc(t.p, {
    type: 'terminal',
    profile: t.profile.id,
    login: t.profile.login,
    chat: t.remote,
    offer: t.profile.offer,
    inspect: true,
    interrupt,
  })
}
function setTerminalJob(t, job) {
  t.job = job
  t.jobChecked = performance.now()
  t.jobMissed = false
}
async function checkJobs() {
  if (document.hidden || s.assistant || s.terminal || !$('#jobs')) return
  const c = current()
  for (const t of ls.sessions.values()) {
    if (
      !c ||
      !t.live ||
      t.chatId !== c.id ||
      t.p.host !== c.hostId ||
      !t.opened ||
      t.p.offline ||
      t.closed ||
      t.ending ||
      t.inspecting
    )
      continue
    t.inspecting = true
    const previous = t.job
    try {
      const { job, closed } = await inspectJob(t)
      if (t.closed || t.ending || t === s.terminal || t.job !== previous) continue
      setTerminalJob(t, closed ? null : job)
      if (closed) t.closed = true
    } catch {
      // One missed inspection is not evidence that the process exited.
      if (!previous || t.job !== previous || t === s.terminal) continue
      if (!t.jobMissed) {
        t.jobMissed = true
        continue
      }
      setTerminalJob(t, null)
    } finally {
      t.inspecting = false
    }
    if (c.id === s.id && (t.job?.key !== previous?.key || $('#jobs')?.__jobPending))
      updateJobs(current())
  }
}
function tickJobs() {
  if (document.hidden) return
  // Use the existing clock and the current chat, never a delayed copy of a job.
  if ($('#jobs')?.__jobPending) updateJobs(current())
  for (const text of $$('.job-list[open] time'))
    text.textContent = jobElapsed(Number(text.dataset.started))
  if (ls.sessions.size) checkJobs()
}
async function jobAction(a) {
  const [k, sid, key] = a.split(':')
  const c = current()
  const t = [...ls.sessions.values()].find(
    (t) => String(t.sid) === sid && t.chatId === c?.id && t.p.host === c.hostId,
  )
  if (!t || t.closed || t.ending || !t.live || !t.job) return
  if (k === 'job-open') {
    openTerminal(t.p, t.profile, c)
    draw()
    return
  }
  if (!key || key !== t.job.key || t.interrupting) return
  t.interrupting = true
  try {
    await inspectJob(t, key)
    await checkJobs()
  } catch (e) {
    toast(e.message)
  } finally {
    t.interrupting = false
  }
}
