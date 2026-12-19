// Launches and frames are scoped to the Mac selected by the conversation.
const mynessStates = new Map()
function myState(p) {
  if (!mynessStates.has(p.host)) mynessStates.set(p.host, { query: '', selected: '', scroll: 0 })
  return mynessStates.get(p.host)
}
const sampleApps = () => [
  ['Aurora', 'audio-lines', '#8456fc'],
  ['Safari', 'compass', '#2384f6'],
  ['Xcode', 'hammer', '#297bec'],
  [tr("Заметки"), 'notebook-pen', '#d29922'],
  [tr("Терминал"), 'square-terminal', '#30313a'],
  ['Finder', 'folders', '#178eec'],
  [tr("Фото"), 'images', '#b34dc3'],
  [tr("Музыка"), 'music-2', '#ff375a'],
  [tr("Календарь"), 'calendar-check', '#db454c'],
  [tr("Системные настройки"), 'settings', '#707887'],
  [tr("Редактор"), 'file-code', '#1b9591'],
  [tr("Просмотр"), 'image', '#3a76bd'],
]
function localSimulatorsOnly(p) {
  return s.live && desktop() && !!p?.local
}
function desktopOn(p) {
  if (localSimulatorsOnly(p)) return null
  if (s.live) return p?.desktop || null
  const i = macs().indexOf(p)
  const ids =
    [
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      [3, 5, 7, 4, 1, 2, 11, 8, 9],
      [4, 7, 6, 1, 3, 0, 9, 5],
      [2, 1, 3, 5, 9, 4],
    ][i] || []
  const samples = sampleApps()
  const apps = ids.map((n, j) => {
    const [name, ic, tone] = samples[n]
    const windows =
      n === 1 && i === 0
        ? [tr("Aurora — Эфир"), tr("Документация")].map((name, k) => ({ id: 'w' + k, name }))
        : []
    return { id: 'a' + n, name, ic, tone, windows, running: j < 3 }
  })
  return { capture: true, screens: [{ id: 'd0', name: tr("Весь экран"), detail: '2560 × 1600' }], apps }
}
function macAppIcon(a) {
  if (a?.icon && /^[a-z0-9+/=]+$/i.test(a.icon))
    return `<img class="mac-app-art" alt="" src="data:image/png;base64,${a.icon}">`
  const tone =
    a?.tone || ['#596ddc', '#139398', '#8b5dc6', '#3274bd', '#525661'][(a?.name || '').length % 5]
  return `<i class="mac-app-art" style="--art:${tone}">${
    a?.ic
      ? icon(a.ic, 22)
      : esc(
          Array.from(a.name || '')
            .slice(0, 1)
            .join(''),
        )
  }</i>`
}
function macApps(p) {
  const d = desktopOn(p),
    state = myState(p)
  if (!d) return ''
  const q = state.query.toLocaleLowerCase().trim()
  const app = d.apps.find((a) => a.id === state.selected)
  if (app && app.windows.length > 1) {
    return `<div class="my-windows"><header>${btn('my-close', 'chevron-left', tr("Все приложения"))}${macAppIcon(app)}<b>${esc(app.name)}</b></header>${app.windows.map((w) => line('my-window:' + w.id, 'app-window', w.name, icon('chevron-right', 14))).join('')}</div>`
  }
  const list = d.apps
    .filter((a) => a.name.toLocaleLowerCase().includes(q))
    .sort((a, b) => Number(!!b.running) - Number(!!a.running))
  return `<div class="mac-app-grid">${list
    .map((a) =>
      act(
        'my-app:' + a.id,
        macAppIcon(a) +
          '<span>' +
          esc(a.name) +
          '</span>' +
          (a.running ? `<i class="app-running" title="${tr("Открыто")}"></i>` : '') +
          icon('chevron-right', 13),
        'app-tile',
        a.name + (a.windows.length > 1 ? tr(" · Выбрать окно") : a.running ? tr(" · Открыто") : tr(" · Открыть")),
      ),
    )
    .join('')}</div>${list.length ? '' : `<p class="my-empty">${tr("Ничего не найдено")}</p>`}`
}
function surfaceSection(p) {
  if (localSimulatorsOnly(p)) return ''
  const d = desktopOn(p)
  if (!d)
    return p.snapshot?.desktop?.unavailable
      ? `<small>${tr("Не удалось загрузить приложения")}</small>`
      : p.snapshot?.desktop?.available
        ? `<small>${tr("Загружаю приложения…")}</small>`
        : ''
  const st = myState(p)
  return `<section class="app-section"><div class="find app-filter">${icon('search', 15)}<input type="search" value="${esc(st.query)}" id="app-filter" spellcheck="false" aria-label="${tr("Поиск приложений")}" placeholder="${tr("Поиск приложений")}"><div id="clear-apps">${st.query ? btn('my-clear', 'x', tr("Очистить поиск"), '', 14) : ''}</div></div>
 <div id="mac-apps">${macApps(p)}</div></section>`
}
function showScreens(p) {
  const d = desktopOn(p)
  if (!d || d.capture === false) return ''
  return d.screens
    .map((v, i) =>
      act(
        'my-screen:' + v.id,
        icon('monitor', 16) + (d.screens.length > 1 ? esc(v.name) : tr("Весь экран")),
        'show-screen',
        v.name + ' · ' + v.detail,
      ),
    )
    .join('')
}
function screenAccessSource(p) {
  return p.desktop?.source === 'riff-host' ? 'riff-host' : 'Riff'
}
function screenAccessHint(p, source = screenAccessSource(p)) {
  return tr("Разреши запись экрана для ") + source + tr(" на Маке ") + p.name
}
function screenAccessCard(p) {
  const d = desktopOn(p)
  if (!s.live || p.offline || d?.capture !== false) return ''
  const access = d.screenAccess
  const supported = ['notGranted', 'needsSettings', 'requesting', 'granted'].includes(access)
  const sending = myState(p).accessPending === 'request' || access === 'requesting'
  const granted = access === 'granted'
  const note = !supported
    ? tr("Обнови Riff на ") + p.name + tr(", чтобы запросить доступ. Симуляторы доступны отдельно.")
    : granted
      ? tr("Доступ разрешён. Пока не удалось получить список окон.")
      : sending
        ? tr("Подтверди запись экрана в macOS на ") + p.name + ' · ' + screenAccessSource(p)
        : screenAccessHint(p) + tr(". Для симуляторов доступ не нужен.")
  const label = access === 'needsSettings' ? tr("Открыть настройки") : tr("Запросить доступ")
  const ask = supported && !granted && !sending
  return `<section class="my-access" aria-live="polite">
    ${icon('screen-share', 17)}<div><b>${tr("Окна и экран")}</b>
    <p>${esc(note)}</p>
    ${ask ? act('my-access', esc(label), 'my-access-cta', label + ' · ' + p.name) : ''}
    ${supported ? act('my-recheck', esc(tr("Проверить снова")), 'my-recheck') : ''}
    </div></section>`
}
async function checkScreenAccess(p, request) {
  const st = myState(p)
  const active = () =>
    peer() === p && s.panel === 'myness' && !s.preview && $('.myness')?.dataset.host === p.host
  if (st.accessPending || !s.live || !active() || p.offline) return
  const d = desktopOn(p)
  if (!d || d.capture !== false || !d.screenAccess) return
  if (request && !['notGranted', 'needsSettings'].includes(d.screenAccess)) return
  st.accessPending = request ? 'request' : 'check'
  try {
    if (request) {
      const result = await rpc(p, { type: 'myness_request_access', permission: 'screenRecording' })
      if (!active()) return
      const state = result?.desktop?.screenRecording
      if (state === 'settingsOpened') toast(tr("Открыты настройки на ") + p.name)
      else if (state === 'requesting') toast(tr("Подтверди запись экрана в macOS на ") + p.name)
      else if (state !== 'granted' && state !== 'needsSettings') throw Error('access unavailable')
    }
    if (p.loading) await p.loading
    if (active()) await refreshOne(p, true)
  } catch {
    if (active()) toast(tr("Не удалось проверить доступ к экрану на ") + p.name)
  } finally {
    st.accessPending = false
    if (active()) {
      if (p.desktop?.capture) toast(tr("Можно просматривать окна на ") + p.name)
      draw()
    }
  }
}
function myness() {
  const p = peer()
  if (!p) return noMac()
  if (s.preview) return viewer(p)
  const st = myState(p),
    d = desktopOn(p)
  const devices = demoDevices[macs().indexOf(p)] || []
  return `<article class="myness ${st.query ? 'app-searching' : ''}" data-host="${esc(p.host)}"><div class="my-inner">
    <div class="my-host">${macGlyph(p, 23)}<b class="grow">${esc(p.name)}</b>${p.offline ? hint(tr("Нет связи")) : d?.screens.length === 1 ? showScreens(p) : ''}</div>
    ${d?.screens.length > 1 ? '<div class="my-screens">' + showScreens(p) + '</div>' : ''}
    <section class="my-sims">
    <h4>${tr("Симуляторы")}<span class="my-count">${s.live ? p.snapshot?.simulators?.length || 0 : devices.length}</span></h4>
    <div id="devices" class="device-grid" ${s.live ? 'data-independent' : ''}>${s.live ? `<small>${tr("Проверяю устройства…")}</small>` : devices.map(([name, size, ico], i) => deviceRow(name, size, ico, i)).join('') || `<small>${tr("Запущенные симуляторы появятся здесь")}</small>`}</div>
    </section>
    ${screenAccessCard(p)}
    ${!p.offline ? surfaceSection(p) : ''}
  </div></article>`
}
function myInput(value) {
  const p = peer()
  if (!p || !$('#mac-apps')) return
  Object.assign(myState(p), { query: value, selected: '', scroll: 0 })
  $('.myness').classList.toggle('app-searching', !!value)
  $('#mac-apps').innerHTML = macApps(p)
  $('#clear-apps').innerHTML = value ? btn('my-clear', 'x', tr("Очистить поиск"), '', 14) : ''
}
async function myAction(k, id) {
  const p = peer(),
    d = desktopOn(p)
  if (
    !p ||
    !d ||
    p.offline ||
    s.panel !== 'myness' ||
    s.preview ||
    $('.myness')?.dataset.host !== p.host
  )
    return
  const st = myState(p),
    view = $('.myness')
  if (k === 'my-access' || k === 'my-recheck') return checkScreenAccess(p, k === 'my-access')
  if (k === 'my-clear') {
    myInput('')
    $('#app-filter').value = ''
    $('#app-filter').focus()
    return
  }
  if (k === 'my-close') {
    st.selected = ''
    $('#mac-apps').innerHTML = macApps(p)
    return
  }
  const a = d.apps.find((a) => a.id === (k === 'my-app' ? id : st.selected))
  if (k === 'my-app' && a?.simulator === 'ios' && d.capture === false && p.devices && current() && !s.terminal) {
    // The device stream works even when the Simulator.app window is private.
    // Match only the simulator group identified by the host, never an app title.
    myInput('')
    if ($('#app-filter')) $('#app-filter').value = ''
    return followPanel(current(), null, { key: 'myness', platform: 'ios' })
  }
  if (k === 'my-app' && a?.windows.length > 1) {
    st.selected = a.id
    $('#mac-apps').innerHTML = macApps(p)
    $('#mac-apps').scrollIntoView({ block: 'nearest' })
    return
  }
  const target =
    k === 'my-screen'
      ? d.screens.find((v) => v.id === id)
      : k === 'my-window'
        ? a?.windows.find((w) => w.id === id)
        : a
  if (!target || st.opening) return
  st.scroll = view.scrollTop
  st.opening = true
  const signal = setTimeout(() => {
    if (view.isConnected) view.classList.add('app-launching')
  }, 220)
  try {
    const kind = k === 'my-screen' ? 'display' : k === 'my-app' ? 'application' : 'window'
    const live = s.live
      ? await rpc(p, { type: 'open_surface', id: target.id, kind })
      : { id: target.id, name: target.name, example: kind, app: a }
    if (!view.isConnected || peer() !== p || s.preview) return
    if (live.permission) {
      toast(screenAccessHint(p))
      return
    }
    if (live.choose && a) {
      st.selected = a.id
      if (p.loading) await p.loading
      await refreshOne(p, true)
      if (peer() === p && s.panel === 'myness' && !s.preview) draw()
      return
    }
    if (live.launched) {
      toast(tr("Открыто на ") + p.name + ' · ' + target.name)
      return
    }
    if (!live.id) throw Error('missing source')
    ls.activeDevice = { ...live, host: p.host, desktop: true, control: false, accessSource: screenAccessSource(p) }
    s.preview = true
    draw()
  } catch (e) {
    if (view.isConnected)
      toast(
        /permission/i.test(e.cause || e.message)
          ? screenAccessHint(p)
          : tr("Окно недоступно. Обнови список."),
      )
  } finally {
    st.opening = false
    view.classList.remove('app-launching')
    clearTimeout(signal)
  }
}
function desktopExample(dev, p) {
  const d = desktopOn(p),
    isScreen = dev.example === 'display'
  const item = dev.app || d.apps[0]
  const pic =
    isScreen || item.id === 'a0' || dev.id === 'w0'
      ? `<div class="demo-window">${recordArt(true)}</div>`
      : `<div class="app-sample">${macAppIcon(item)}<b>${esc(dev.name)}</b></div>`
  if (!isScreen) return `<div class="screen-sample one">${pic}</div>`
  return `<div class="screen-sample wallpaper"><div class="example-menubar"><b>${esc(item.name)}</b><span>${tr("Файл")}</span><span>${tr("Вид")}</span><div class="spacer"></div>14:38</div>
 ${pic}<div class="example-dock">${d.apps
   .slice(0, 6)
   .map((a) => macAppIcon(a))
   .join('')}</div></div>`
}
// Keep direct navigation local to the submitting client. A background chat, restored
// history, quoted command, or message on a paired device can only offer a link.
const panelIntents = new Map()
function rememberPanelIntent(c, nonce, text) {
  panelIntents.delete(c.id)
  if (
    !/(?:откро[йи]|откройте|откроем|открыть|покаж[ие]|показывай|выведи|разверни|дай потыкать|(?:^|\s)(?:open|show|view|display|bring up)\b)/iu.test(
      text,
    ) ||
    /(?:^|\s)(?:не|без|не надо|не нужно|не стоит)\s+(?:откр|пока|вывод|развер)|\b(?:no|never|don't|do not)\s+(?:open|show|display)/iu.test(
      text,
    )
  )
    return
  panelIntents.set(c.id, { nonce, at: Date.now(), panel: s.panel })
  if (panelIntents.size > 24) panelIntents.delete(panelIntents.keys().next().value)
}
function panelLink(c, m, key, position) {
  const p = hostOf(c)
  const { key: name, platform, target } = m.panel
  const isMyness = name === 'myness'
  if (name === 'power' && !powerVisible(p)) return ''
  const title = isMyness ? 'Myness' : name === 'power' ? panelName(name) : customPlugin(name, p)?.title
  if (!title) return `<span class="action-note" data-msg="${key}">${esc(m.text)} · ${tr("Плагин удалён")}</span>`
  const subtitle = isMyness
    ? target || { ios: 'iOS', android: 'Android' }[platform] || tr("Симуляторы")
    : p.name
  return `<div class="panel-jump" data-msg="${key}">${act('panel-link:' + position, toolMark(name, 18, p) + '<b>' + esc(title) + '</b><span>' + esc(subtitle) + '</span>' + icon('arrow-up-right', 14), 'panel-ref', tr("Открыть ") + title + ' · ' + subtitle)}</div>`
}
let panelRequest = 0
async function followPanel(c, index, link) {
  const requestId = ++panelRequest
  if (!c || current() !== c || peer()?.host !== c.hostId || s.terminal) return
  const p = peer()
  const past = c.older || []
  const offset = Math.max(0, (c.archived || 0) - past.length)
  const ref =
    link ||
    (index === 'legacy' ? { key: 'myness' } : past.concat(c.messages)[Number(index) - offset]?.panel)
  if (!ref || !p || p.offline) return
  if (ref.key === 'myness') {
    openPanel('myness')
    let list = p.devices && Array.isArray(p.snapshot?.simulators) ? p.snapshot.simulators : []
    const matches = (d) =>
      (!ref.platform || ref.platform === 'any' || d.id.startsWith(ref.platform + '-')) &&
      (!ref.target || d.id === ref.target || d.name.toLocaleLowerCase() === ref.target.toLocaleLowerCase())
    if (s.live && p.devices && !list.some(matches)) {
      draw()
      // The regular snapshot skips simulator discovery while the panel is closed.
      // Resolve an explicit chat request once, and never steal a newer selection.
      try {
        list = await rpc(p, { type: 'devices' })
      } catch {
        list = []
      }
      if (
        !Array.isArray(list) ||
        requestId !== panelRequest ||
        s.panel !== 'myness' ||
        s.preview ||
        s.terminal ||
        s.assistant ||
        s.popup ||
        peer() !== p ||
        current()?.id !== c.id
      )
        return
      if (p.snapshot) p.snapshot.simulators = list
    }
    const rows = list.map((d, i) => ({ d, i })).filter(({ d }) => matches(d))
    if (rows.length === 1 && activeMac() === p) {
      ls.activeDevice = { ...rows[0].d, host: p.host }
      s.sim = rows[0].i
      s.preview = true
    }
    draw()
    if (!rows.length && list.length && (ref.target || (ref.platform && ref.platform !== 'any')))
      toast(tr("Выбранный симулятор не запущен"))
  } else if (ref.key === 'power') {
    if (!powerVisible(p)) return
    openPanel('power', !!placement('power', p).full)
    draw()
  } else if (customPlugin(ref.key, p)) {
    openPanel(ref.key, !!placement(ref.key, p)?.full)
    draw()
  } else toast(tr("Плагин недоступен на этом Маке"))
}
function acceptPanel(c) {
  const intent = panelIntents.get(c.id)
  if (!intent || !c.messages) return
  const m = c.messages.find((v) => v.role === 'notice' && v.panel?.focus && v.nonce === intent.nonce)
  if (!m) return
  panelIntents.delete(c.id)
  if (
    Date.now() - intent.at > 180000 ||
    document.hidden ||
    s.popup ||
    s.nav ||
    s.assistant ||
    s.full ||
    s.terminal ||
    s.preview ||
    s.voice ||
    s.panel !== intent.panel ||
    c.draft?.trim()
  )
    return
  followPanel(c, null, m.panel)
}
