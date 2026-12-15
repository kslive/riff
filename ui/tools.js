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
    .map(({ messages, draft, retry, submitting, ...safe }) => safe)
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
  const p = macs().find((m) => m.host === s.deviceHost) || hostOf(current())
  if (!p) return noMac()
  if (s.preview) return viewer(p)
  const list = macs()
    .map((m, i) =>
      act(
        'mh:' + i,
        icon(/book/i.test(m.name) ? 'laptop' : 'monitor', 14) +
          esc(m.name) +
          `<i class="led ${m.offline ? 'off' : ''}"></i>`,
        m === p ? 'on' : '',
      ),
    )
    .join('')
  return `<article class="myness"><div class="my-inner">
 <div class="mac-switch">${list}</div>
 <div class="my-targets">${act('desktop', `<i class="screen-art"></i>${icon('arrow-up-right', 15)}<strong>Рабочий стол</strong><small>${s.live ? 'Недоступно' : 'Весь экран'}</small>`, 'target')}
 ${act('simlist', `<i class="sim-art"></i>${icon('arrow-up-right', 15)}<strong>Симуляторы</strong><small>Только активные</small>`, 'target')}</div>
 <h4>Открытые симуляторы</h4>
 <div id="devices" class="device-grid">${s.live ? '<small>Проверяю устройства…</small>' : demoDevices[macs().indexOf(p)].map(([name, size, ico], i) => deviceRow(name, size, ico, i)).join('') || '<small>Нет запущенных устройств</small>'}</div>
 ${s.live ? '' : `<div class="app-search">${icon('search', 15)}<input type="search" id="appsearch" placeholder="Поиск приложений" aria-label="Поиск приложений">${btn('mygrid', s.list ? 'layout-grid' : 'list', 'Вид', '', 16)}</div><h4>Избранное</h4><div class="faves ${s.list ? 'as-list' : ''}">${['Aurora', 'Simulator', 'Sonar', 'Draft'].map((a, i) => act('fav:' + i, `<i class="app-icon a${i}">${icon(['audio-lines', 'smartphone', 'radio', 'feather'][i], 25)}</i><span>${a}</span>`, 'favorite')).join('')}</div>`}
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
    ? ls.activeDevice?.name
    : demoDevices[macs().indexOf(p)]?.[s.sim || 0]?.[0] || 'Aurora'
  return `<div class="viewer">
 <header>${btn('from-view', 'chevron-left', 'Все устройства')}<div><b>${esc(name)}</b><small><i class="led"></i>${esc(p.name)}</small></div><div class="spacer"></div>${btn('quality', 'ellipsis', 'Качество и статистика')}${btn('from-view', 'power', 'Отключиться', 'stop')}</header>
 <div class="monitor">${s.live ? '<img id="frame" hidden alt="Последний кадр устройства"><span id="loading">Загружаю кадр…</span>' : `<div class="bezel ${s.sim === 2 ? 'slim' : ''}">${recordArt(true)}</div>`}</div>
 <footer>${btn('rotate', 'rotate-ccw', 'Обновить')}${s.live ? hint(ls.activeDevice?.control ? 'Нажатия' : 'Просмотр') : btn('from-view', 'house', 'К устройствам')}<div class="spacer"></div>${act('quality', s.live ? 'Кадр PNG' : 'Авто', 'quality-picker')}${btn('full', s.full ? 'minimize-2' : 'maximize-2', 'Размер')}</footer></div>`
}
function extensions() {
  const items = macs().flatMap((p, i) =>
    (p.snapshot?.panels || []).map((v, j) => ({ ...v, mac: p.name, i, j })),
  )
  return `<article class="extra">${items.map((v) => `<section><h3>${esc(v.title)}</h3>${hint(v.mac + ' · ' + v.version)}${(v.rows || []).map((t) => `<div class="stat"><strong>${esc(t.label)}</strong><span>${esc(t.value)}</span></div>`).join('')}</section>`).join('') || '<p>Новые панели появятся здесь, когда Mac опубликует их для подключённых устройств.</p>'}</article>`
}
function menu(title) {
  const c = current(),
    p = hostOf(c)
  const h = (t) =>
    `<header><b>${esc(t)}</b><span class="spacer"></span>${btn('dismiss', 'x', 'Закрыть', '', 16)}</header>`
  switch (title) {
    case 'usage':
      return usageModal()
    case 'plugins':
      return (
        h('Плагины') +
        Object.keys(panels)
          .map((k) =>
            act(
              'toggle:' + k,
              toolMark(k) +
                `<span class="grow">${k === 'extensions' ? 'Свои панели' : panelName(k)}</span>` +
                (s.panel === k ? icon('check', 15) : ''),
              'line',
            ),
          )
          .join('') +
        line('full-current', 'maximize-2', 'На весь экран')
      )
    case 'context':
      return (
        h(c?.title || p?.name || 'Cove') +
        line('menu:connections', 'monitor', p?.name || 'Маки') +
        (c ? line('copy-context', 'folder', c.project || c.title, hint(c.branch || '')) : '') +
        line('terminal', 'square-terminal', 'Терминал')
      )
    case 'settings':
      return (
        h('Настройки') +
        line('dark', s.dark ? 'moon' : 'sun', 'Тема', hint(s.dark ? 'Тёмная' : 'Светлая')) +
        line('scale', 'type', 'Текст', hint(Math.round(100 * s.scale) + '%')) +
        line('menu:connections', 'monitor', 'Маки', hint(macs().length)) +
        line('menu:agents', 'bot', 'Агенты') +
        (edition === 'native'
          ? line('demo', 'panels-top-left', s.live ? 'Посмотреть пример' : 'К своим Макам')
          : '')
      )
    case 'agents':
    case 'models':
      return (
        h('Агенты') +
        (s.live
          ? profiles(p)
          : providers
              .map((name, i) =>
                act(
                  'agent:' + i,
                  agentIcon(name) +
                    `<span class="grow">${name}</span>` +
                    quotaTag(profileUsage(p, name)) +
                    (c?.provider === name ? icon('check', 15) : ''),
                  'line',
                ),
              )
              .join('')) +
        (c && !s.live && c.provider === 'Claude'
          ? line('menu:accounts', 'layers', 'Аккаунт Claude', hint(c.account + 1))
          : '')
      )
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
    case 'add':
      return (
        h('Добавить') +
        line('toggle:myness', 'smartphone', 'Симулятор') +
        line('toggle:progress', 'gauge', 'Прогресс') +
        line('menu:agents', 'workflow', 'Агент')
      )
    case 'more':
      return (
        h('Cove') +
        line('create', 'square-pen', 'Новая сессия') +
        line('menu:connections', 'monitor', 'Маки') +
        line('usage', 'gauge', 'Лимиты') +
        line('voice', 'mic', 'Голосовое управление') +
        line('menu:settings', 'settings', 'Настройки') +
        (edition === 'native' && !s.live ? line('pair', 'qr-code', 'Подключить Mac') : '')
      )
    case 'quality':
      return (
        h('Myness') +
        `<p>${s.live ? 'Передаётся текущий кадр выбранного устройства. Нажатия доступны на эмуляторах Android.' : 'Автоматическое качество · 2208 × 1840<br>Показан пример устройства.'}</p>`
      )
    case 'pair':
      return h('Подключить Mac') + pairing()
    case 'hostChats':
      return hostChats(macs()[s.target])
    case 'host':
      return (
        h(macs()[s.target]?.name || 'Mac') +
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
    p.profiles
      .map((profile, i) =>
        act(
          'run:' + i,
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
