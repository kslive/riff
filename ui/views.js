function navPanel(k) {
  return act(
    'toggle:' + k,
    toolMark(k, 20) + `<span class="grow">${esc(panelName(k))}</span>` + signalTail(k),
    'nav-tool ' + (s.panel === k ? 'opened' : ''),
    signalTitle(k),
  )
}
function chatMark(c) {
  return c.permission ||
    c.offer?.status === 'offered' ||
    (!c.parent && workersOf(c).some((m) => m.permission || m.status === 0))
    ? mark(0)
    : c.failed
      ? `<span class="failed-state" title="${tr("Остановлено или завершено с ошибкой")}">` +
        icon('circle-stop', 15) +
        '</span>'
      : mark(c.status)
}
function row(c) {
  const f = profileOf(c), p = hostOf(c)
  const selected = c.id === s.id
  const unread = showResultDot(c, p)
  const pinned = pinnedChat(c)
  const tail = unread
    ? resultDot
    : c.status < 3 || c.offer?.status === 'offered' ||
        workersOf(c).some((m) => m.permission || m.status === 0)
      ? chatMark(c)
      : pinned ? '' : hint(since(c.updated))
  return act(
    'chat:' + c.id,
    agentIcon(f ? profileLogo(f) : c.provider, 16) + accountMark(p, f) +
      `<span class="grow">${esc(c.title)}</span>` +
      (pinned ? '<span class="tiny-pin">' + icon('pin', 12) + '</span>' : '') +
      tail,
    'chat-row ' + (c.parent ? 'is-child ' : '') + (selected ? 'active' : ''),
    c.title + ' · ' + (codexNumber(p, f) ? accountLabel(p, f) : c.provider) +
      (unread ? ' · ' + tr("Новый результат") : ''),
  )
}
function pendingMac(p) {
  return `<section class="mac-group mac-loading" data-mac="${esc(p.host)}" aria-busy="true" aria-label="${tr('Открываю чаты…')}">
    <div class="mac-row"></div><div class="load-chat"></div><div class="load-chat"></div>
  </section>`
}
function macList(p, i) {
  if (openingPeer(p)) return pendingMac(p)
  const match = (row) => !s.search || row.toLowerCase().includes(s.search.toLowerCase())
  const matches = chats().filter(
    (c) => c.hostId === p.host && match([p.name, c.provider, c.project, c.title].join(' ')),
  )
  const activity = branchActivity(p, matches)
  const hide = s.folded.has(p.host) && !s.search
  const signal = branchSignal(hide && activity.get(''))
  const entries = hide ? '' : folderRows(p, i, matches, activity)
  const terminals = Array.from(ls.sessions.values()).filter(
    (t) => !t.chatId && t.p === p && match(p.name + ' ' + t.profile.label),
  )
  if (s.search && !entries.length && !terminals.length && !match(p.name)) return ''
  return `<section class="mac-group" data-mac="${esc(p.host)}">
 <div class="mac-row">${act('lib-custom:' + i, macGlyph(p, macLayout() ? 15 : 25), 'mac-avatar', tr("Оформление · ") + p.name)}${act('fold:' + i, `<span class="grow">${esc(p.name)}</span>` + signal.html + icon(hide ? 'chevron-right' : 'chevron-down', 13), 'mac-label', p.name + signal.label + (p.offline ? tr(" · Нет связи") : p.retrying ? ' · ' + tr("Восстанавливаю связь…") : ''))}${btn('lib-add:' + i, 'plus', tr("Добавить на ") + p.name, 'new-here', 16)}</div>
 ${hide ? '' : entries + terminals.map((t) => act('resume:' + t.sid, icon('square-terminal', 16) + `<span class="grow">${esc(t.profile.label)}</span>` + (t.closed ? hint(tr("выход")) : ' '), 'chat-row ' + (t === s.terminal ? 'active' : ''))).join('') + (!entries.length && !terminals.length ? act('create:' + i, p.offline ? tr("Нет связи") : tr("Новая сессия"), 'empty-row') : '')}
 </section>`
}
// Hold the visible Mac in place if a still-loading group above it grows.
// There is no layout read on the ordinary snapshot path.
function treePosition() {
  const tree = $('#tree')
  const top = tree?.scrollTop || 0
  if (!top || !tree.querySelector('.mac-loading')) return { top }
  const edge = tree.getBoundingClientRect().top
  const group = tree.children[firstVisibleRow(tree.children, edge)]
  return { top, group, offset: group?.getBoundingClientRect().top - edge }
}
function restoreTree({ top, group, offset }) {
  const tree = $('#tree')
  if (!tree) return
  if (group && group.parentElement === tree) {
    const delta = group.getBoundingClientRect().top - tree.getBoundingClientRect().top - offset
    if (Math.abs(delta) >= 1) tree.scrollTop += delta
  } else if (tree.scrollTop !== top) tree.scrollTop = top
}
function sidebar() {
  const tree = macs().map(macList).join('')
  return `<aside class="sidebar">
 <div class="sidebar-top"><div class="brand">${logo()}</div><span class="spacer"></span>${macLayout() && !mobilePrimary() ? act('pair', icon('monitor', 16) + icon('plus', 10), 'btn add-mac', tr("Подключить Mac")) : ''}${btn('left', 'panel-left', tr("Скрыть список Маков"), '', 17)}${btn('create', 'square-pen', tr("Новый чат"), '', 17)}</div>
 <div class="find">${icon('search', 15)}<input id="find" type="search" autocomplete="off" placeholder="${tr("Поиск")}" value="${esc(s.search)}" aria-label="${tr("Поиск по Макам и чатам")}">${s.search ? btn('clear', 'x', tr("Очистить"), '', 14) : android() ? '' : '<kbd>⌘ K</kbd>'}</div>
 <div class="nav-tools">${leftShortcuts()}</div>
 ${macLayout() ? '' : `<div class="macs-title"><span>${tr("Маки")}</span>${mobilePrimary() ? '' : btn('pair', 'plus', tr("Добавить Mac"), '', 16)}</div>`}
 <div id="tree" role="navigation" aria-label="${tr("Маки и чаты")}">${tree || (s.search ? `<div class="empty-row">${tr("Совпадений нет")}</div>` : line('pair', 'qr-code', tr("Подключить Mac")))}</div>
 ${usageSidebar()}<footer>${btn('menu:settings', 'settings', tr("Настройки"), '', 17)}${btn('dark', s.dark ? 'sun' : 'moon', tr("Сменить тему"), '', 17)}${cliBadge()}<span class="spacer"></span>${wakeButton()}
 ${edition === 'native' && !s.live && !desktop() ? act('pair', tr("Подключить Mac"), 'link') : ''}
 </footer></aside>`
}
function head(c, layout) {
  const t = s.terminal,
    p = t?.p || (!c && ls.restoreTarget ? null : hostOf(c))
  return `<header class="topbar">
 ${compactTabs(layout) && c && (t || selectedDoc(c)) ? btn('doc-focus:chat', 'arrow-left', tr("К чату"), '', 19) : layout.left || layout.rail ? '' : btn('left', 'panel-left', tr("Маки"), '', 19)}
 ${headContent(c, p, t, layout)}
 <div class="spacer"></div>
 ${shelf('top')}
 ${headActions(c, p, t)}
 ${panelButton()}
 </header>`
}
function composer(c) {
  const f = profileOf(c), p = hostOf(c)
  const queue = c.agentChat && queueMode(c)
  const transcript = s.voice
    ? voiceStage()
    : `<textarea id="draft" rows="1" autocapitalize="off" autocomplete="off" placeholder="${draftHint(queue)}" aria-label="${tr("Сообщение")}">${textareaText(c.draft)}</textarea>
 <div class="compose-tools">${!c.live || c.agentChat ? btn('file-choose', 'plus', tr("Прикрепить файл"), '', 19) : ''}
 ${!c.live || c.agentChat ? permissionButton(c) : ''}
 ${c.agentChat ? '<span id="queue-shortcut" data-independent></span>' : ''}
 <span class="spacer"></span>
 ${!c.live || c.agentChat ? act('menu:models', agentIcon(f ? profileLogo(f) : c.provider, 16) + accountMark(p, f) + `<span>${esc(composerModel(c, f))}${c.account ? ' · ' + (c.account + 1) : ''}</span>` + icon('chevron-down', 13), 'model-choice', codexNumber(p, f) ? accountLabel(p, f) : '') : ''}
 ${contextMeter(c)}${btn('voice', 'mic', voiceMode() ? tr("Команда или диктовка") : tr("Диктовка"), '', 18)}
 ${btn('send', queue ? 'list-end' : 'arrow-up', sendLabel(queue), 'send', 18)}</div>`
  return `<div class="compose-wrap">${c.live ? jumpButton() : ''}<div id="jobs" data-independent></div><div id="worker-area">${workerDock(c)}</div>${c.agentChat ? '<div id="chat-queue" data-independent></div>' : ''}<div class="composer">${replyBanner(c)}${attachments(c)}${c.plan ? act('mode:default', icon('list-checks', 14) + tr("Планирование") + icon('x', 13), 'delegate-chip plan-active', tr("Выйти из планирования")) : ''}${transcript}</div>
 <div class="context-bar">${!c.live || c.agentChat ? checkoutControls(c) : ''}<span class="spacer"></span><span id="worker-active">${teamControl(c)}</span></div></div>`
}
function workItem(ic, t, meta, a) {
  const content =
    icon(ic, 15) +
    '<span class="grow">' +
    esc(t) +
    '</span><span class="meta">' +
    esc(meta) +
    '</span>' +
    icon('check', 15)
  return a ? act(a, content, 'work-item') : '<div class="work-item">' + content + '</div>'
}
function sampleResult(c) {
  if (c.formatted) return exampleAnswer()
  if (c.teamExample) return `<p>${tr("Звук в фоне проверен. Идёт проверка поворота и внешнего экрана.")}</p>`
  if (c !== demos[0]) return `<p>${esc(c.note)}</p>`
  return `<p>${tr("Собрал плеер. Обложка движется в ритм эфира, а при сгибе звук продолжает играть.")}</p>
 <div class="artifact">
 ${recordArt()}
 <div class="asset-caption">${icon('smartphone', 15)}<span class="grow">Pixel Fold </span>${act('viewer', tr("Открыть в Myness") + icon('arrow-up-right', 14), 'inline')}</div>
 </div>`
}
function conversation(c) {
  if (!c) return welcome()
  if (c.sample)
    return `<div class="transcript"><div class="thread">${branchNote(c)}${c.inherited ? '<div class="agent-text">' + esc(c.inherited) + '</div>' : ''}${c.messages.length ? c.messages.map((v, i) => '<div class="bubble">' + esc(v) + '</div>').join('') : c.fromChat ? '' : '<div class="new-agent">' + agentIcon(c.provider, 30) + '<h2>' + esc(c.provider) + '</h2>' + hint(c.hostLabel) + '</div>'}</div></div>${composer(c)}`
  if (c.agentChat) return realConversation(c)
  const hero = c === demos[0]
  const steps = c.live
    ? c.note
      ? `<p>${esc(c.note)}</p>`
      : ''
    : `<div class="tools">${act('steps', icon(s.actionsOpen ? 'chevron-down' : 'chevron-right', 15) + tr("Работал ") + (hero ? tr("2 мин 18 с") : tr("1 мин 24 с")), 'elapsed')}
 ${s.actionsOpen ? workItem('search', tr("Проверил структуру"), c.project) + (hero ? workItem('file-code', 'PlayerScreen.kt', '+84 −12') + workItem('terminal', tr("Проверил плеер"), tr("18 тестов"), 'doc-show:D3') : workItem('code-xml', tr("Обновил компоненты"), '+116 −32')) : ''}</div>`
  const extra = c.messages.map((v, i) => `<div class="bubble">${esc(v)}</div>`).join('')
  return `<div class="transcript"><div class="thread">
 ${c.prompt ? `<div class="bubble">${esc(c.prompt)}</div>` : ''}
 ${c.teamExample ? '' : steps}
 <div class="reply">
 ${c.live ? liveResult(c) : sampleResult(c)}
 </div>${branchNote(c)}${extra}
 </div></div>
 ${c.live ? `<div class="compose-wrap">${line('menu:profiles', 'square-pen', tr("Новый чат на ") + c.hostLabel, icon('chevron-right', 15), 'open-live')}</div>` : composer(c)}`
}
function panelHead(layout) {
  if (s.panel === 'myness' && s.preview) {
    const d = ls.activeDevice,
      p = peer()
    const label = d?.desktop
      ? d.example === 'display'
        ? p?.name || d.name
        : d.name
      : d?.name || demoDevices[macs().indexOf(p)]?.[s.sim || 0]?.[0]
    return `<header class="panel-top viewing">${btn('from-view', 'arrow-left', tr("К источникам Myness"))}<b class="grow">${esc(label || p?.name || 'Myness')}</b>${s.live && !d?.control ? hint(tr("Просмотр")) : ''}
      ${small() ? '' : btn('full', layout.full ? 'minimize-2' : 'maximize-2', layout.full ? tr("Рядом с чатом") : tr("На весь экран"), '', 16)}${btn('close', 'x', tr("Закрыть Myness"), '', 18)}</header>`
  }
  const name = panelName(s.panel)
  return `<header class="panel-top">
 ${layout.full && small() ? btn('left', 'panel-left', tr("Маки")) : ''}${layout.full ? btn('close', 'arrow-left', tr("К диалогу")) : ''}
 ${s.panel === 'tasks' ? toolMark('tasks', 21) + `<b>${tr("Задачи")}</b>` : act('menu:plugins', toolMark(s.panel, 21) + `<b>${esc(name)}</b>` + icon('chevron-down', 13), 'panel-picker', signalTitle(s.panel))}
 <div class="spacer"></div>
 ${s.panel === 'myness' && s.live && !s.preview ? btn('reload-devices', 'refresh-cw', tr("Обновить"), '', 16) : ''}
 ${small() || s.panel === 'tasks' ? '' : btn('full', layout.full ? 'minimize-2' : 'maximize-2', layout.full ? tr("Рядом с чатом") : tr("На весь экран"), '', 16)}
 ${layout.full ? '' : btn('close', 'x', tr("Закрыть панель"), '', 18)}
 </header>`
}
function pluginBox(l) {
  return `<section class="toolpane ${l.full ? 'whole' : ''}">
 ${panelHead(l)}${l.full ? updateSlot : ''}
 <div class="panel-body">${Object.hasOwn(originalPanels, s.panel) ? '<div id="plugin-rect"></div>' : s.panel === 'myness' ? myness() : s.panel === 'power' ? '<div id="power-panel" data-independent></div>' : extensions()}</div>
 </section>`
}
const utilityMenus = new Set([
  'library', 'chatMenu', 'chatName', 'chatDelete', 'folderForm', 'destination', 'host', 'hostChats',
  'connections', 'add', 'context', 'accounts',
])
function overlay() {
  reportAlertFocus()
  scheduleResultRead()
  if (
    !['profiles', 'hubProfiles'].includes(s.popup) &&
    !(s.popup === 'settings' && s.prefPage === 'agents')
  )
    catalogUI = null
  if (!s.popup || s.popup === 'settings') origin = null
  const restoreWorker = workerScroll()
  const pos = $('.preferences-body')?.scrollTop || 0
  const panelScroll = $('.menu-plugins .plugin-rows')?.scrollTop || 0
  const limits = $('.usage-cards')
  const lastLimit = limits?.dataset.limits,
    limitTop = limits?.scrollTop,
    limitLeft = $('.usage-macs')?.scrollLeft
  uiTree.patch(
    $('#overlay'),
    `${s.nav ? '<div class="veil" data-a="back"></div><div class="drawer">' + sidebar() + '</div>' : ''}${s.popup === 'settings' || (s.prefs && s.popup) ? settingsScreen() : ''}${s.popup && s.popup !== 'settings' ? '<div class="veil popveil" data-a="dismiss"></div><section role="dialog" class="menu menu-' + s.popup + (utilityMenus.has(s.popup) ? ' utility-menu' : '') + '">' + menu(s.popup) + '</section>' : ''}`,
  )
  if ($('.preferences-body')) $('.preferences-body').scrollTop = pos
  if ($('.menu-plugins .plugin-rows')) $('.menu-plugins .plugin-rows').scrollTop = panelScroll
  positionPopup(restoreWorker)
  const entry = $('.catalog-models .selected, .menu-models .model-rows .selected')
  if (entry && entry.parentElement.__active !== entry) {
    const box = entry.parentElement
    box.__active = entry
    const top = entry.offsetTop - box.offsetTop
    if (top < box.scrollTop || top + entry.offsetHeight > box.scrollTop + box.clientHeight)
      box.scrollTop = Math.max(0, top - (box.clientHeight - entry.offsetHeight) / 2)
  }
  const cards = $('.usage-cards'),
    strip = $('.usage-macs')
  if (cards) {
    if (lastLimit && cards.dataset.limits === lastLimit) {
      cards.scrollTop = limitTop
      if (strip) strip.scrollLeft = limitLeft || 0
    } else {
      cards.scrollTop = 0
      const current = strip?.querySelector('.selected')
      if (current && strip.scrollWidth > strip.clientWidth)
        strip.scrollLeft =
          current.offsetLeft - strip.offsetLeft - (strip.clientWidth - current.offsetWidth) / 2
    }
  }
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
  sizeCommands()
  positionSlot($('#plugslot'), '#plugin-rect')
  positionSlot($('#docslot'), '#doc-rect')
  positionSlot($('#tty'), '#term-rect')
  const term = $('#tty')
  if (s.terminal && !term.hidden) {
    sizeTerminal()
  }
}
function draw(resizing = false) {
  if (ls.restoreTarget && !ls.restoring && !ls.starting) resumeWorkspace()
  syncPowerVisibility()
  if (edition === 'design') {
    document.body.classList.toggle('mac-mode', macLayout())
    document.body.classList.toggle('full-screen', macLayout())
  }
  if (!s.popup) s.prefs = false
  if (s.panel?.startsWith('ext.') && !customPlugin(s.panel)) closePanel()
  if ($('.myness')) {
    const p = macs().find((v) => v.host === $('.myness').dataset.host)
    if (p) myState(p).scroll = $('.myness').scrollTop
  }
  const scroll = treePosition()
  const editing =
    document.activeElement?.id === 'draft' && $('#shell').dataset.current === s.id && !s.popup && !s.nav
      ? [document.activeElement.selectionStart, document.activeElement.selectionEnd]
      : null
  const room = s.assistant ? 'assistant-' + assistantRoom()?.key : s.id
  const entering = !s.assistant && !!s.id && s.enterChat === s.id
  s.enterChat = ''
  const before = entering ? { room, bottom: true } : savePosition($('.transcript'), desktop())
  document.documentElement.classList.toggle('dark', s.dark)
  document.documentElement.style.colorScheme = s.dark ? 'dark' : 'light'
  if (desktop() && ls.dark !== s.dark) {
    window.webkit?.messageHandlers?.chrome?.postMessage(s.dark ? 'dark' : 'light')
    ls.dark = s.dark
  }
  if (android() && ls.dark !== s.dark) {
    window.CoveAndroid.appearance(nativeTicket, s.dark)
    ls.dark = s.dark
  }
  renderLab()
  app.dataset.renderedWidth = width()
  app.dataset.motion = iconMotion()
  const l = getLayout(),
    c = current()
  if (s.live && c && !c.local) remember('recent', { host: c.hostId, chat: c.id })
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
  if (macLayout()) app.style.setProperty('--chat-size', Math.round(s.scale * 12) + 'px')
  else app.style.removeProperty('--chat-size')
  const shell = $('#shell')
  shell.dataset.current = s.id
  uiTree.patch(
    shell,
    s.live && (ls.starting || !ls.peers.length) && !s.assistant && !s.terminal && !s.panel
      ? welcomeStart(updateSlot)
      : `${l.left ? sidebar() + '<div class="resize l-grip" data-drag="left" role="separator"></div>' : l.rail ? focusRail() : ''}
 ${!l.full ? `<section class="main">${s.assistant ? assistantScreen(l) : head(c, l) + updateSlot + workArea(c) + shelf('bottom')}</section>` : ''}
 ${l.right ? (!l.full ? '<div class="resize r-grip" data-drag="right" role="separator"></div>' : '') + pluginBox(l) : ''}${shelf('right')}`,
  )
  paintUpdateBanner()
  if (s.voice || assistantState.listening) animateVoice()
  const real = $('.real-thread')
  if (desktop()) {
    // Keep the Mac chat at its last painted size until savePosition has
    // read it. Otherwise WebKit wraps the old rows and clamps scrollTop
    // before the resize event, then wraps them again as the rails change.
    shell.style.width = real ? l.w + 'px' : ''
    shell.style.height = real ? app.clientHeight + 'px' : ''
  }
  if (real && c) {
    // Resizing an existing thread only reflows it. Do not parse the
    // whole history window again for each pixel dragged.
    if (!resizing || !desktop() || entering || real.__chat !== c.id || !real.firstElementChild)
      paintMessages(real, c, before)
    updateJobs(c)
  }
  overlay()
  restoreTree(scroll)
  if ($('.myness') && peer()) $('.myness').scrollTop = myState(peer()).scroll
  if ($('.transcript')) {
    const view = $('.transcript')
    view.__room = room
    view.onscroll = onThreadScroll
    if (s.terminal?.reveal && $('#term-rect')) {
      view.scrollTop = view.scrollHeight
      s.terminal.reveal = false
    }
  }
  if ($('#assistant-note')) growDraft($('#assistant-note'))
  const draft = $('#draft')
  if (draft) {
    growDraft(draft)
    commandMenu(draft)
    if (entering && !s.popup && !s.nav && !s.preview) {
      // Restoring an unsent draft isn't typing. Follow the newest page
      // from the Mac until the user actually edits or scrolls away.
      draft.__entryValue = draft.value
      draft.focus({ preventScroll: true })
      draft.setSelectionRange(draft.value.length, draft.value.length)
      draft.scrollTop = draft.scrollHeight
    } else if (editing && document.activeElement !== draft) {
      draft.focus({ preventScroll: true })
      draft.setSelectionRange(...editing)
    }
  }
  const view = $('.transcript')
  followKeyboard(view)
  if (view) restorePosition(view, before, s.assistant ? null : c)
  geometry()
  syncPanel()
  syncVisuals()
  syncPhotos()
  syncTerminal()
  syncDoc()
  animateArt()
  if (!s.assistant) loadBody(c)
  scheduleStream()
  if (s.live && s.panel === 'myness') syncMyness()
  powerPanel.sync()
}
