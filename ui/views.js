function navPanel(k) {
  const amount = k === 'progress' ? count(0) : k === 'tasks' ? count(1) : 0
  return act(
    'toggle:' + k,
    toolMark(k, 18) + `<span class="grow">${panelName(k)}</span>` + (amount ? badge(amount, k) : ''),
    'nav-tool ' + (s.panel === k ? 'opened' : ''),
  )
}
function row(c) {
  const selected = c.id === s.id && !s.terminal
  return act(
    'chat:' + c.id,
    agentIcon(c.provider, 16) +
      `<span class="grow">${esc(c.title)}</span>` +
      (c.status < 3 ? mark(c.status) : hint(since(c.updated))),
    'chat-row ' + (selected ? 'active' : ''),
    c.title + ' · ' + c.provider,
  )
}
function macList(p, i) {
  const match = (row) => !s.search || row.toLowerCase().includes(s.search.toLowerCase())
  const entries = chats().filter(
    (c) => c.hostId === p.host && match([p.name, c.provider, c.project, c.title].join(' ')),
  )
  const terminals = Array.from(ls.sessions.values()).filter(
    (t) => t.p === p && match(p.name + ' ' + t.profile.label),
  )
  const hide = s.folded.has(p.host) && !s.search
  if (s.search && !entries.length && !terminals.length && !match(p.name)) return ''
  return `<section class="mac-group" data-mac="${esc(p.host)}">
 <div class="mac-row">${act('fold:' + i, macGlyph(p) + `<span class="grow">${esc(p.name)}</span>` + icon(hide ? 'chevron-right' : 'chevron-down', 13), 'mac-label', p.name + (p.offline ? ' · Нет связи' : ''))}${btn('create:' + i, 'plus', 'Новая сессия на ' + p.name, 'new-here', 16)}</div>
 ${hide ? '' : entries.map(row).join('') + terminals.map((t) => act('resume:' + t.sid, icon('square-terminal', 16) + `<span class="grow">${esc(t.profile.label)}</span>` + (t.closed ? hint('выход') : ' '), 'chat-row ' + (t === s.terminal ? 'active' : ''))).join('') + (!entries.length && !terminals.length ? act('create:' + i, p.offline ? 'Нет связи' : 'Новая сессия', 'empty-row') : '')}
 </section>`
}
function sidebar() {
  const tree = macs().map(macList).join('')
  return `<aside class="sidebar">
 <div class="sidebar-top">${act('home', logo(), 'brand')}<span class="spacer"></span>${btn('left', 'panel-left', 'Скрыть список Маков', '', 17)}${btn('create', 'square-pen', 'Новый чат', '', 17)}</div>
 <div class="find">${icon('search', 15)}<input id="find" type="search" autocomplete="off" placeholder="Поиск" value="${esc(s.search)}" aria-label="Поиск по Макам и чатам">${s.search ? btn('clear', 'x', 'Очистить', '', 14) : '<kbd>⌘ K</kbd>'}</div>
 <div class="nav-tools">${navPanel('progress')}${navPanel('tasks')}${navPanel('myness')}</div>
 <div class="macs-title"><span>Маки</span>${btn('pair', 'plus', 'Добавить Mac', '', 16)}</div>
 <div id="tree">${tree || (s.search ? `<div class="empty-row">Совпадений нет</div>` : line('pair', 'qr-code', 'Подключить Mac'))}</div>
 ${usageSidebar()}<footer>${btn('menu:settings', 'settings', 'Настройки', '', 17)}${btn('dark', s.dark ? 'sun' : 'moon', 'Сменить тему', '', 17)}<span class="spacer"></span>
 ${edition === 'native' && !s.live ? act('pair', 'Подключить Mac', 'link') : act('menu:connections', `<i class="led"></i>${macs().filter((p) => !p.offline).length} в сети`, 'network')}
 </footer></aside>`
}
function head(c, layout) {
  const t = s.terminal,
    p = t?.p || hostOf(c)
  return `<header class="topbar">
 ${layout.left || layout.rail ? '' : btn('left', 'panel-left', 'Маки', '', 19)}
 ${t ? icon('square-terminal', 17) : c ? agentIcon(c.provider, 18) : ''}
 <button class="chat-info" data-a="menu:context">
 <b class="title">${esc(t ? t.profile.label : c?.title || 'Cove')}</b>
 ${p ? `<span class="host-caption">${esc(p.name)}</span>` : ''}${icon('chevron-down', 13)}</button>
 <div class="spacer"></div>
 ${t ? btn('end', 'power', 'Завершить сессию', '', 16) : p ? btn('terminal', 'square-terminal', 'Терминал на ' + p.name, t ? 'lit' : '', 18) : ''}
 ${btn('menu:plugins', 'panels-top-left', 'Плагины', s.panel ? 'lit' : '', 18)}
 ${btn('menu:more', 'ellipsis', 'Ещё', '', 19)}
 </header>`
}
function composer(c) {
  const transcript = s.voice
    ? `<div class="listen">${btn('voicecancel', 'x', 'Отменить диктовку')}${wave(56, true)}${btn('voiceok', 'check', 'Вставить пример', 'send')}</div>`
    : `<textarea id="draft" rows="1" autocapitalize="off" autocomplete="off" placeholder="${c.live && !c.agentChat ? 'Ответить на вопрос…' : 'Написать сообщение…'}" aria-label="Сообщение">${esc(c.draft)}</textarea>
 <div class="compose-tools">${btn('menu:add', 'plus', 'Добавить', '', 19)}
 ${act('menu:models', agentIcon(c.provider, 16) + `<span>${esc(c.model || c.provider)}${c.account ? ' · ' + (c.account + 1) : ''}</span>` + icon('chevron-down', 13), 'model-choice')}
 <span class="spacer"></span>
 ${capChip(c)}${btn('voice', 'mic', 'Голосовое управление', '', 18)}
 ${btn('send', 'arrow-up', 'Отправить', 'send', 18)}</div>`
  return `<div class="compose-wrap"><div class="composer">${transcript}</div>
 <div class="context-bar">${act('menu:context', icon('folder', 13) + esc(c.project || c.hostLabel), 'inline')}${c.branch ? act('menu:context', icon('git-branch', 13) + esc(c.branch), 'inline') : ''}<span class="spacer"></span>${act('menu:agents', icon('workflow', 14) + 'Агенты', 'inline')}</div></div>`
}
function workItem(ic, t, meta, a = 'steps') {
  return act(
    a,
    icon(ic, 15) +
      `<span class="grow">${esc(t)}</span><span class="meta">${esc(meta)}</span>` +
      icon('check', 15),
    'work-item',
  )
}
function sampleResult(c) {
  if (c !== demos[0])
    return `<p>${esc(c.note)}</p>${c.status === 0 ? act('question', icon('circle-help', 16) + esc(c.question) + icon('chevron-right', 16), 'question-link') : ''}`
  return `<p>Собрал плеер. Обложка движется в ритм эфира, а при сгибе звук продолжает играть.</p>
 <div class="artifact">
 ${recordArt()}
 <div class="asset-caption">${icon('smartphone', 15)}<span class="grow">Pixel Fold <span>· Mac Studio</span></span>${act('viewer', 'Открыть в Myness' + icon('arrow-up-right', 14), 'inline')}</div>
 </div>
 ${c.answer ? `<p>Выбрано — ${esc(c.answer)}.</p>` : act('question', `<span class="ask-dot">?</span><span class="grow">${esc(c.question)}</span>${icon('chevron-right', 15)}`, 'question-link')}`
}
function conversation(c) {
  if (!c) return welcome()
  if (c.agentChat) return realConversation(c)
  const hero = c === demos[0]
  const steps = c.live
    ? c.note
      ? `<p>${esc(c.note)}</p>`
      : ''
    : `<div class="tools">${act('steps', icon(s.actionsOpen ? 'chevron-down' : 'chevron-right', 15) + 'Работал ' + (hero ? '2 мин 18 с' : '1 мин 24 с'), 'elapsed')}
 ${s.actionsOpen ? workItem('search', 'Проверил структуру', c.project) + workItem('code-xml', 'Обновил компоненты', '+116 −32') : ''}
 ${hero ? workItem('file-code', 'PlayerScreen.kt', '+84 −12') + workItem('terminal', 'Проверил плеер', '18 тестов', 'terminal') : ''}</div>`
  const extra = c.messages.map((v) => `<div class="bubble">${esc(v)}</div>`).join('')
  return `<div class="transcript"><div class="thread">
 ${c.prompt ? `<div class="bubble">${esc(c.prompt)}</div>` : ''}
 ${steps}
 <div class="agent-byline">${agentIcon(c.provider, 18)}<strong>${esc(c.provider)}</strong>${hint(c.live ? since(c.updated) : '14:38')}</div>
 <div class="reply">
 ${c.live ? liveResult(c) : sampleResult(c)}
 </div>${extra}
 </div></div>
 ${c.live && c.status !== 0 ? `<div class="compose-wrap">${line('menu:profiles', 'square-terminal', 'Открыть сессию на ' + c.hostLabel, icon('chevron-right', 15), 'open-live')}</div>` : composer(c)}`
}
function panelHead(layout) {
  const name = panelName(s.panel)
  return `<header class="panel-top">
 ${layout.full ? btn('close', 'arrow-left', 'К диалогу') : ''}
 ${act('menu:plugins', toolMark(s.panel, 18) + `<b>${esc(name)}</b>` + icon('chevron-down', 13), 'panel-picker')}
 <div class="spacer"></div>
 ${s.panel === 'myness' ? btn('reload-devices', 'refresh-cw', 'Обновить', '', 16) : ''}
 ${small() ? '' : btn('full', layout.full ? 'minimize-2' : 'maximize-2', layout.full ? 'Рядом с чатом' : 'На весь экран', '', 16)}
 ${layout.full ? '' : btn('close', 'x', 'Закрыть панель', '', 18)}
 </header>`
}
function pluginBox(l) {
  return `<section class="toolpane ${l.full ? 'whole' : ''}">
 ${panelHead(l)}
 <div class="panel-body">${Object.hasOwn(originalPanels, s.panel) ? '<div id="plugin-rect"></div>' : s.panel === 'myness' ? myness() : extensions()}</div>
 </section>`
}
function overlay() {
  $('#overlay').innerHTML =
    `${s.nav ? '<div class="veil" data-a="back"></div><div class="drawer">' + sidebar() + '</div>' : ''}${s.popup ? '<div class="veil popveil" data-a="dismiss"></div><section role="dialog" class="menu menu-' + s.popup + '">' + menu(s.popup) + '</section>' : ''}`
}
function positionSlot(slot, q) {
  const target = $(q)
  if (!target) {
    slot.hidden = true
    return
  }
  const a = app.getBoundingClientRect(),
    b = target.getBoundingClientRect(),
    f = a.width / app.offsetWidth || 1
  slot.hidden = false
  Object.assign(slot.style, {
    left: (b.left - a.left) / f + 'px',
    top: (b.top - a.top) / f + 'px',
    width: b.width / f + 'px',
    height: b.height / f + 'px',
  })
}
function geometry() {
  positionSlot($('#plugslot'), '#plugin-rect')
  positionSlot($('#tty'), '#term-rect')
  if (s.terminal && !$('#tty').hidden) sizeTerminal()
}
function draw() {
  const scroll = $('#tree')?.scrollTop || 0
  const thread = $('.transcript')
  const save = thread && $('#shell').dataset.current === s.id ? thread.scrollTop : 0
  document.documentElement.classList.toggle('dark', s.dark)
  if (android() && ls.dark !== s.dark) {
    window.CoveAndroid.appearance(nativeTicket, s.dark)
    ls.dark = s.dark
  }
  renderLab()
  const l = getLayout(),
    c = current()
  app.className = [
    l.left ? 'show-left' : '',
    l.right ? 'show-right' : '',
    l.full ? 'full' : '',
    small() ? 'phone' : '',
    compact() ? 'compact' : '',
    width() < 390 ? 'tiny' : '',
    width() < 1120 ? 'medium' : '',
    s.view === 'solo' ? 'alone' : '',
  ].join(' ')
  app.style.setProperty('--lw', l.lw + 'px')
  app.style.setProperty('--rw', l.rw + 'px')
  app.style.setProperty('--zoom', s.scale)
  $('#shell').dataset.current = s.id
  $('#shell').innerHTML =
    `${l.left ? sidebar() + '<div class="resize l-grip" data-drag="left" role="separator"></div>' : l.rail ? focusRail() : ''}
 ${!l.full ? `<section class="main">${head(c, l)}${s.terminal ? '<div id="term-rect"></div>' : conversation(c)}</section>` : ''}
 ${l.right ? (!l.full ? '<div class="resize r-grip" data-drag="right" role="separator"></div>' : '') + pluginBox(l) : ''}`
  overlay()
  geometry()
  if ($('#tree')) $('#tree').scrollTop = scroll
  if ($('.transcript')) $('.transcript').scrollTop = save
  if ($('#draft')) growDraft($('#draft'))
  syncPanel()
  syncTerminal()
  animateArt()
  loadBody(c)
  if (s.live && s.panel === 'myness') syncMyness()
}
