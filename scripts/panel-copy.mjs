// Adapt upstream copy at build time. Keep provider transcripts, plugin data,
// the window.orca compatibility API and the pinned upstream tree untouched.
import { readFileSync } from 'node:fs'

function replace(source, pattern, replacement) {
  if (!pattern.test(source)) throw Error('Review bundled panel text after upstream update: ' + pattern)
  return source.replace(pattern, () => replacement)
}
export function localPanel(path) {
  let code = readFileSync(path, 'utf8')
  // A workspace-sized board has room for empty lanes too. Keep explicit
  // folds and let upstream fitLanes prioritise actual work in a narrow pane.
  if (path.endsWith('/tasks/src/panel/render.ts')) {
    code = replace(
      code,
      /return isHistoryLane\(lane\) \|\| laneCount\(board, lane\) === 0/,
      'return false',
    )
    code = replace(
      code,
      /if \(!laneCollapsed\(board, lane, byRule\)\) add\(index\)/,
      'if (laneCount(board, lane) > 0) add(index)',
    )
  }
  // Route every published result through the panel's own current reply.
  // Its saved navigation state can lag a click in All Macs by a second.
  if (path.endsWith('/progress/src/view/main.ts')) {
    code = replace(
      code,
      /const drafts = new Map<string, string>\(\)/,
      "import { progressDrafts as drafts } from '../../../../ui/panel-runtime.js'",
    )
    code = replace(
      code,
      /if \(data\.act === 'open-file' && data\.source !== undefined && current\.hostId\) \{[\s\S]*?\n      \}/,
      '',
    )
  }
  if (path.endsWith('/progress/src/view/render.ts')) {
    // Only the adapter carries Riff's timing policy. Keep the upstream
    // renderer pinned and fail the build if a replacement no longer fits.
    code = "import { forecast, elapsed } from '../../../../ui/progress-timing.js'\n" + code
    code = "import { hostStrip } from '../../../../ui/progress-observations.js'\n" + code
    // Keep decisions in Progress even when the coordinator has no plan.
    // The pinned panel already knows how to open a child's own run.
    code = replace(
      code,
      /function emptyNoRun\(model: Model, reply: DashboardOk\): Part\[\] \{\n  return \[\n    \.\.\.headParts\(model, reply\),/,
      `function workerQuestions(reply) {
  const list = reply.workerDecisions
  if (!list?.length) return []
  const label = language() === 'ru' ? 'Вопросы субагентов' : 'Subagent questions'
  const heading = groupHeader(label, { count: list.reduce((n, r) => n + r.count, 0), countTone: 'warning' })
  return [sec('worker-questions', heading + list.map(r => keyed('child:' + r.session, row({
    icon: P('question', 'accent'), name: r.title, line: r.provider, val: String(r.count),
    act: { act: 'open-run', session: r.session, host: r.host }
  }))).join(''), 'attn')]
}
function emptyNoRun(model: Model, reply: DashboardOk): Part[] {
  return [
    ...headParts(model, reply),
    ...workerQuestions(reply),`,
    )
    code = replace(code, /  parts\.push\(sec\('tickets', ticketsSection\(model, d, liveness\)\)\)/,
      "  parts.push(...workerQuestions(reply))\n  parts.push(sec('tickets', ticketsSection(model, d, liveness)))")
    code = replace(code, /  return html \+ \(rows\.length \? \x60<div class="hero-status">/,
      "  return html + hostStrip(d, now, language() === 'ru', esc) + (rows.length ? \x60<div class=\"hero-status\">")
    // A settled plan can have only skipped tickets. No denominator remains.
    code = replace(
      code,
      /tr\('\{0\} из \{1\}', run\.ticketsDone, run\.ticketsTotal\)/,
      "run.allSkipped ? (language() === 'ru' ? 'Все шаги пропущены' : 'All steps skipped') : tr('{0} из {1}', run.ticketsDone, run.ticketsTotal)",
    )
    code = replace(
      code,
      /barHtml: ring\(run\.percent, 'mini'\),\s*val: formatPercentRu\(run\.percent\),/,
      "barHtml: run.allSkipped ? undefined : ring(run.percent, 'mini'),\n      val: run.allSkipped ? undefined : formatPercentRu(run.percent),",
    )
    code = replace(
      code,
      /    let stats = count\n[\s\S]*?\n    }\n    html \+= `<div class="hero-progress/,
      `    const { left, work, parallel, blocked, missing, expired } = forecast(counted, now)
    const ru = language() === 'ru'
    const review = missing ? (ru ? 'нужна оценка' : 'estimate needed')
      : expired ? (ru ? 'обновить оценку' : 'estimate overdue') : ''
    const effort = parallel && work ? '~' + formatMinutesRu(work) + (ru ? ' работы' : ' of work') : ''
    const duration = p.tookMin !== undefined ? tr('ушло {0}', formatMinutesRu(p.tookMin))
      : !left ? '' : review ? (ru ? 'по части шагов ~' : 'estimated steps ~') + formatMinutesRu(left)
      : blocked ? (ru ? 'без ожидания ~' : 'excluding waits ~') + formatMinutesRu(left)
      : tr('осталось ~{0}', formatMinutesRu(left))
    const detail = joinDots([effort, review])
    const stats = joinDots([count, duration, detail])
    const tip = joinDots([stats, p.totalMin > 0 && tr('оценка {0}', formatMinutesRu(p.totalMin))])
    html += \`<div class="hero-progress`,
    )
    code = replace(code, /if \(p.totalMin > 0\) html \+= meter/, 'if (p.segments.length) html += meter')
    code = replace(
      code,
      /        const ticket = d.tickets.find\(\(entry\) => entry.id === segment.id\)[\s\S]*?\n        return `<i class="work"[^\n]+/,
      '        return `<i class="work"${data({ flex })}><b${data({ w: Math.round((segment.reported ?? 0) * 1000) / 10 })}></b></i>`',
    )
    code = replace(
      code,
      /function workedMin\(ticket: Ticket, now: number\): number \{[\s\S]*?\n\}/,
      `const workedMin = elapsed
function ticketClock(ticket: Ticket, spent: number) {
  const measured = spent > 0 ? formatMinutesRu(spent) : tr('0 мин')
  if (ticket.status === 'done' || ticket.status === 'skipped') return spent > 0 ? measured : ''
  if (!(ticket.estimateMin > 0)) return spent > 0 ? measured : (language() === 'ru' ? 'Нет оценки' : 'No estimate')
  return tr('{0} из {1}', measured, formatMinutesRu(ticket.estimateMin))
}`,
    )
    code = replace(
      code,
      /      const over = worked - ticket\.estimateMin >= 1\n      const time = [^\n]+/,
      '      const over = ticket.estimateMin > 0 && worked >= ticket.estimateMin\n      const time = ticketClock(ticket, worked)',
    )
    code = replace(
      code,
      /  const over = worked - ticket\.estimateMin >= 1\n[\s\S]*?\n  const barHtml = [^\n]+/,
      `  const barHtml = ticket.status === 'working' && !stuck && progress?.percent !== undefined ? bar(progress.percent, 'accent') : undefined
  const estimate = isFinished(ticket) ? '' : ticket.estimateMin > 0 ? '~' + formatMinutesRu(ticket.estimateMin) : '—'`,
    )
    code = replace(code, /val: percent \?\? formatMinutesRu\(ticket.estimateMin\)/, 'val: percent ?? estimate')
    code = replace(code, /  const estimate = finished\.reduce[^\n]+\n/, '')
    code = replace(code, /\$\{\n    estimate \? `<span class="val muted">[^\n]+\n  \}/, '')
    code = replace(code, /\n    now\n  \)\n  const stuck = d\.stuck\.find/, '\n    Math.min(now, ticket.clockEnd ?? now)\n  )\n  const stuck = d.stuck.find')
    code = replace(code, /const over = story.workedMin - ticket.estimateMin >= 1/, 'const over = !isFinished(ticket) && ticket.estimateMin > 0 && story.workedMin >= ticket.estimateMin')
    code = replace(code, /  const time = tr\('\{0\} из \{1\}', story.workedMin[^\n]+/, '  const time = ticketClock(ticket, story.workedMin)')
    code = replace(code, /tr\('\{0\} — отработано \{1\} при оценке \{2\}'[^\n]*?formatMinutesRu\(ticket.estimateMin\)\)/, 'joinDots([ticket.title, time])')
    code = replace(code, /  else if \(story.workedMin >= 1 \|\| ticket.status === 'done'\) \{[\s\S]*?\n  \}/, '')
    // Collapse only the meter for long plans. Time must remain visible
    // without hovering, even when the panel is narrow or touch-only.
    const maxSegments = 32
    code = replace(
      code,
      /const segments = d\.progress\.segments\n/,
      `const segments = d.progress.segments.length > ${maxSegments}
        ? \`<i data-flex="1"><b\${data({ w: d.progress.percent })}></b></i>\`
        : d.progress.segments
`,
    )
    code = replace(
      code,
      /<span class="hero-stats">\$\{esc\(stats\)\}<\/span>/,
      `<span class="hero-stats">\${esc(joinDots([count, duration]))}\${detail ? \`<span class="hero-detail">\${esc(detail)}</span>\` : ''}</span>`,
    )
    code = replace(code, /  if \(isImage\(attachment\) \|\| textFormat\(path\)\) return [^\n]+\n/, '')
    // A snapshot is not the path on the user's Mac. Saving the original is
    // available from the tab's own toolbar on both local and remote hosts.
    code = replace(
      code,
      /\$\{path && !remote \? iconBtn\('folder', tr\('Показать в Finder'\)[^\n]*?: ''\}/,
      '',
    )
    code = replace(
      code,
      /html: `\$\{hello\(tr\('В этом чате пока нет прогона'[\s\S]*?reply\.file\)\n/,
      String.raw`html: hello(
        language() === 'ru' ? 'План пока не создан' : 'No plan yet',
        language() === 'ru' ? 'Здесь появятся шаги, вопросы и результаты этой задачи.' : 'Steps, questions and results for this task will appear here.'
      )
    },
    foot(reply.chat?.workspaceName || '')
`,
    )
    code = replace(
      code,
      /<p class="note">\$\{tr\('Каждый новый чат получает инструменты Progress[\s\S]*?orca-progress<\/span>\.<\/p>/,
      `<p class="note">\${language() === 'ru' ? 'Попроси агента вести прогресс. Когда он составит план, здесь появятся шаги, вопросы и результаты.' : 'Ask the agent to track progress. Once it creates a plan, steps, questions and results appear here.'}</p>`,
    )
  }
  if (path.endsWith('/render.ts')) {
    code = replace(
      code,
      /<p class="note">\$\{tr\('Пока (?:виден только этот Мак|на доске только этот Мак)[^\n]*?<\/p>/,
      `<p class="note">\${language() === 'ru' ? 'Другой Мак можно подключить через «+» рядом с «Маки».' : 'Use + next to Macs to connect another Mac.'}</p>`,
    )
  }
  return { contents: code.replace(/\bOrca\b/g, 'Riff'), loader: 'ts' }
}
export const panelCopy = {
  name: 'panel-copy',
  setup(build) {
    build.onLoad(
      {
        filter:
          /\/vendor\/(progress|tasks)\/src\/(view|panel|shared)\/(locale-panel|render|i18n|translations|whats-new|main)\.ts$/,
      },
      ({ path }) => localPanel(path),
    )
  },
}
