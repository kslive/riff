// Launches and frames are scoped to the Mac selected by the conversation.
const mynessStates = new Map()
function myState(p) {
  if (!mynessStates.has(p.host)) mynessStates.set(p.host, { query: '', selected: '', scroll: 0 })
  return mynessStates.get(p.host)
}
const sampleApps = [
  ['Aurora', 'audio-lines', '#8456fc'],
  ['Safari', 'compass', '#2384f6'],
  ['Xcode', 'hammer', '#297bec'],
  ['Заметки', 'notebook-pen', '#d29922'],
  ['Терминал', 'square-terminal', '#30313a'],
  ['Finder', 'folders', '#178eec'],
  ['Фото', 'images', '#b34dc3'],
  ['Музыка', 'music-2', '#ff375a'],
  ['Календарь', 'calendar-check', '#db454c'],
  ['Системные настройки', 'settings', '#707887'],
  ['Редактор', 'file-code', '#1b9591'],
  ['Просмотр', 'image', '#3a76bd'],
]
function desktopOn(p) {
  if (s.live) return p?.desktop || null
  const i = macs().indexOf(p)
  const ids =
    [
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      [3, 5, 7, 4, 1, 2, 11, 8, 9],
      [4, 7, 6, 1, 3, 0, 9, 5],
      [2, 1, 3, 5, 9, 4],
    ][i] || []
  const apps = ids.map((n, j) => {
    const [name, ic, tone] = sampleApps[n]
    const windows =
      n === 1 && i === 0
        ? ['Aurora — Эфир', 'Документация'].map((name, k) => ({ id: 'w' + k, name }))
        : []
    return { id: 'a' + n, name, ic, tone, windows, running: j < 3 }
  })
  return { capture: true, screens: [{ id: 'd0', name: 'Весь экран', detail: '2560 × 1600' }], apps }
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
    return `<div class="my-windows"><header>${btn('my-close', 'chevron-left', 'Все приложения')}${macAppIcon(app)}<b>${esc(app.name)}</b></header>${app.windows.map((w) => line('my-window:' + w.id, 'app-window', w.name, icon('chevron-right', 14))).join('')}</div>`
  }
  const list = d.apps.filter((a) => a.name.toLocaleLowerCase().includes(q))
  return `<div class="mac-app-grid">${list
    .map((a) =>
      act(
        'my-app:' + a.id,
        macAppIcon(a) +
          '<span>' +
          esc(a.name) +
          '</span>' +
          (a.running ? '<i class="app-running"></i>' : ''),
        'app-tile',
        a.name + (a.windows.length > 1 ? ' · Выбрать окно' : a.running ? ' · Открыто' : ' · Открыть'),
      ),
    )
    .join('')}</div>${list.length ? '' : '<p class="my-empty">Ничего не найдено</p>'}`
}
function surfaceSection(p) {
  const d = desktopOn(p)
  if (!d)
    return p.snapshot?.desktop?.unavailable
      ? '<small>Не удалось загрузить приложения</small>'
      : p.snapshot?.desktop?.available
        ? '<small>Загружаю приложения…</small>'
        : ''
  const st = myState(p)
  return `<section class="app-section"><div class="find app-filter">${icon('search', 15)}<input type="search" value="${esc(st.query)}" id="app-filter" spellcheck="false" aria-label="Поиск приложений" placeholder="Поиск приложений"><div id="clear-apps">${st.query ? btn('my-clear', 'x', 'Очистить поиск', '', 14) : ''}</div></div>
 <div id="mac-apps">${macApps(p)}</div></section>`
}
function showScreens(p) {
  const d = desktopOn(p)
  if (!d) return ''
  return d.screens
    .map((v, i) =>
      act(
        'my-screen:' + v.id,
        icon('monitor', 16) + (d.screens.length > 1 ? esc(v.name) : 'Весь экран'),
        'show-screen',
        v.name + ' · ' + v.detail,
      ),
    )
    .join('')
}
function myness() {
  const p = peer()
  if (!p) return noMac()
  if (s.preview) return viewer(p)
  const st = myState(p),
    d = desktopOn(p)
  const devices = demoDevices[macs().indexOf(p)] || []
  return `<article class="myness ${st.query ? 'app-searching' : ''}" data-host="${esc(p.host)}"><div class="my-inner">
    <div class="my-host">${macGlyph(p, 23)}<b class="grow">${esc(p.name)}</b>${p.offline ? hint('Нет связи') : d?.screens.length === 1 ? showScreens(p) : ''}</div>
    ${d?.screens.length > 1 ? '<div class="my-screens">' + showScreens(p) + '</div>' : ''}
    <section class="my-sims">
    <h4>Открытые симуляторы</h4>
    <div id="devices" class="device-grid">${s.live ? '<small>Проверяю устройства…</small>' : devices.map(([name, size, ico], i) => deviceRow(name, size, ico, i)).join('') || '<small>Нет запущенных устройств</small>'}</div>
    </section>
    ${!p.offline ? surfaceSection(p) : ''}
  </div></article>`
}
function myInput(value) {
  const p = peer()
  if (!p || !$('#mac-apps')) return
  Object.assign(myState(p), { query: value, selected: '', scroll: 0 })
  $('.myness').classList.toggle('app-searching', !!value)
  $('#mac-apps').innerHTML = macApps(p)
  $('#clear-apps').innerHTML = value ? btn('my-clear', 'x', 'Очистить поиск', '', 14) : ''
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
      toast('Разреши Cove запись экрана на ' + p.name)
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
      toast('Открыто на ' + p.name + ' · ' + target.name)
      return
    }
    if (!live.id) throw Error('missing source')
    ls.activeDevice = { ...live, host: p.host, desktop: true, control: false }
    s.preview = true
    draw()
  } catch (e) {
    if (view.isConnected)
      toast(
        /permission/i.test(e.message)
          ? 'Разреши Cove запись экрана на ' + p.name
          : 'Окно недоступно. Обнови список.',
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
  return `<div class="screen-sample wallpaper"><div class="example-menubar"><b>${esc(item.name)}</b><span>Файл</span><span>Вид</span><div class="spacer"></div>14:38</div>
 ${pic}<div class="example-dock">${d.apps
   .slice(0, 6)
   .map((a) => macAppIcon(a))
   .join('')}</div></div>`
}
