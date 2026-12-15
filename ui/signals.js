// Use the original panel reducer so the small ring and the open panel agree.
function runSignal(p = activeMac()) {
  const c = current()
  if (!c || p?.host !== c.hostId || c.local) return { state: 'empty', text: 'Нет активного плана' }
  if (p?.offline) return { state: 'empty', text: 'Нет связи' }
  const hasPlan = c.hasProgress ?? Boolean(c.tickets?.length)
  let summary
  if (hasPlan)
    try {
      summary = runMetrics.dashboard(c)
    } catch {}
  const pct = summary?.progress?.totalMin ? summary.progress.percent : null
  const value = pct === null ? '' : pct + '%'
  const ask = c.status === 0 || !!c.permission
  const stuck = summary?.stuck?.length > 0
  const done = pct === 100 || (!hasPlan && c.status === 3)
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
    ask: 'Ждёт ответа',
    error: c.failed ? 'Ошибка' : 'Застряло',
    check: 'Готово',
    busy: 'В работе',
    paused: 'Приостановлено',
    empty: 'Нет активного плана',
  }[state]
  const text = [value, word, ...(ask && stuck ? ['Застряло'] : [])].filter(Boolean).join(' · ')
  return { state, pct, value, text, stuck }
}
function taskSignal() {
  const total = [0, 0, 0, 0]
  for (const c of chats())
    if (!c.local && !c.parent && !hostOf(c)?.offline) {
      const lane = c.failed
        ? 3
        : c.permission || workersOf(c).some((m) => m.status === 0 || m.permission)
          ? 0
          : c.status
      if (lane < 3 || c.failed) total[lane]++
    }
  const words = ['Ждут ответа', 'В работе', 'Проверить', 'Ошибки']
  const text = words
    .map((w, i) => (total[i] ? w + ' · ' + total[i] : ''))
    .filter(Boolean)
    .join(', ')
  return { total, text: text || 'Активных задач нет' }
}
function simulatorSignal(p) {
  if (!p || p.offline) return { amount: null, text: 'Нет связи' }
  const list = s.live ? p.snapshot?.simulators : demoDevices[macs().indexOf(p)]
  const amount = Array.isArray(list) ? list.length : null
  return {
    amount,
    text:
      s.panel === 'myness' && s.preview
        ? 'Смотрю экран'
        : amount === null
          ? 'Доступ к устройствам выключен'
          : amount
            ? 'Активных симуляторов · ' + amount
            : 'Нет открытых симуляторов',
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
  const { state, pct, stuck } = runSignal(p)
  const part = pct ?? (state === 'busy' ? 25 : 0)
  const r = 9.4,
    angle = (2 * Math.PI * part) / 100 - Math.PI / 2
  const dx = (12 + Math.cos(angle) * r).toFixed(2),
    dy = (12 + Math.sin(angle) * r).toFixed(2)
  const alert = state === 'ask' || state === 'error' || stuck
  const accent = state === 'ask' ? 'var(--amber)' : alert ? '#dd484e' : 'currentColor'
  const arc =
    part > 0
      ? `<circle cx="12" cy="12" r="${r}" transform="rotate(-90 12 12)" stroke-width="2.5" pathLength="100" stroke-dasharray="${part} 100"/>`
      : ''
  const tip =
    alert || state === 'busy'
      ? `<circle class="run-tip" cx="${dx}" cy="${dy}" r="${alert ? 3.5 : 2.7}" fill="${accent}" stroke="var(--background)" stroke-width="1.45"/>`
      : ''
  const center =
    state === 'check'
      ? '<path class="resolved" pathLength="1" d="M7.9 12.5 10.65 15.15 16.4 9" stroke-width="2.25"/>'
      : ''
  return svg(
    'live-progress state-' + state,
    `<circle cx="12" cy="12" r="${r}" stroke-width="2.4" opacity=".19"/><g class="${pct == null && state === 'busy' ? 'indeterminate' : ''}">${arc}${tip}</g>${center}`,
  )
}
function boardGlyph(svg) {
  const {
    total: [ask, busy, review, err],
  } = taskSignal()
  const tone = err ? '#e65353' : ask ? 'var(--amber)' : 'currentColor'
  const live = ask || busy || review || err
  return svg(
    'live-tasks' + (busy ? ' working' : ''),
    `<g stroke-width="1.9"><path class="paper-back" d="M3 9.5V6A3 3 0 0 1 6 3H15"/><rect x="7" y="7" rx="3.1" width="14" height="14"/><path d="M3 13v1.5" opacity=".5"/><path class="paper-sign" d="${live ? 'M10.8 12H17.2M10.8 16H15' : 'm10.5 14 2.4 2.4 4.6-5'}" stroke-width="1.8"/></g>${ask || err ? `<circle cx="20" cy="5.6" r="3.65" fill="${tone}" stroke="var(--sidebar)" stroke-width="1.55"/>` : ''}`,
  )
}
function taskCounters() {
  const {
    total: [ask, busy, review, err],
    text,
  } = taskSignal()
  const status = err
    ? err + ' с ошибкой'
    : ask
      ? ask + ' ' + (ask % 10 === 1 && ask % 100 !== 11 ? 'ждёт' : 'ждут')
      : busy
        ? busy + ' в работе'
        : review
          ? review + ' проверить'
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
  const text = 'Плагины' + (!s.panel && v.state !== 'empty' ? '. Прогресс · ' + v.text : '')
  const pip =
    s.panel !== 'progress' && ['ask', 'busy', 'error'].includes(v.state)
      ? `<i class="panel-light state-${v.state}"></i>`
      : ''
  return act(
    'menu:plugins',
    icon('panels-top-left', 18) + pip,
    'btn plugin-trigger' + (s.panel ? ' lit' : ''),
    text,
  )
}
