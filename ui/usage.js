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
// Older collectors put the count in the report name. Recognize it only
// for a matching, single non-periodic reading. Never infer it from a percent.
function usageReport(q) {
  const w = q.windows?.[0]
  if (!w || w.hours !== 0 || q.windows.length !== 1 || q.balance != null) return q
  const label = q.account || q.provider
  const match = /^(?:(.+?)\s+)?(\d+)(?:\s+(?:of|из)\s+|\s*\/\s*)(\d+)$/i.exec(label)
  if (!match || (!q.account && !match[1])) return q
  const available = Number(match[2])
  const total = Number(match[3])
  if (
    !Number.isSafeInteger(total) ||
    total < 1 ||
    available > total ||
    !Number.isFinite(w.remaining) ||
    Math.abs(100 * available / total - w.remaining) > 0.5 ||
    (w.count && (w.count.available !== available || w.count.total !== total))
  ) return q
  return {
    ...q,
    [q.account ? 'account' : 'provider']: match[1] || '',
    windows: [{ ...w, count: { available, total } }],
  }
}
function reportsFor(p) {
  const rows = s.live
    ? p?.snapshot?.usage?.reports || []
    : samples.filter((q) => !p || p.profiles.some((x) => x.label === q.provider))
  const extra = codexLogins(p)
  return rows.map(usageReport).flatMap((q) => {
    if (q.provider === 'Claude' && q.id?.startsWith('claude-')) {
      const login = p?.profiles?.find((f) => f.tools === 'claude' && f.usageId === q.id)
      if (!login && q.id.startsWith('claude-profile-')) return []
      const windows = q.windows.filter((w) => !w.reset || w.reset > Date.now())
      return windows.length ? [{ ...q, windows, cliLabel: login?.separate ? login.label : 'Claude Code' }] : []
    }
    if (q.provider !== 'Codex') return [q]
    // Hide a stale sample as soon as its separate profile is removed.
    const f = q.id === 'codex'
      ? p?.profiles?.find((v) => v.id === 'codex')
      : extra.find((v) => v.id === q.id)
    if (!f && q.id?.startsWith('profile-') && p?.profiles?.length) return []
    if (extra.length && q.id?.startsWith('omp-'))
      return [{ ...q, provider: 'OMP Codex' }]
    if (!f || !extra.length) return [q]
    return [{ ...q, account: String(codexNumber(p, f)), codexLabel: accountLabel(p, f) }]
  })
}
// A delayed quota response may put one login after unrelated providers.
// Group only the visible rows, leaving saved IDs and automatic pins intact.
function adjacentCodex(rows, report = (row) => row) {
  const accounts = rows.filter((row) => report(row).codexLabel)
  if (accounts.length < 2) return rows
  const first = accounts[0]
  accounts.sort((a, b) => Number(report(a).account) - Number(report(b).account))
  return rows.flatMap((row) => row === first ? accounts : report(row).codexLabel ? [] : [row])
}
function uLabel(q, p = usageHost()) {
  if (q.codexLabel) return q.codexLabel
  if (q.cliLabel) return q.cliLabel
  if (q.id?.startsWith('omp-anthropic-')) return ('Claude ' + (q.account || '')).trim() + ' · OMP'
  if (!q.account) return q.provider
  if (q.account === '1' && reportsFor(p).filter((v) => v.provider === q.provider).length < 2)
    return q.provider
  return q.provider + ' ' + q.account
}
function limitTitle(w, short = false) {
  if (w.count && !w.hours) return short ? '' : tr("Доступно")
  if (w.balance != null) return short ? '' : tr("Баланс")
  if (w.hours === 168) return short ? tr("7д") : tr("Неделя")
  if (w.hours >= 672 && w.hours < 769)
    return short
      ? w.kind === 'code'
        ? tr("код")
        : tr("мес")
      : tr("Месяц") + (w.kind === 'code' ? tr(" · код") : w.kind === 'total' ? tr(" · всего") : '')
  if (w.hours === 5 && !short) return tr("5 часов")
  if (w.hours === 24) return short ? tr("1д") : tr("Сутки")
  if (!w.hours) return short ? '' : w.label || tr("Период")
  return short ? w.hours + tr("ч") : w.hours + tr(" ч")
}
function until(reset) {
  if (!reset) return tr("Время сброса неизвестно")
  const m = Math.max(0, Math.ceil((reset - Date.now()) / 60000)),
    h = Math.floor(m / 60)
  const time = new Date(reset).toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit' })
  if (!m) return tr("Ожидаем обновления")
  const delta =
    h >= 24
      ? Math.floor(h / 24) + tr(" д ") + (h % 24) + tr(" ч")
      : h
        ? h + tr(" ч ") + (m % 60) + tr(" мин")
        : m + tr(" мин")
  return tr("Через {0} · {1}", delta, time)
}
function quotaPeriod(w) {
  if (w.kind === 'code') return tr("Мес. · код")
  if (w.kind === 'total') return tr("Мес. · все")
  return w.hours === 5 ? tr("5 часов") : limitTitle(w)
}
function remaining(w, detail = false) {
  if (w.count && Number.isSafeInteger(w.count.available) && Number.isSafeInteger(w.count.total))
    return w.count.available + '/' + w.count.total
  if (w.balance != null)
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: ['USD', 'CNY', 'EUR'].includes(w.currency) ? w.currency : 'USD',
      ...(!detail && Math.abs(w.balance) >= 1000
        ? { notation: 'compact', maximumFractionDigits: 1, minimumFractionDigits: 0 }
        : {}),
    }).format(w.balance)
  if (w.remaining == null) return '—'
  const value = s.used ? 100 - w.remaining : w.remaining
  return (
    (detail ? value.toLocaleString(appLocale(), { maximumFractionDigits: 1 }) : Math.round(value)) + '%'
  )
}
function meter(w, quiet = false) {
  if (w.remaining == null) return ''
  const n = Math.max(0, Math.min(w.remaining, 100))
  return `<i class="gauge ${quiet ? 'quiet ' : ''}${n <= 10 ? 'red' : n <= 22 ? 'yellow' : ''}"><i style="width:${s.used && !w.count ? 100 - n : n}%"></i></i>`
}
function allWindows(host) {
  return reportsFor(host).flatMap((q) =>
    [...q.windows, ...(q.balance != null ? [{ balance: q.balance, currency: q.currency }] : [])].map(
      (w, j) => {
        const old = q.id + '.' + j
        const base =
          (w.balance != null ? 'balance' : String(w.hours ?? 0) + 'h') + (w.kind ? '.' + w.kind : '')
        const duplicate = q.windows
          .slice(0, j)
          .filter((t) => t.hours === w.hours && t.kind === w.kind).length
        const key = q.id + '.' + base + (duplicate ? '.' + duplicate : '')
        return { ...w, key: macPins(host, 'limits', [])?.includes(old) ? old : key, q }
      },
    ),
  )
}
function usagePins(p) {
  const rows = allWindows(p)
  const saved = macPins(p, 'limits', null)
  if (Array.isArray(saved)) return rows.filter((r) => saved.includes(r.key))
  const first = rows.filter((r, i) => rows.findIndex((x) => x.q.id === r.q.id) === i).slice(0, 4)
  const balance = rows.find((r) => r.q.provider === 'DeepSeek' && r.balance != null)
  if (balance && s.live && !first.includes(balance)) {
    const ix = first.findIndex((r) => r.q === balance.q)
    first[ix >= 0 ? ix : 3] = balance
  }
  // Keep the active Claude Code account visible even on Macs with many
  // providers. The explicit pin list (including an empty one) always wins.
  const c = s.live && !s.terminal && current()
  const f = c && hostOf(c) === p && profileOf(c)
  if (f?.tools === 'claude') {
    const active = rows.find((w) => w.q.id === claudeUsageId(p, f))
    if (active && !first.includes(active)) first.push(active)
  }
  return first
}
// Plugin readings use their own pin group. The first metric pin must not
// freeze the automatic provider selection, even before quotas have loaded.
function usageMetrics(p) {
  const saved = macPins(p, 'metrics')
  return ownPlugins(p)
    .filter((plugin) => Array.isArray(plugin.metrics) && plugin.metrics.length)
    .map((plugin) => ({
      plugin,
      rows: plugin.metrics.map((m) => {
        const key = 'ext.' + plugin.id + '.' + m.id
        return { ...m, key, pin: saved.indexOf(key), plugin }
      }),
    }))
}
function pinnedMetrics(p) {
  return usageMetrics(p)
    .flatMap((group) => group.rows)
    .filter((m) => m.pin >= 0)
    .sort((a, b) => a.pin - b.pin)
}
function metricValue(m, compact = false) {
  if (!Number.isFinite(m.value)) return '—'
  const magnitude = Math.abs(m.value)
  const tiny = magnitude > 0 && magnitude < 0.01
  const value = m.value.toLocaleString(appLocale(), {
    notation:
      tiny || magnitude >= 1e12 ? 'scientific'
        : compact && magnitude >= 10000 ? 'compact' : 'standard',
    maximumFractionDigits: compact && magnitude >= 1 ? 1 : 2,
  })
  return value + (m.unit || '')
}
function metricHint(m) {
  return [m.plugin.title, m.label, metricValue(m), m.plugin.metricsAt
    ? tr("Данные на ") + new Date(m.plugin.metricsAt).toLocaleString(appLocale()) : '']
    .filter(Boolean).join(' · ')
}
function metricPins(p, pinned) {
  return pinned.map((m, i) => {
    const mark = m.plugin === pinned[i - 1]?.plugin ? '' : toolMark('ext.' + m.plugin.id, 12, p)
    return `<span class="pin-reading" title="${esc(metricHint(m))}">${mark}<span>${esc(m.short || m.label)}</span><strong>${esc(metricValue(m, true))}</strong></span>`
  })
}
function metricCards(p, groups) {
  if (!groups.length) return ''
  return `<div class="metric-heading">${tr("Метрики плагинов")}</div>` + groups.map(({plugin, rows}) => {
    const stamp = plugin.metricsAt
      ? hint(tr("обн. ") + since(plugin.metricsAt)) : ''
    return `<article class="usage-card plugin-readings" data-keep="metrics-${esc(p.host)}-${esc(plugin.id)}">
      <header title="${esc(plugin.title)}">${toolMark('ext.' + plugin.id, 15, p)}<div><b>${esc(plugin.title)}</b></div>${stamp}</header>
      <div class="usage-lines">${rows.map((m) => {
        const pressed = m.pin >= 0
        const title = (pressed ? tr("Открепить") : tr("Закрепить")) + ' · ' + metricHint(m)
        return `<button class="window-row plugin-reading" data-a="usage-metric:${esc(m.key)}" title="${esc(title)}" aria-label="${esc(title)}" aria-pressed="${pressed}">
          <span class="window-title">${esc(m.label)}</span><b>${esc(metricValue(m))}</b>${icon('pin', 13)}
        </button>`
      }).join('')}</div>
    </article>`
  }).join('')
}
function usageSidebar() {
  const p = s.terminal?.p || hostOf(current())
  if (!p) return ''
  const pinned = adjacentCodex(usagePins(p), (w) => w.q)
  const mixed = new Set(pinned.filter((w) => w.q.codexLabel).map((w) => w.hours)).size > 1
  const metrics = pinnedMetrics(p)
  const label = pinned
    .map((x) => uLabel(x.q, p) + ' ' + limitTitle(x) + ' · ' + remaining(x))
    .concat(metrics.map(metricHint))
    .join(', ')
  // Keep windows of the same login and adjacent provider accounts together.
  const groups = new Map()
  for (const w of pinned) {
    if (!groups.has(w.q)) groups.set(w.q, [])
    groups.get(w.q).push(w)
  }
  const runs = []
  for (const [q, windows] of groups) {
    const last = runs.at(-1)
    const same = !q.cliLabel && q.account && last?.provider === q.provider
    if (!same) runs.push({ provider: !q.cliLabel && q.account && q.provider, items: [] })
    const provider = uLabel(q, p)
    const account = !q.cliLabel && q.account && provider !== q.provider ? `<small class="number">${esc(q.account)}</small>` : ''
    const values = windows
      .map((w) => {
        const hint = [provider, limitTitle(w), remaining(w, true), w.reset ? until(w.reset) : '']
          .filter(Boolean)
          .join(' · ')
        const tone =
          w.remaining == null ? '' : w.remaining <= 10 ? 'low' : w.remaining <= 22 ? 'warn' : ''
        const period = limitTitle(w, true)
        return `<span class="pin-value ${tone}" title="${esc(hint)}"><strong>${remaining(w)}</strong>${period ? `<small class="period">${esc(period)}</small>` : ''}</span>`
      })
      .join('')
    const icon = same ? '' : agentIcon(q.provider, 12)
    const bar = icon && !account && windows.length === 1 && meter(windows[0], true)
    const mark = bar ? `<span class="pin-symbol">${icon}${bar}</span>` : icon
    const showPeriods = windows.length > 1 || (mixed && q.codexLabel)
    runs.at(-1).items.push(`<span class="pin-mini${showPeriods ? ' multi' : ''}">${mark}${account}${values}</span>`)
  }
  const pieces = runs.map(({ items }) =>
    items.length === 1 ? items[0] : `<span class="pin-accounts">${items.join('')}</span>`,
  )
  const classes = ['pinned', 'count-' + Math.min(pinned.length, 4)]
  if (runs.length < groups.size) classes.push('grouped')
  if (groups.size >= 5) classes.push('dense')
  if (metrics.length) {
    classes.push('plugin-pins')
    pieces.push(...metricPins(p, metrics))
    // Keep the last reading with a neighbor, including a provider if
    // there's only one metric. The pair itself can wrap for long values.
    if (pieces.length > 1) {
      const pair = pieces.splice(-2)
      const row = `<span class="pin-pair">${pair.join('')}</span>`
      // On very narrow sidebars let a trailing provider join two short
      // readings instead of squeezing five providers into the first line.
      pieces.push(
        metrics.length === 2 && runs.length >= 5 && runs.length === groups.size
          ? `<span class="pin-tail">${pieces.pop()}${row}</span>`
          : row,
      )
    }
  }
  const pins = pieces.join('')
  return act(
    'usage',
    `<span class="usage-title">${tr("Лимиты")} <span>${s.used ? tr("Использовано") : tr("Осталось")}</span>${icon('chevron-right', 13)}</span>${pins ? `<div class="${classes.join(' ')}">${pins}</div>` : ''}`,
    'usage-entry' + (pins ? ' has-pins' : ''),
    tr("Лимиты · ") + p.name + (label ? ' · ' + label : ''),
  )
}
function claudeUsageId(p, profile) {
  // Older hosts only have numbered statusLine reports.
  const slot = (p.profiles || []).filter((f) => f.tools === 'claude').findIndex((f) => f.id === profile.id)
  return profile.usageId || 'claude-' + (slot + 1)
}
function profileUsage(p, label, profile, index = 0) {
  const reports = reportsFor(p)
  if (s.live && profile?.tools === 'claude')
    return reports.find((r) => r.id === claudeUsageId(p, profile))
  const match = reports.find((r) => r.id === profile?.id)
  if (match) return match
  if (profile?.tools === 'codex' && s.live)
    return profile.separate ? undefined : reports.find((r) => r.id === 'codex')
  let provider = String(label || '').toLowerCase()
  if (profile?.tools) {
    const same = (p.profiles || []).filter((f) => f.tools === profile.tools)
    if (profile.tools === 'claude') {
      index = same.findIndex((f) => f.id === profile.id)
      provider = 'claude'
    } else if (profile.tools === 'codex' && same[0]?.id !== profile.id) return
  }
  return reports.find(
    (r) => !r.windows[0]?.count && r.provider.toLowerCase() === provider && Number(r.account || 1) === index + 1,
  )
}
function claudeLimits(p, f) {
  if (!s.live || !p || f?.tools !== 'claude') return ''
  const q = profileUsage(p, f.label, f)
  const windows = q?.windows || []
  const caption = windows.length ? (s.used ? tr("Использовано") : tr("Осталось")) : tr("Лимиты")
  const values = windows.map((w) =>
    `<span title="${esc(w.reset ? until(w.reset) : quotaPeriod(w))}">${esc(limitTitle(w, true))} <b>${esc(remaining(w))}</b></span>`,
  ).join('')
  const status = p.offline ? tr("Мак не в сети") : p.snapshot?.usage?.busy ? tr("Обновляю…") : tr("Без данных")
  return act('usage', `<span class="grow">${caption}</span>${values || esc(status)}${icon('chevron-right', 13)}`, 'model-limits', tr("Открыть лимиты этого Мака"))
}
function mainWindow(report) {
  return report?.windows[0] || (report?.balance != null ? report : null)
}
function tinyReset(w) {
  if (!w?.reset) return ''
  const m = Math.ceil((w.reset - Date.now()) / 60000)
  if (m <= 0) return tr("скоро")
  if (m < 60) return m + tr(" мин")
  if (m < 1440) return Math.floor(m / 60) + tr(" ч ") + (m % 60 ? (m % 60) + tr(" м") : '')
  return (
    Math.floor(m / 1440) + tr("д") + (Math.floor(m / 60) % 24 ? ' ' + (Math.floor(m / 60) % 24) + tr("ч") : '')
  )
}
function quotaTag(q, explain = false) {
  const w = mainWindow(q)
  if (!w) return ''
  return `<span class="quota-tag" title="${esc([uLabel(q), limitTitle(w), remaining(w), w.reset ? until(w.reset) : ''].filter(Boolean).join(' · '))}">${explain && w.reset ? hint(tr("через ") + tinyReset(w)) : ''}${meter(w, true)}<strong>${remaining(w)}</strong></span>`
}
function usageRefreshText(p) {
  const state = p.snapshot?.usage
  if (p.offline) return tr("Мак не в сети")
  if (p.refreshError) return tr("Не удалось обновить")
  if (p.refreshing || state?.busy) return tr("Обновляю…")
  if (!state?.at) return ''
  return (
    (state.partial ? tr("Не все данные · ") : tr("Обновлено ")) +
    new Date(state.at).toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit' })
  )
}
function usageReset(w) {
  if (w.balance != null) return ''
  if (!w.reset) return '<span class="usage-reset">—</span>'
  const t = new Date(w.reset)
  return `<span class="usage-reset" title="${esc(until(w.reset) + ' · ' + t.toLocaleDateString(appLocale(), { day: 'numeric', month: 'long' }))}">${esc(tinyReset(w).replace(/ (ч|м$)/g, '$1'))}</span>`
}
function usageModal() {
  const p = usageHost()
  if (!p) return noMac()
  const rows = allWindows(p),
    pins = usagePins(p),
    state = p.snapshot?.usage
  const cards = adjacentCodex(reportsFor(p))
    .map((q) => {
      const provider = uLabel(q, p)
      const stamp = q.at
        ? new Date(q.at).toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit' })
        : ''
      const old = s.live && q.at && Date.now() - q.at > 600000
      return `<article class="usage-card" data-keep="quota-${esc(p.host)}-${esc(q.id)}">
     <header title="${esc([provider, stamp && tr("Данные на ") + stamp].filter(Boolean).join(' · '))}">${agentIcon(q.provider, 16)}<div><b>${esc(provider)}</b>${old ? hint(tr("обн. ") + since(q.at)) : ''}</div></header>
     <div class="usage-lines">${rows
       .filter((w) => w.q.id === q.id)
       .map((w) => {
         const pressed = pins.some((a) => a.key === w.key),
           label = limitTitle(w)
         const name = (pressed ? tr("Открепить") : tr("Закрепить")) + ' · ' + provider + ' · ' + label
         return `<button data-a="pin-limit:${rows.indexOf(w)}" class="window-row${w.balance != null ? ' has-balance' : ''}" title="${esc(name)}" aria-label="${esc(name + ' · ' + remaining(w, true) + (w.reset ? ' · ' + until(w.reset) : ''))}" aria-pressed="${pressed}">
        <span class="window-title">${esc(quotaPeriod(w))}</span>${meter(w)}
        <b>${remaining(w, true)}</b>${usageReset(w)}${icon('pin', 13)}
        </button>`
       })
       .join('')}</div>
    </article>`
    })
    .join('')
  const metrics = metricCards(p, usageMetrics(p))
  const macPicker =
    macs().length < 2
      ? ''
      : `<div class="usage-macs ${macs().length > 4 ? 'many' : ''}" role="group" aria-label="${tr("Лимиты Мака")}">${macs()
          .map(
            (m, i) =>
              `<button data-a="usage-mac:${i}" class="host-option${p === m ? ' selected' : ''}" aria-pressed="${p === m}" title="${esc(m.name)}">${macGlyph(m, 15)}<span class="grow">${esc(m.name)}</span></button>`,
          )
          .join('')}</div>`
  const toggle = `<button data-a="usage-units" class="use-units" aria-pressed="${s.used}" aria-label="${s.used ? tr("Показать остаток") : tr("Показать расход")}"><span class="${s.used ? '' : 'selected'}">${tr("Осталось")}</span><span class="${s.used ? 'selected' : ''}">${tr("Использовано")}</span></button>`
  return `<header class="usage-header"><b>${tr("Лимиты")}</b>${toggle}<div class="spacer"></div>${s.live ? btn('usage-reload', 'refresh-cw', tr("Обновить"), p.refreshing || state?.busy ? 'refreshing' : '', 15) : ''}${btn('dismiss', 'x', tr("Закрыть"), '', 17)}</header>
  ${macPicker}
  <div class="usage-cards" data-limits="${esc(p.host)}">${limitControl(p)}${cards + metrics || `<p>${state?.busy ? tr("Проверяю лимиты…") : tr("На этом Маке пока нет данных о лимитах.")}</p>`}
  </div>
  <footer class="quota-footer">${usageUnavailable(p)}<span class="quota-clock" role="status">${esc(usageRefreshText(p))}</span></footer>`
}
function usageUnavailable(p) {
  if (!s.live || !p.snapshot?.usage?.at) return ''
  const all = reportsFor(p)
  const missing = []
  for (const f of p.profiles || []) {
    const family = (f.model || '').split('/')[0]
    const driver =
      {
        anthropic: 'Claude',
        zai: 'GLM',
        deepseek: 'DeepSeek',
        'deepseek-api': 'DeepSeek',
        'kimi-code': 'Kimi',
      }[family] || { codex: 'Codex', claude: 'Claude', kimi: 'Kimi' }[f.tools]
    if (!driver || (f.custom && !f.separate)) continue
    if (f.tools === 'claude') {
      const label = f.separate ? f.label : 'Claude Code'
      if (!all.some((q) => q.id === claudeUsageId(p, f)) && !missing.includes(label)) missing.push(label)
      continue
    }
    if (driver === 'Codex' && codexNumber(p, f)) {
      const id = f.separate ? f.id : 'codex'
      const name = accountLabel(p, f)
      if (!all.some((q) => q.id === id) && !missing.includes(name)) missing.push(name)
      continue
    }
    const slot = f.id.match(/^omp-claude-(\d+)$/)?.[1]
    if (
      all.some(
        (q) =>
          q.id === f.id ||
          (!f.separate && q.provider === driver && (!slot || q.id === 'omp-anthropic-' + slot)),
      )
    )
      continue
    const name = slot ? 'Claude ' + slot + ' · OMP' : f.separate ? f.label : driver
    if (!missing.includes(name)) missing.push(name)
  }
  if (!missing.length) return ''
  return `<details class="quota-missing"><summary>${tr("Без данных")} · ${missing.length}${icon('chevron-down', 13)}</summary><div>${missing.map(esc).join(', ')}<br>${tr("Профили доступны. Их источники пока не передали лимиты.")}</div></details>`
}
// The setting and individual overrides live on the Mac that owns the chat.
// Only hosts that advertise the capability get a control.
const limitWrites = new Set()
function limitControl(p, c) {
  const since = p?.snapshot?.limitContinueSince
  if (!s.live || !Number.isSafeInteger(since) || (c && (c.hostId !== p.host || !c.limitPause))) return ''
  const pause = c?.limitPause
  const checked = pause ? (pause.selected ?? (since > 0 && pause.at >= since)) : since > 0
  const title = c ? tr("Продолжить автоматически") : tr("Продолжать после сброса лимита")
  const end = pause?.resetAt
  const now = Date.now()
  let detail = tr("Для новых пауз у всех агентов на этом Маке")
  if (pause) {
    if (end && end < now - 86400000) return `<p>${tr("Срок ожидания истёк. Продолжи вручную.")}</p>`
    if (end && end > now) {
      detail = tr("Сброс лимита · ") + new Date(end).toLocaleString(appLocale(), {
        day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
      })
    } else if (end) detail = checked ? tr("Ожидаем продолжения на Маке") : tr("Время сброса уже наступило")
    else detail = tr("Время сброса неизвестно. Riff дождётся подтверждения от сервиса.")
    if (checked && c.questionPending) detail = tr("Сначала ответь на вопрос в Прогрессе")
  }
  const busy = limitWrites.has(c?.id || p.host)
  return `<button type="button" class="limit-control" role="checkbox" aria-checked="${checked}" aria-busy="${busy}"
    data-a="${c ? 'limit-continue' : 'limit-default'}" data-host="${esc(p.host)}" data-chat="${esc(c?.remote || '')}"
    data-rev="${c ? c.turnRev : since}" ${busy || p.offline ? 'disabled' : ''}>
    <span>${esc(title)}<small>${esc(detail)}</small></span><i aria-hidden="true">${checked ? icon('check', 13) : ''}</i>
  </button>`
}
async function saveLimitControl(button, c) {
  if (!button || button.disabled || !s.live) return
  const p = c ? hostOf(c) : usageHost()
  const key = c?.id || p?.host
  const rev = Number(button.dataset.rev)
  if (!p || p.offline || limitWrites.has(key) || button.dataset.host !== p.host ||
      button.dataset.chat !== (c?.remote || '') || rev !== (c ? c.turnRev : p.snapshot?.limitContinueSince)) return
  const enabled = button.getAttribute('aria-checked') !== 'true'
  limitWrites.add(key)
  button.disabled = true
  button.setAttribute('aria-busy', 'true')
  try {
    await rpc(p, c ? { type: 'limit_continue', id: c.remote, rev, enabled } : { type: 'limit_default', since: rev, enabled })
  } catch {
    toast(tr("Не удалось подтвердить выбор. Проверь состояние лимита."))
  } finally {
    // A snapshot started before the write may still arrive. Reconcile from
    // the owner instead of retrying a possibly acknowledged write.
    if (p.loading) await p.loading
    limitWrites.delete(key)
    if (ls.peers.includes(p)) await refreshOne(p)
    if (s.popup === 'usage') overlay()
    if (current()?.limitPause) liveMessages(current())
  }
}
function doUsage(k, v) {
  const p = usageHost()
  s.popup = 'usage'
  if (k === 'usage') {
    s.usageHost = popupMac()?.host || null
    s.nav = false
  }
  if (k === 'usage-mac') s.usageHost = macs()[Number(v)].host
  if (k === 'usage-units') {
    s.used = !s.used
    remember('used', s.used)
  }
  if (k === 'usage-metric') {
    if (usageMetrics(p).some(({ rows }) => rows.some((m) => m.key === v)))
      return togglePin(p, 'metrics', v)
    return
  }
  if (k === 'pin-limit') {
    const row = allWindows(p)[Number(v)]
    if (!row) return
    return togglePin(
      p,
      'limits',
      row.key,
      usagePins(p).map((w) => w.key),
    )
  }
  if (k === 'usage-reload') {
    if (!s.live) {
      toast(tr("В примере используются тестовые лимиты"))
      return
    }
    reloadUsage(p)
    return
  }
  draw()
}
async function reloadUsage(p) {
  if (!p || p.offline || p.refreshing || p.snapshot?.usage?.busy) return
  p.refreshError = false
  p.refreshing = true
  overlay()
  try {
    const result = await rpc(p, { type: 'usage' })
    if (!p.snapshot) p.snapshot = { runs: [], panels: [] }
    if (!p.snapshot.usage?.at || result.busy || result.at >= p.snapshot.usage.at)
      p.snapshot.usage = result
  } catch {
    p.refreshError = true
  } finally {
    p.refreshing = false
    if (s.popup === 'usage' && p === usageHost()) overlay()
  }
}
