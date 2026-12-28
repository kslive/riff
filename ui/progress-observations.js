// Render only typed receipts. The panel never sees command data, arguments,
// provider identifiers, user files, or a generated assistant narrative here.
export function hostStrip(d, now, ru, esc) {
  const x = d.riff
  if (!x || d.run?.finished) return ''
  const uiLabel = (a,b) => ru ? a : b
  const h = x.progress
  const recent = h?.recent || []
  const active = recent.filter((p) => p.status === 'running')
  const last = recent.reduce((a,b) => a && a.at > b.at ? a : b, null)
  const age = Math.max(0, now - (h?.at || now))
  const stamp = age >= 60000 ? Math.floor(age / 60000) + uiLabel(' мин назад',' min ago') : uiLabel('только что','just now')
  const state = h?.state
  const quiet = age >= 60000 && state === 'active' && !x.paused
  const names = {command:uiLabel('Команда','Command'),worker:uiLabel('Субагент','Subagent'),file:uiLabel('Файлы','Files'),tool:uiLabel('Инструмент','Tool')}
  const labels = {
    running:uiLabel('запуск','started'), returned:uiLabel('ответ получен','returned'), failed:uiLabel('ошибка','error'),
    cancelled:uiLabel('остановлено','stopped'), interrupted:uiLabel('прервано','interrupted'), unknown:uiLabel('итог неизвестен','outcome unknown'),
  }
  const lines = []
  const add = (name,meta='',warn=false,detail='') => {
    const title = detail ? ' title="' + esc(detail) + '"' : ''
    lines.push('<div class="riff-host-line' + (warn ? ' warning' : '') + '"' + title + '><span>' + esc(name) +
      '</span>' + (meta ? '<small>' + esc(meta) + '</small>' : '') + '</div>')
  }
  if (x.offline) add(uiLabel('Нет связи с Маком','Mac offline'),h?.at ? stamp : '',true)
  else if (h?.failedDelivery) add(uiLabel('Файл не доставлен','File not delivered'),stamp,true)
  else if (state === 'cancelled' || state === 'interrupted') add(uiLabel('Операции прерваны','Operations interrupted'),stamp,true)
  else if (x.permission) add(uiLabel('Ждёт разрешения','Waiting for permission'))
  else if (quiet) add(uiLabel('Последнее подтверждение','Last confirmation'),stamp,true)
  else if (state === 'ended' || (x.paused && last)) add(uiLabel('Итог не подтверждён','Outcome not confirmed'),stamp)
  else if (h?.scopeChanged) add(uiLabel('Уточнение доставлено','Update delivered'),stamp)
  else if (active.length) add(uiLabel('Операции в работе','Active operations') + ' · ' + active.length,stamp)
  else if (last && h.at >= x.lastReport) add((names[last.kind] || names.tool) + ' · ' + (labels[last.status] || labels.unknown),stamp,last.status==='failed')
  const workers = recent.filter((p) => p.kind === 'worker' && p.status === 'running')
  for (const op of workers.slice(0,4)) {
    const index = workers.indexOf(op) + 1
    add([op.ticket, names.worker + ' ' + index].filter(Boolean).join(' · '),
      x.offline || x.paused ? labels.unknown : uiLabel('в работе','running'))
  }
  if (workers.length > 4) add(uiLabel('Ещё субагентов','More workers') + ' · ' + (workers.length-4))
  const s = x.skills
  if (s?.channel === 'unavailable') add(uiLabel('Навыки недоступны','Skills unavailable'),'',true)
  else if (s?.reads?.length || s?.offered || s?.discovered || s?.custom) {
    const read = s.reads?.at(-1)
    const phase = read || s.offered
    const action = read ? uiLabel('запрошен','requested') : phase ? uiLabel('предложен','offered') : uiLabel('каталог','catalog')
    const channel = s.channel === 'mcp' ? 'MCP' : uiLabel('текст','text')
    const detail = ['Riff ' + (s.build || ''),channel, uiLabel('Навыки','Skills') + ' · ' + s.count, phase].filter(Boolean).join(' · ')
    add('Skills v' + s.version + ' · ' + action, phase || String(s.count),false,detail)
    if (s.custom && read !== s.custom) add(uiLabel('Скилл на Маке','Local skill'), s.custom)
  }
  if (!lines.length) return ''
  return '<section class="riff-host-status" aria-label="' + uiLabel('События хоста','Host events') + '">' + lines.join('') + '</section>'
}
