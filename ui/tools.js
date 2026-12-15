let frameKind = '',
  panelVersion = 0,
  frameLoaded = false
function pluginData() {
  const macList = macs().map((p) => ({
    id: p.host,
    label: p.name,
    local: !!p.local,
    status: p.offline ? 'offline' : 'online',
  }))
  const runs = chats()
    .filter((c) => !c.local)
    .map(({ messages, draft, retry, submitting, files, inherited, ...safe }) => safe)
  return {
    runs,
    macs: macList,
    active: current()?.id,
    dark: s.dark,
    ask: s.ask,
    all: s.all,
    version: ++panelVersion,
  }
}
function postToPanel(body) {
  $('#plugslot iframe')?.contentWindow?.postMessage({ coveShell: 1, ...body }, '*')
}
function sendState() {
  if (frameLoaded) postToPanel({ state: pluginData() })
}
function syncPanel() {
  const node = $('#plugslot')
  const next = Object.hasOwn(originalPanels, s.panel) ? s.panel : ''
  if (frameKind !== next || node.dataset.live !== String(s.live)) {
    frameKind = next
    frameLoaded = false
    node.replaceChildren()
    node.dataset.live = String(s.live)
    if (!next) return
    const frame = document.createElement('iframe')
    frame.title = panelName(next)
    frame.setAttribute('sandbox', 'allow-scripts')
    frame.srcdoc = originalPanels[next].replace(
      '<html lang="en">',
      '<html lang="ru" class="' + (s.dark ? 'dark' : '') + '">',
    )
    node.append(frame)
  } else sendState()
}
window.addEventListener('message', async (event) => {
  if (
    !event.source ||
    event.source !== $('#plugslot iframe')?.contentWindow ||
    event.data?.covePanel !== 1
  )
    return
  const { op, seq, id, rev, answer } = event.data
  if (op === 'ready') {
    frameLoaded = true
    sendState()
    return
  }
  if (op === 'escape') return back()
  if (op === 'refresh') return s.live ? refreshAll() : sendState()
  const r = chats().find((c) => c.id === id)
  if (!r) return
  if (op === 'open') {
    postToPanel({ seq, result: { ok: true } })
    switchChat(r.id)
    closePanel()
    draw()
    return
  }
  if (op==='full-result'&&frameKind==='progress'&&typeof answer==='string'){
    if(!resultList(r).some(e=>e.id===answer))return postToPanel({seq,error:'Вложение недоступно'})
    postToPanel({seq,result:{opened:'tab'}});presentDoc(r,answer);return
  }
  if (op === 'preview' && frameKind === 'progress' && s.live && typeof answer === 'string') {
    try {
      const p = ls.peers.find((p) => p.host === r.hostId)
      if (!p || p.offline) throw Error('Мак с этим результатом недоступен')
      const result = await rpc(p, { type: 'preview', id: r.remote, ref: answer })
      if (event.source === $('#plugslot iframe')?.contentWindow) postToPanel({ seq, result })
    } catch (e) {
      if (event.source === $('#plugslot iframe')?.contentWindow) postToPanel({ seq, error: e.message })
    }
    return
  }
  if (op !== 'answer' || typeof answer !== 'string' || frameKind !== 'progress') return
  try {
    await giveAnswer(r, rev, answer)
    if (event.source === $('#plugslot iframe')?.contentWindow)
      postToPanel({ seq, result: { result: 'sent' } })
  } catch (e) {
    if (event.source === $('#plugslot iframe')?.contentWindow) postToPanel({ seq, error: e.message })
  }
})
async function giveAnswer(r, rev, answer) {
  if (!answer.trim() || rev !== r.rev || r.status !== 0) throw Error('Вопрос уже изменился')
  if (s.live) return liveAnswer(r, answer)
  r.rev++
  r.status = 1
  r.answer = answer
  r.updated = Date.now()
  r.note = 'Применяю ответ и проверяю переход.'
  r.draft = ''
  draw()
}
const demoDevices = [
  [
    ['Pixel Fold', '2208 × 1840', 'smartphone'],
    ['Pixel Tablet', '2560 × 1600', 'tablet'],
    ['iPhone 17 Pro', '393 × 852', 'smartphone'],
  ],
  [['iPad Pro', '1194 × 834', 'tablet']],
  [['Pixel 9', '1080 × 2424', 'smartphone']],
  [],
]
function myness() {
  const p=peer()
  if (!p) return noMac()
  if (s.preview) return viewer(p)
  return `<article class="myness"><div class="my-inner">
 <div class="my-host">${macGlyph(p,27)}<b class="grow">${esc(p.name)}</b>${hint(p.offline?'Нет связи':'В сети')}</div>
 <div class="my-targets">${act('desktop', `<i class="screen-art"></i>${icon('arrow-up-right', 15)}<strong>Рабочий стол</strong><small>${s.live ? 'Недоступно' : 'Весь экран'}</small>`, 'target')}
 ${act('simlist', `<i class="sim-art"></i>${icon('arrow-up-right', 15)}<strong>Симуляторы</strong><small>Только активные</small>`, 'target')}</div>
 <h4>Открытые симуляторы</h4>
 <div id="devices" class="device-grid ${s.live?'connected-devices':''}">${s.live ? '<small>Проверяю устройства…</small>' : demoDevices[macs().indexOf(p)].map(([name, size, ico], i) => deviceRow(name, size, ico, i)).join('') || '<small>Нет запущенных устройств</small>'}</div>
 ${s.live||p!==demoMacs[0] ? '' : `<div class="app-search">${icon('search', 15)}<input type="search" id="appsearch" placeholder="Поиск приложений" aria-label="Поиск приложений">${btn('mygrid', s.list ? 'layout-grid' : 'list', 'Вид', '', 16)}</div><h4>Избранное</h4><div class="faves ${s.list ? 'as-list' : ''}">${['Aurora', 'Simulator', 'Sonar', 'Draft'].map((a, i) => act('fav:' + i, `<i class="app-icon a${i}">${icon(['audio-lines', 'smartphone', 'radio', 'feather'][i], 25)}</i><span>${a}</span>`, 'favorite')).join('')}</div>`}
 </div></article>`
}
function deviceRow(name, size, ico, i) {
  return act(
    'dev:' + i,
    `<i>${icon(ico, 17)}</i><span class="grow"><b>${esc(name)}</b>${hint(size)}</span>${icon('chevron-right', 13)}`,
    'device-row',
  )
}
function viewer(p) {
  const name = s.live
    ? [ls.activeDevice?.name,ls.activeDevice?.detail].filter(Boolean).join(' · ')
    : demoDevices[macs().indexOf(p)]?.[s.sim || 0]?.[0] || 'Aurora'
  return `<div class="viewer">
 <header>${btn('from-view', 'chevron-left', 'Все устройства')}<div><b>${esc(name)}</b><small><i class="led"></i>${esc(p.name)}</small></div><div class="spacer"></div>${btn('quality', 'ellipsis', 'Качество и статистика')}${btn('from-view', 'power', 'Отключиться', 'stop')}</header>
 <div class="monitor">${s.live ? '<img id="frame" hidden alt="Последний кадр устройства"><span id="loading">Загружаю кадр…</span>' : `<div class="bezel ${s.sim === 2 ? 'slim' : ''}">${recordArt(true)}</div>`}</div>
 <footer>${btn('rotate', 'rotate-ccw', 'Обновить')}${s.live ? hint(ls.activeDevice?.control ? 'Тапы и свайпы' : 'Просмотр') : btn('from-view', 'house', 'К устройствам')}<div class="spacer"></div>${act('quality', 'Авто', 'quality-picker')}${btn('full', s.full ? 'minimize-2' : 'maximize-2', 'Размер')}</footer></div>`
}
function menu(title) {
  const c = current(),
    p = popupMac()
  const h = (t) =>
    `<header><b class="grow">${esc(t)}</b><span class="spacer"></span>${btn('dismiss', 'x', 'Закрыть', '', 16)}</header>`
  switch (title) {
    case 'chatMenu':case 'library':case 'destination':case 'folderForm':return libraryMenu(title)
    case 'access':case 'status':case 'effort':case 'mcp':return commandSettings(title,c,p)
    case 'hubProfiles':case 'hubModels':case 'hubTargets':return hubMenu(title)
    case 'workers':return workersMenu(c)
    case 'team':return teamMenu(c,p)
    case 'tabSwitcher':return tabSwitcher(c,p)
    case 'documents':return fileListMenu(c)
    case 'updates':return versions()
    case 'usage':
      return usageModal()
    case 'plugins':
    case 'placement':
      return pluginMenu(title)
    case 'settings':
      return settingsScreen()
    case 'agents':return agentPicker(p,c)
    case 'models':return modelMenu(c,p)
    case 'accounts':
      return h('Профиль Claude') + claudePicker(p, c)
    case 'connections':
      return (
        h('Маки') +
        macs()
          .map((m, i) =>
            act(
              'machine:' + i,
              macGlyph(m) +
                `<span class="grow">${esc(m.name)}</span>` +
                hint(m.offline ? 'Нет связи' : 'В сети'),
              'line',
            ),
          )
          .join('') +
        line('pair', 'qr-code', 'Подключить Mac') +
        nearbyList()
      )
    case 'profiles':
      return (
        h(macs()[s.creating]?.name || p?.name || 'Новая сессия') + profiles(macs()[s.creating] || p)
      )
    case 'add':return attachMenu(c)
    case 'branch':return branchMenu(c)
    case 'projectFiles':return projectFilesMenu(c)
    case 'contextUsage':return contextCard(c)
    case 'quality':
      return (
        h('Myness') +
        `<p>${s.live ? 'Кадры обновляются автоматически, пока открыт просмотр. На эмуляторах Android работают касания, удержание и свайпы.' : 'Автоматическое качество · 2208 × 1840<br>Показан пример устройства.'}</p>`
      )
    case 'pair':
      return h('Подключить Mac') + pairing()
    case 'hostChats':
      return hostChats(macs()[s.target])
    case 'host':
      return (
        h(macs()[s.target]?.name || 'Mac') +
        line('lib-custom:'+s.target,'pencil','Оформление Мака')+
        line('create:' + s.target, 'plus', 'Новая сессия') +
        line('mh:' + s.target, 'smartphone', 'Симуляторы') +
        (s.live ? line('disconnect', 'link-2-off', 'Отключить Mac') : '')
      )
    default:
      return h('Cove')
  }
}
function profiles(p) {
  if (!p) return line('pair', 'qr-code', 'Подключить Mac')
  return (
    orderedProfiles(p)
      .map((profile) =>
        act(
          'run:' + profile.i,
          (profile.id === 'shell' ? icon('square-terminal') : agentIcon(profile.label)) +
            `<span class="grow">${esc(profile.label)}</span>` +
            quotaTag(profileUsage(p, profile.label, profile), true) +
            icon('chevron-right', 14),
          'line',
        ),
      )
      .join('') || '<p>Для этого подключения запуск программ не разрешён.</p>'
  )
}
