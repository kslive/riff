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
    'Обновления CLI' + (n ? ' · ' + n : ''),
  )
}
function versions() {
  const devices = macs()
  const all = devices.flatMap(toolsOn)
  const ready = devices
    .filter((p) => !p.offline)
    .flatMap(toolsOn)
    .filter(needsUpdate)
  const rows = devices
    .map((p, i) => {
      const items = toolsOn(p)
      if (!items.length) return ''
      return `<section><div class="cli-machine">${macGlyph(p, 21)}<span class="grow">${esc(p.name)}</span>${p.offline ? hint('Нет связи') : ''}</div>${items
        .map((r) => {
          const checking = r.status === 'checking',
            pending = r.status === 'installing',
            retry = ['failed', 'unknown'].includes(r.status),
            available = needsUpdate(r)
          let label = r.status === 'failed' ? 'Ошибка' : r.current || 'Неизвестно'
          if (r.status === 'disabled') label = r.current || ''
          const version =
            r.current && r.latest && r.latest !== r.current
              ? esc(r.current) + icon('arrow-right', 12) + esc(r.latest)
              : esc(label)
          return `<div class="cli-line">${agentIcon(r.id, 18)}<span class="grow">${cliLabels[r.id] || esc(r.id)}</span><span class="cli-state ${retry ? 'fail' : ''}">${r.status === 'failed' ? 'Ошибка' : pending ? 'Установка…' : checking ? 'Проверка…' : version}</span>${p.offline ? '' : checking || pending ? icon('loader-circle', 16) : available ? act('cli-run:' + i + ':' + r.id, retry ? 'Повторить' : 'Обновить', 'update-cta') : r.status === 'current' ? icon('check', 16) : r.status === 'disabled' ? hint('Вручную') : act('cli-check:' + i, 'Проверить', 'update-cta')}</div>`
        })
        .join('')}</section>`
    })
    .join('')
  const head = s.cliConfirm?.length
    ? `<b>Обновить все · ${s.cliConfirm.length}</b><span class="spacer"></span>${act('cli-cancel', 'Отмена', 'cancel-agent')}${act('cli-install', 'Обновить', 'update-cta save-agent')}`
    : `<b>Обновления CLI</b>${btn('cli-check', 'refresh-cw', 'Проверить версии', '', 15)}<span class="spacer"></span>${ready.length ? act('cli-run:all', 'Обновить все', 'update-cta') : ''}`
  return `<header>${head}</header><div class="cli-list">${rows || '<p>На подключённых Маках нет доступных для обновления CLI.</p>'}</div>`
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
            toast('Не удалось запустить обновление на ' + p.name)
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
            toast('Обновления выключены на ' + p.name)
          }
        }),
    )
  }
  refreshCliMenu()
}
