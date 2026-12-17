// The same status row is shown on every paired client. Only the Mac runs an installer.
const cliSamples = [
  [
    ['claude', '2.1.336', '2.1.347'],
    ['codex', '0.176.1', '0.177.4', 'failed'],
  ],
  [
    ['claude', '2.1.341', '2.1.347'],
    ['codex', '0.177.1', '0.177.4'],
  ],
  [['kimi', '2.6.2', '2.10.0']],
  [['omp', '14.0.0', '14.0.0', 'current']],
].map((list) =>
  list.map(([id, current, latest, status = 'ready']) => ({ id, current, latest, status })),
)
const cliLabels = { claude: 'Claude Code', codex: 'Codex CLI', kimi: 'Kimi Code', omp: 'OMP' }
function toolsOn(p) {
  return (s.live ? p.snapshot?.updates : cliSamples[demoMacs.indexOf(p)]) || []
}
const needsUpdate = (r) => ['ready', 'failed'].includes(r.status) && r.latest && r.latest !== r.current
function cliBadge() {
  const all = macs().flatMap(toolsOn)
  if (s.live && !all.length) return ''
  const n = all.filter(needsUpdate).length
  const busy = all.some((r) => r.status === 'installing')
  return act(
    'menu:updates',
    icon(busy ? 'loader-circle' : 'download', 16) + (n ? '<small>' + n + '</small>' : ''),
    'cli-badge btn' + (busy ? ' installing' : ''),
    tr("Обновления CLI") + (n ? ' · ' + n : ''),
  )
}
function cliRow(p, i, r) {
  const name = cliLabels[r.id] || r.id
  const checking = r.status === 'checking',
    installing = r.status === 'installing',
    failed = r.status === 'failed'
  const version =
    r.current && r.latest && r.latest !== r.current
      ? esc(r.current) + icon('arrow-right', 11) + esc(r.latest)
      : esc(r.current || (r.status === 'disabled' ? '' : tr("Неизвестно")))
  const status = failed ? tr("Ошибка") : installing ? tr("Установка…") : checking ? tr("Проверка…") : version
  let control = ''
  if (!p.offline) {
    if (checking || installing) control = icon('loader-circle', 13)
    else if (needsUpdate(r)) {
      const title = (failed ? tr("Повторить обновление ") : tr("Обновить ")) + name + ' · ' + p.name
      control = btn(
        'cli-run:' + i + ':' + r.id,
        failed ? 'refresh-cw' : 'arrow-down-to-line',
        title,
        'cli-action',
        14,
      )
    } else if (r.status === 'current') control = icon('check', 13)
    else if (r.status === 'disabled') control = hint(tr("Вручную"))
    else
      control = btn(
        'cli-check:' + i,
        'refresh-cw',
        tr("Проверить версии · ") + p.name,
        'cli-action',
        13,
      )
  }
  return `<div class="cli-line" data-keep="cli-${i}-${esc(r.id)}">
    ${agentIcon(r.id, 15)}<span class="grow">${esc(name)}</span>
    <span class="cli-state${failed ? ' fail' : ''}">${status}</span>${control}</div>`
}
function versions() {
  const hosts = macs().map((p, index) => ({ p, index, tools: toolsOn(p) }))
  const all = hosts.flatMap(({ tools }) => tools)
  const ready = hosts
    .filter(({ p }) => !p.offline)
    .flatMap(({ tools }) => tools)
    .filter(needsUpdate)
  // Keep the host index used for dispatch stable when hiding up-to-date tools.
  let visible = 0
  const rows = hosts
    .map(({ p, index, tools }) => {
      const focus = tools.filter(
        (r) => needsUpdate(r) || ['checking', 'installing', 'failed', 'unknown'].includes(r.status),
      )
      visible += focus.length
      const list = s.cliAll ? tools : focus
      if (!list.length) return ''
      return `<section><div class="cli-machine">${macGlyph(p, 16)}<span class="grow">${esc(p.name)}</span>${p.offline ? hint(tr("Нет связи")) : ''}</div>
      ${list.map((r) => cliRow(p, index, r)).join('')}</section>`
    })
    .join('')
  const head = s.cliConfirm?.length
    ? `<b>${tr("Обновить все")} · ${s.cliConfirm.length}</b><span class="spacer"></span>${act('cli-cancel', tr("Отмена"), 'cli-text')}${act('cli-install', tr("Обновить"), 'cli-text save-agent')}`
    : `<b>${tr("Обновления CLI")}</b>${btn('cli-check', 'refresh-cw', tr("Проверить версии"), '', 13)}<span class="spacer"></span>${ready.length ? act('cli-run:all', tr("Обновить все"), 'cli-text') : ''}`
  const toggle =
    visible < all.length
      ? `<button class="cli-more" data-a="cli-all" aria-expanded="${!!s.cliAll}">${s.cliAll ? tr("Свернуть") : tr("Все версии")}${s.cliAll ? '' : hint(all.length)}<span class="spacer"></span>${icon(s.cliAll ? 'chevron-up' : 'chevron-down', 13)}</button>`
      : ''
  const empty = all.length ? tr("Нет доступных обновлений") : tr("Инструменты не найдены")
  return `<header>${head}</header><div class="cli-list">${rows || '<p>' + empty + '</p>'}</div>${toggle}`
}
function refreshCliMenu() {
  const top = $('.cli-list')?.scrollTop || 0
  if (s.popup === 'updates') {
    overlay()
    $('.cli-list').scrollTop = top
  }
  for (const el of $$('.cli-badge')) uiTree.replace(el, cliBadge())
}
async function cliAction(k, v, id) {
  if (k === 'cli-all') {
    s.cliAll = !s.cliAll
    refreshCliMenu()
    $('.cli-list').scrollTop = 0
    return
  }
  if (k === 'cli-run') {
    s.cliConfirm = macs().flatMap((mac, i) =>
      toolsOn(mac)
        .filter(
          (r) => !mac.offline && needsUpdate(r) && (v === 'all' || (i === Number(v) && r.id === id)),
        )
        .map((r) => ({ mac, id: r.id, version: r.latest })),
    )
    if (!s.cliConfirm.length) s.cliConfirm = null
    else if (v === 'all' && s.live) return refreshCliMenu()
    k = 'cli-install'
  } else if (k === 'cli-cancel') s.cliConfirm = null
  if (k === 'cli-install' && s.cliConfirm?.length) {
    const work = s.cliConfirm
    s.cliConfirm = null
    refreshCliMenu()
    const live = s.live
    await Promise.all(
      [...new Set(work.map((r) => r.mac))].map(async (p) => {
        for (const job of work.filter((r) => r.mac === p)) {
          try {
            if (live) {
              await rpc(p, { type: 'cli_update', tool: job.id, version: job.version })
              await refreshOne(p)
            } else {
              const r = cliSamples[demoMacs.indexOf(p)].find((c) => c.id === job.id)
              r.status = 'installing'
              refreshCliMenu()
              await new Promise((resolve) => setTimeout(resolve, 950))
              r.current = r.latest
              r.status = 'current'
            }
          } catch {
            toast(tr("Не удалось запустить обновление на ") + p.name)
          }
          refreshCliMenu()
        }
      }),
    )
  } else if (k === 'cli-check') {
    if (!s.live) {
      const b = $('.menu-updates header .btn')
      b?.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }], { duration: 480 })
      return
    }
    const hosts = v ? [macs()[Number(v)]] : macs().filter((p) => Array.isArray(p.snapshot?.updates))
    await Promise.all(
      hosts
        .filter((p) => p && !p.offline)
        .map(async (p) => {
          try {
            await rpc(p, { type: 'cli_check' })
            await refreshOne(p)
          } catch {
            toast(tr("Обновления выключены на ") + p.name)
          }
        }),
    )
  }
  refreshCliMenu()
}
