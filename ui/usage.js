// A report may contain multiple windows, or just a balance. Missing is
// different from zero. The compact view only displays windows selected here.
const samples = [
  [
    'Claude',
    '1',
    [
      [5, 72, 149],
      [168, 61, 3200],
    ],
  ],
  [
    'Claude',
    '2',
    [
      [5, 16, 24],
      [168, 48, 887],
    ],
  ],
  [
    'Claude',
    '3',
    [
      [5, 91, 254],
      [168, 79, 1567],
    ],
  ],
  [
    'Codex',
    '',
    [
      [5, 68, 187],
      [168, 42, 2280],
    ],
  ],
  [
    'Kimi',
    '',
    [
      [5, 58, 57],
      [720, 73, 9200],
    ],
  ],
  [
    'GLM',
    '',
    [
      [5, 35, 194],
      [168, 66, 2700],
    ],
  ],
  ['DeepSeek', '', [], 18.42],
].map(([provider, account, windows, balance], i) => ({
  id: 's' + i,
  provider,
  account,
  balance,
  currency: 'USD',
  at: baseTime,
  windows: windows.map(([hours, remaining, countdown]) => ({
    hours,
    remaining,
    reset: baseTime + countdown * 60000,
  })),
}))
function usageHost() {
  const wanted = s.usageHost
  return macs().find((m) => m.host === wanted) || s.terminal?.p || hostOf(current())
}
function reportsFor(p) {
  return s.live ? p?.snapshot?.usage?.reports || [] : samples
}
function uLabel(q) {
  return q.provider + (q.account ? ' ' + q.account : '')
}
function limitTitle(w, short = false) {
  if (w.balance != null) return short ? '' : 'Баланс'
  if (w.hours === 168) return short ? '7д' : 'Неделя'
  if (w.hours >= 672 && w.hours < 769) return short ? 'мес' : 'Месяц'
  if (!w.hours) return short ? '' : w.label || 'Период'
  return short ? w.hours + 'ч' : w.hours + ' ч'
}
function until(reset) {
  if (!reset) return 'Время сброса неизвестно'
  const m = Math.max(0, Math.ceil((reset - Date.now()) / 60000)),
    h = Math.floor(m / 60)
  const time = new Date(reset).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
  if (!m) return 'Ожидаем обновления'
  const delta =
    h >= 24
      ? Math.floor(h / 24) + ' д ' + (h % 24) + ' ч'
      : h
        ? h + ' ч ' + (m % 60) + ' мин'
        : m + ' мин'
  return 'Через ' + delta + ' · ' + time
}
function remaining(w) {
  if (w.balance != null)
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: ['USD', 'CNY', 'EUR'].includes(w.currency) ? w.currency : 'USD',
    }).format(w.balance)
  return w.remaining == null ? '—' : Math.round(s.used ? 100 - w.remaining : w.remaining) + '%'
}
function meter(w, quiet = false) {
  if (w.remaining == null) return ''
  const n = Math.max(0, Math.min(w.remaining, 100))
  return `<i class="gauge ${quiet ? 'quiet ' : ''}${n <= 10 ? 'red' : n <= 22 ? 'yellow' : ''}"><i style="width:${s.used ? 100 - n : n}%"></i></i>`
}
function allWindows(host) {
  return reportsFor(host).flatMap((q) =>
    [...q.windows, ...(q.balance != null ? [{ balance: q.balance, currency: q.currency }] : [])].map(
      (w, j) => ({ ...w, key: q.id + '.' + j, q }),
    ),
  )
}
function usagePins(p) {
  const rows = allWindows(p)
  const saved = fromStore('pins.' + p.host, null)
  return Array.isArray(saved)
    ? rows.filter((r) => saved.includes(r.key))
    : rows.filter((r, i) => rows.findIndex((x) => x.q.id === r.q.id) === i).slice(0, 4)
}
function usageSidebar() {
  const p = s.terminal?.p || hostOf(current())
  if (!p) return ''
  const pinned = usagePins(p)
  const label = pinned.map((x) => uLabel(x.q) + ' ' + limitTitle(x) + ' · ' + remaining(x)).join(', ')
  const pieces = pinned
    .map(
      (w) =>
        `<span class="pin-mini" title="${esc(uLabel(w.q) + ' · ' + limitTitle(w))}">${agentIcon(w.q.provider, 14)}${w.q.account ? `<small class="number">${esc(w.q.account)}</small>` : ''}${meter(w, true)}<strong>${remaining(w)}</strong><small class="period">${limitTitle(w, true)}</small></span>`,
    )
    .join('')
  return act(
    'usage',
    `<span class="usage-title">Лимиты <span>${s.used ? 'Использовано' : 'Осталось'}</span>${icon('chevron-right', 13)}</span>${pieces ? `<div class="pinned ${pinned.length === 1 ? 'only' : ''}">${pieces}</div>` : ''}`,
    'usage-entry',
    'Лимиты · ' + p.name + (label ? ' · ' + label : ''),
  )
}
function profileUsage(p, label, profile, index = 0) {
  const reports = reportsFor(p)
  const match = reports.find((r) => r.id === profile?.id)
  if (match) return match
  let provider = String(label || '').toLowerCase()
  if (profile?.tools) {
    const same = (p.profiles || []).filter((f) => f.tools === profile.tools)
    if (profile.tools === 'claude') {
      index = same.findIndex((f) => f.id === profile.id)
      provider = 'claude'
    } else if (profile.tools === 'codex' && same[0] !== profile) return
  }
  return reports.find(
    (r) => r.provider.toLowerCase() === provider && Number(r.account || 1) === index + 1,
  )
}
function mainWindow(report) {
  return report?.windows[0] || (report?.balance != null ? report : null)
}
function tinyReset(w) {
  if (!w?.reset) return ''
  const m = Math.ceil((w.reset - Date.now()) / 60000)
  if (m <= 0) return 'обновление'
  if (m < 60) return m + ' мин'
  if (m < 1440) return Math.floor(m / 60) + ' ч ' + (m % 60 ? (m % 60) + ' м' : '')
  return Math.floor(m / 1440) + ' д'
}
function quotaTag(q, explain = false) {
  const w = mainWindow(q)
  if (!w) return ''
  return `<span class="quota-tag" title="${esc([uLabel(q), limitTitle(w), remaining(w), w.reset ? until(w.reset) : ''].filter(Boolean).join(' · '))}">${explain && w.reset ? hint('через ' + tinyReset(w)) : ''}${meter(w, true)}<strong>${remaining(w)}</strong></span>`
}
function capChip(c) {
  const p = hostOf(c)
  const r = profileUsage(
    p,
    c.provider,
    p?.profiles?.find((v) => v.id === c.profile),
    c.account || 0,
  )
  const win = mainWindow(r)
  const hintText = win
    ? [
        uLabel(r),
        limitTitle(win),
        s.used ? 'Использовано' : 'Осталось',
        remaining(win),
        win.reset ? until(win.reset) : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : ''
  return act(
    'usage',
    win
      ? `${meter(win, true)}<b>${remaining(win)}</b>${win.reset ? `<span class="limit-time">· ${tinyReset(win)}</span>` : ''}`
      : icon('gauge', 16),
    'usage-chip',
    'Лимиты' + (r ? ' · ' + hintText : ''),
  )
}
function claudePicker(p, c) {
  return [1, 2, 3]
    .map((n) =>
      act(
        'account:' + n,
        agentIcon('Claude') +
          `<span class="grow">Claude ${n}</span>` +
          quotaTag(profileUsage(p, 'Claude', null, n - 1), true) +
          (c?.account === n - 1 ? icon('check', 15) : '<i style="width:15px"></i>'),
        'line',
      ),
    )
    .join('')
}
function usageModal() {
  const p = usageHost()
  if (!p) return noMac()
  const rows = allWindows(p)
  const pins = usagePins(p)
  const cards = reportsFor(p)
    .map((q) => {
      const parts = rows.filter((w) => w.q.id === q.id)
      return `<article class="usage-card"><header>${agentIcon(q.provider, 18)}<b>${esc(uLabel(q))}</b>${q.plan ? hint(q.plan) : ''}<div class="spacer"></div>${hint(!s.live ? 'Пример' : p.offline ? 'Нет связи' : q.at ? since(q.at) : '')}</header>
   ${
     parts
       .map((w) => {
         const pinned = pins.some((a) => a.key === w.key)
         return `<button data-a="pin-limit:${rows.indexOf(w)}" class="window-row" title="${pinned ? 'Открепить' : 'Закрепить в боковой панели'}" aria-pressed="${pinned}">
      <span class="window-title">${esc(limitTitle(w))}<span class="spacer"></span><b>${remaining(w)}</b>${icon('pin', 13)}</span>
      ${meter(w)}${w.balance == null ? hint(until(w.reset)) : ''}
     </button>`
       })
       .join('') || '<p>Источник не сообщил лимиты</p>'
   }</article>`
    })
    .join('')
  return `<header class="usage-header"><b>Лимиты</b>${act('usage-units', s.used ? 'Использовано' : 'Осталось', 'use-units')}<div class="spacer"></div>${btn('usage-reload', 'refresh-cw', 'Обновить', '', 16)}${btn('dismiss', 'x', 'Закрыть', '', 17)}</header>
 <div class="mac-switch">${macs()
   .map((m, i) => act('usage-mac:' + i, macGlyph(m, 19) + esc(m.name), p === m ? 'on' : ''))
   .join('')}</div>
 <div class="usage-cards">${cards || '<p>На этом Маке пока нет данных о лимитах.</p>'}</div>
 <small class="usage-hint">${icon('pin', 13)} Нажми на период, чтобы закрепить его в боковой панели.</small>`
}
function doUsage(k, v) {
  const p = usageHost()
  s.popup = 'usage'
  if (k === 'usage') {
    s.usageHost = null
    s.nav = false
  }
  if (k === 'usage-mac') s.usageHost = macs()[Number(v)].host
  if (k === 'usage-units') {
    s.used = !s.used
    remember('used', s.used)
  }
  if (k === 'pin-limit') {
    const pins = new Set(usagePins(p).map((w) => w.key)),
      row = allWindows(p)[Number(v)]
    if (!row) return
    if (pins.has(row.key)) pins.delete(row.key)
    else pins.add(row.key)
    remember('pins.' + p.host, [...pins])
  }
  if (k === 'usage-reload') {
    if (!s.live) {
      toast('В примере используются тестовые лимиты')
      return
    }
    reloadUsage(p)
    return
  }
  const last = $('.usage-cards')?.scrollTop || 0
  draw()
  if ($('.usage-cards')) $('.usage-cards').scrollTop = last
}
async function reloadUsage(p) {
  if (!p || p.offline) return toast('Мак не в сети')
  try {
    const result = await rpc(p, { type: 'usage' })
    if (!p.snapshot) p.snapshot = { runs: [], panels: [] }
    p.snapshot.usage = result
    draw()
    toast(result.busy ? 'Проверяю лимиты на Маке' : 'Показаны последние доступные данные')
  } catch {
    toast('Не удалось получить данные о лимитах')
  }
}
