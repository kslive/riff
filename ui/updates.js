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
  if (!s.live) return cliSamples[demoMacs.indexOf(p)] || []
  const rows = p.snapshot?.updates || []
  if (!p.cliChecking && !p.cliWork?.size) return rows
  // Keep the Mac's inventory authoritative. An older snapshot can arrive
  // while a request is crossing the network or waiting behind another tool.
  return rows.map((r) => {
    const job = p.cliWork?.get(r.id)
    if (job && needsUpdate(r) && job.version === r.latest)
      return { ...r, status: job.status }
    if (p.cliChecking && !['disabled', 'installing'].includes(r.status))
      return { ...r, status: 'checking' }
    return r
  })
}
const needsUpdate = (r) => ['ready', 'failed'].includes(r.status) && r.latest && r.latest !== r.current
const cliBusy = (r) => ['checking', 'queued', 'starting', 'installing'].includes(r.status)
function cliBadge() {
  const all = macs().flatMap(toolsOn)
  if (s.live && !all.length) return ''
  const n = all.filter(needsUpdate).length
  const busy = all.some(cliBusy)
  return act(
    'menu:updates',
    icon(busy ? 'loader-circle' : 'download', 16) + (n ? '<small>' + n + '</small>' : ''),
    'cli-badge btn' + (busy ? ' installing' : ''),
    tr("Обновления CLI") + (n ? ' · ' + n : ''),
  )
}
function cliRow(p, i, r) {
  const name = cliLabels[r.id] || r.id
  const failed = r.status === 'failed'
  const version =
    r.current && r.latest && r.latest !== r.current
      ? esc(r.current) + icon('arrow-right', 11) + esc(r.latest)
      : esc(r.current || (r.status === 'disabled' ? '' : tr("Неизвестно")))
  const status = {
    failed: tr("Ошибка"),
    queued: tr("В очереди"),
    starting: tr("Запускаю…"),
    installing: tr("Установка…"),
    checking: tr("Проверка…"),
  }[r.status] || version
  let control = ''
  if (!p.offline) {
    if (cliBusy(r)) control = icon(r.status === 'queued' ? 'clock' : 'loader-circle', 13)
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
    <span class="cli-state${failed ? ' fail' : ''}" role="status">${status}</span>${control}</div>`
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
        (r) => needsUpdate(r) || cliBusy(r) || ['failed', 'unknown'].includes(r.status),
      )
      visible += focus.length
      const list = s.cliAll ? tools : focus
      if (!list.length) return ''
      return `<section><div class="cli-machine">${macGlyph(p, 16)}<span class="grow">${esc(p.name)}</span>${p.offline ? hint(tr("Нет связи")) : ''}</div>
      ${list.map((r) => cliRow(p, index, r)).join('')}</section>`
    })
    .join('')
  const check = all.some(cliBusy)
    ? ''
    : btn('cli-check', 'refresh-cw', tr("Проверить версии"), '', 13)
  const head = s.cliConfirm?.length
    ? `<b>${tr("Обновить все?")}</b><span class="spacer"></span>${act('cli-cancel', tr("Отмена"), 'cli-text')}${act('cli-install', tr("Установить") + ' · ' + s.cliConfirm.length, 'cli-text save-agent')}`
    : `<b>${tr("Обновления CLI")}</b>${check}<span class="spacer"></span>${ready.length ? act('cli-run:all', tr("Обновить все"), 'cli-text') : ''}`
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
    const list = $('.cli-list')
    if (list) list.scrollTop = top
  }
  for (const el of $$('.cli-badge')) uiTree.replace(el, cliBadge())
}
async function refreshCliHost(p) {
  // A poll started before the click cannot acknowledge this request.
  if (p.loading) await p.loading
  if (ls.peers.includes(p)) await refreshOne(p)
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
    if (!s.cliConfirm.length) {
      s.cliConfirm = null
      toast(tr("Список обновлений изменился"))
      return refreshCliMenu()
    }
    else if (v === 'all' && s.live) return refreshCliMenu()
    k = 'cli-install'
  } else if (k === 'cli-cancel') s.cliConfirm = null
  if (k === 'cli-install' && s.cliConfirm?.length) {
    const work = s.cliConfirm.filter(({ mac, id, version }) =>
      macs().includes(mac) && !mac.offline &&
      toolsOn(mac).some((r) => r.id === id && r.latest === version && needsUpdate(r)),
    )
    if (work.length !== s.cliConfirm.length) toast(tr("Список обновлений изменился"))
    s.cliConfirm = null
    const live = s.live
    if (live) {
      for (const job of work) {
        job.status = 'queued'
        ;(job.mac.cliWork ??= new Map()).set(job.id, job)
      }
    }
    refreshCliMenu()
    await Promise.all(
      [...new Set(work.map((r) => r.mac))].map(async (p) => {
        for (const job of work.filter((r) => r.mac === p)) {
          try {
            if (live) {
              job.status = 'starting'
              refreshCliMenu()
              await rpc(p, { type: 'cli_update', tool: job.id, version: job.version })
              job.status = 'installing'
              refreshCliMenu()
              await refreshCliHost(p)
              p.cliWork.delete(job.id)
            } else {
              const r = cliSamples[demoMacs.indexOf(p)].find((c) => c.id === job.id)
              r.status = 'installing'
              refreshCliMenu()
              await new Promise((resolve) => setTimeout(resolve, 950))
              r.current = r.latest
              r.status = 'current'
            }
          } catch {
            job.status = 'failed'
            toast(tr("Не удалось запустить обновление на ") + p.name + ' · ' + (cliLabels[job.id] || job.id))
            if (live) await refreshCliHost(p)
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
        .filter((p) => p && !p.offline && !p.cliChecking && !toolsOn(p).some(cliBusy))
        .map(async (p) => {
          p.cliChecking = true
          p.cliWork?.clear()
          refreshCliMenu()
          try {
            await rpc(p, { type: 'cli_check' })
            await refreshCliHost(p)
          } catch {
            toast(tr("Не удалось проверить версии на ") + p.name)
          } finally {
            p.cliChecking = false
            refreshCliMenu()
          }
        }),
    )
  }
  refreshCliMenu()
}
