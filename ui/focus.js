// Collapsing the list keeps host and plugin shortcuts within reach.
function focusRail() {
  const active = s.terminal?.p || hostOf(current())
  return `<nav class="rail" aria-label="Быстрый доступ">
 ${btn('left', 'panel-left-open', 'Развернуть список')}
 ${btn('create', 'square-pen', 'Новая сессия')}
 <div class="rule"></div>
 ${['progress', 'tasks', 'myness'].map((k) => act('toggle:' + k, toolMark(k, 19) + (k === 'progress' && count(0) ? '<i class="attention"></i>' : ''), 'btn ' + (s.panel === k ? 'lit' : ''), panelName(k))).join('')}
 <div class="rule"></div>
 <div class="rail-hosts">${macs()
   .map((p, i) => act('host-chats:' + i, macGlyph(p, 25), 'btn ' + (p === active ? 'lit' : ''), p.name))
   .join('')}</div>
 ${btn('pair', 'plus', 'Подключить Mac')}
 <span class="spacer"></span>
 ${btn('usage', 'gauge', 'Лимиты')}
 ${btn('dark', s.dark ? 'sun' : 'moon', 'Сменить тему')}
 ${btn('menu:settings', 'settings', 'Настройки')}
 </nav>`
}
function hostChats(p) {
  if (!p) return noMac()
  const i = macs().indexOf(p)
  return `<header>${macGlyph(p)}<b>${esc(p.name)}</b><span class="spacer"></span>${btn('create:' + i, 'square-pen', 'Новая сессия')}</header>
 ${chats()
   .filter((c) => c.hostId === p.host)
   .map(row)
   .join('')}
 ${Array.from(ls.sessions.values())
   .filter((t) => t.p === p)
   .map((t) => line('resume:' + t.sid, 'square-terminal', t.profile.label))
   .join('')}
 ${line('create:' + i, 'plus', 'Новая сессия')}${line('mh:' + i, 'smartphone', 'Симуляторы')}`
}
