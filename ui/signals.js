// Use the original panel reducer so the small ring and the open panel agree.
function runSignal(p = activeMac()) {
  const c = current()
  if (!c || p?.host !== c.hostId || c.local) return { state: 'empty', text: tr("Нет активного плана") }
  if (p?.offline) return { state: 'empty', text: tr("Нет связи") }
  // A new turn can be running before its first plan arrives. The last
  // completed report stays accessible in the panel, without a stale check.
  const prior = c.live && c.status === 1 && (c.progressStatus === 3 || c.progressClockEnd)
  const hasPlan = !prior && (c.hasProgress ?? Boolean(c.tickets?.length))
  let summary
  if (hasPlan)
    try {
      summary = runMetrics.dashboard(c)
    } catch {}
  const pct = summary?.progress?.segments?.length ? summary.progress.percent : null
  const value = pct === null ? '' : pct + '%'
  const questions = progressQuestions(c).length +
    workersOf(c).reduce((sum, worker) => sum + progressQuestions(worker).length, 0)
  const ask = c.status === 0 || !!c.permission
  const stuck = summary?.stuck?.length > 0
  const done = !!summary?.run?.finished || pct === 100 || (!hasPlan && c.status === 3)
  const state = ask
    ? 'ask'
    : c.failed || stuck
      ? 'error'
      : done
        ? 'check'
        : (hasPlan && c.progressStatus === 1) || c.status === 1
          ? 'busy'
          : hasPlan
            ? 'paused'
            : 'empty'
  const word = {
    ask: tr("Ждёт ответа"),
    error: c.failed ? tr("Ошибка") : tr("Застряло"),
    check: tr("Готово"),
    busy: tr("В работе"),
    paused: tr("Приостановлено"),
    empty: tr("Нет активного плана"),
  }[state]
  const text = [value, word, questions ? tr("Вопросы · {0}", questions) : '', ask && stuck ? tr("Застряло") : '']
    .filter(Boolean).join(' · ')
  return { state, pct, value, text, stuck, questions }
}
// Review is a board lane. Keep the completed chat and its progress intact.
function taskLane(c) {
  return c.completedTurn && unreadResult(c, hostOf(c)) ? 2 : c.status
}
function taskSignal() {
  const total = [0, 0, 0, 0]
  for (const c of chats())
    if (!c.local && !c.parent && !hostOf(c)?.offline) {
      const lane = c.failed
        ? 3
        : c.permission || workersOf(c).some((m) => m.status === 0 || m.permission)
          ? 0
          : taskLane(c)
      if (lane < 3 || c.failed) total[lane]++
    }
  const words = [tr("Ждут ответа"), tr("В работе"), tr("К проверке"), tr("Ошибки")]
  const text = words
    .map((w, i) => (total[i] ? w + ' · ' + total[i] : ''))
    .filter(Boolean)
    .join(', ')
  return { total, text: text || tr("Активных задач нет") }
}
function simulatorSignal(p) {
  if (!p || p.offline) return { amount: null, text: tr("Нет связи") }
  const list = s.live ? p.snapshot?.simulators : demoDevices[macs().indexOf(p)]
  const amount = Array.isArray(list) ? list.length : null
  return {
    amount,
    text:
      s.panel === 'myness' && s.preview
        ? tr("Смотрю экран")
        : amount === null
          ? tr("Доступ к устройствам выключен")
          : amount
            ? tr("Активных симуляторов · ") + amount
            : tr("Нет открытых симуляторов"),
  }
}
const signalHint = (k, p = activeMac()) =>
  k === 'tasks'
    ? taskSignal().text
    : k === 'progress'
      ? runSignal(p).text
      : k === 'myness'
        ? simulatorSignal(p).text
        : ''
const signalTitle = (k, p = activeMac()) =>
  [pluginTitle(k, p), signalHint(k, p)].filter(Boolean).join('. ')
function runGlyph(svg, p) {
  const { state, pct, questions } = runSignal(p)
  const alert = state === 'ask' || state === 'error'
  const color =
    state === 'ask' ? 'var(--amber)' : alert ? '#f05755' : state === 'check' ? '#22bd84' : '#347dfa'
  const part = Math.max(0, Math.min(pct ?? (state === 'busy' ? 32 : 0), 100))
  const center = alert
    ? '<path d="M12 8.5v4.2m0 3v.1"/>'
    : state === 'check'
      ? '<path class="resolved" pathLength="1" d="m8 12.5 2.7 2.6 5.5-6"/>'
      : '<circle class="run-tip" cx="12" cy="12" r="2.35" fill="currentColor" stroke="none"/>'
  // Only the inner arc shows measured progress. Keep the outside orbit alive even before a plan exists.
  const glyph = svg(
    'live-progress state-' + state,
    `
    <g class="run-orbit" stroke-width="2.75">
      <path d="M20.9 14.8a9.35 9.35 0 0 1-17.8.1" stroke="#347dfa"/>
      <path d="M3.1 9.3A9.35 9.35 0 0 1 17.6 4.5" stroke="#42c6ef"/>
      <circle cx="20.5" cy="8" r="1.85" stroke="none" fill="#347dfa"/>
    </g>
    <g stroke="${color}" stroke-width="2.45">
      ${part > 0 && state !== 'check' && !alert ? `<g class="${pct == null ? 'indeterminate' : ''}"><circle cx="12" cy="12" r="5.6" transform="rotate(-90 12 12)" pathLength="100" stroke-dasharray="${part} 100"/></g>` : ''}
      ${center}
    </g>`,
  )
  return questions ? `<span class="progress-glyph">${glyph}${questionBadge(questions)}</span>` : glyph
}
function questionBadge(n) {
  return `<span class="decision-count" data-count="${n}" aria-hidden="true">${n > 99 ? '99+' : n}</span>`
}
function boardGlyph(svg) {
  const {
    total: [ask, busy, , err],
  } = taskSignal()
  const tone = err ? '#f05755' : 'var(--amber)'
  return svg(
    'live-tasks' + (busy ? ' working' : ''),
    `
    <g class="paper-back" stroke-width="2.7">
      <path d="M4.6 16.8 2.7 7.6Q2 4.3 5.5 3.8l8.4-1.6q2.2-.4 3.4 1.7" stroke="#ffae4d"/>
    </g>
    <path d="m20.6 14.7-.4 3.8q-.3 3.25-3.7 2.95l-7.9-.83q-3.1-.4-2.75-3.65l.8-7.4q.35-3.05 3.55-2.8l5.5.58" stroke="#ff7251" stroke-width="2.75"/>
    <path class="paper-sign" d="m10.3 13 3.1 3.15L21.9 6.8" pathLength="1" stroke-width="2.8"/>
    ${ask || err ? `<circle cx="20.3" cy="18.9" r="3.6" fill="${tone}" stroke="var(--background)" stroke-width="1.55"/>` : ''}`,
  )
}
const motionOptions = {
  get signature(){return tr("Фирменная")},
  get float(){return tr("Парение")},
  get pulse(){return tr("Пульс")},
  get spin(){return tr("Орбита")},
  get none(){return tr("Без движения")},
}
function iconMotion() {
  return Object.hasOwn(motionOptions, s.motion) ? s.motion : 'signature'
}
function motionMenu() {
  return Object.entries(motionOptions)
    .map(([id, name]) =>
      act(
        'motion:' + id,
        '<span class="grow">' + esc(name) + '</span>' + (iconMotion() === id ? icon('check', 14) : ''),
        'line',
      ),
    )
    .join('')
}
function taskCounters() {
  const {
    total: [ask, busy, review, err],
    text,
  } = taskSignal()
  const status = err
    ? err + tr(" с ошибкой")
    : ask
      ? ask + ' ' + (ask % 10 === 1 && ask % 100 !== 11 ? tr("ждёт") : tr("ждут"))
      : busy
        ? busy + tr(" в работе")
        : review
          ? review + tr(" проверить")
          : ''
  return status
    ? `<span class="task-status" title="${esc(text)}">${busy ? '<i></i>' : ''}${esc(status)}</span>`
    : ''
}
function signalTail(k, p = activeMac()) {
  if (k === 'tasks') return taskCounters()
  if (k === 'progress') {
    const v = runSignal(p)
    return v.value ? `<span class="glance state-${v.state}">${v.value}</span>` : ''
  }
  if (k === 'myness' && !s.preview) {
    const { amount } = simulatorSignal(p)
    return amount ? badge(amount, k) : ''
  }
  return ''
}
function panelButton() {
  const v = runSignal()
  const text = tr("Плагины") + ((!s.panel || v.questions) && v.state !== 'empty' ? tr(". Прогресс · ") + v.text : '')
  const pip =
    s.panel !== 'progress' && ['ask', 'busy', 'error'].includes(v.state)
      ? `<i class="panel-light state-${v.state}"></i>`
      : ''
  return act(
    'menu:plugins',
    icon('panels-top-left', 18) + (v.questions && s.panel !== 'progress' ? questionBadge(v.questions) : pip),
    'btn plugin-trigger' + (s.panel ? ' lit' : ''),
    text,
  )
}
// A focused editor deliberately skips the full draw during a poll. Refresh
// the counters without moving the caret, scrolling or dismissing the keyboard.
function refreshProgressControls() {
  const trigger = $('.plugin-trigger')
  if (trigger) uiTree.replace(trigger, panelButton())
  for (const place of ['left', 'top', 'bottom', 'right']) {
    const node = place === 'left' ? $('.rail') : $('.shelf-' + place)
    if (node?.querySelector('[data-a="toggle:progress"]'))
      uiTree.replace(node, place === 'left' ? focusRail() : shelf(place))
  }
  const header = $('.panel-top')
  if (header && s.panel === 'progress') uiTree.replace(header, panelHead(getLayout()))
}
