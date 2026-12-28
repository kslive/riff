// A Mac owns the catalog and layout. The demo uses a separate store per sample Mac.
const activeMac = () => s.terminal?.p || hostOf(current())
const popupMac = () =>
  s.prefs && s.popup ? macs().find((m) => m.host === s.prefHost) || activeMac() : activeMac()
const locations = {
  get left(){return ['panel-left', tr("Слева")]},
  get top(){return ['panel-top', tr("В шапке")]},
  get right(){return ['panel-right', tr("Справа")]},
  get bottom(){return ['panel-bottom', tr("Снизу")]},
  get drawer(){return ['panels-top-left', tr("Только в шторке")]},
}
function ownPlugins(p = activeMac()) {
  if (!p) return []
  if (s.live) return p.snapshot?.panels || []
  return p.samplePlugins || []
}
function pluginKeys(p = activeMac()) {
  return ['tasks', 'progress', 'myness', ...(powerVisible(p) ? ['power'] : []), ...ownPlugins(p).map((v) => 'ext.' + v.id)]
}
function customPlugin(key, p = activeMac()) {
  return ownPlugins(p).find((x) => 'ext.' + x.id === key)
}
function pluginTitle(key, p = activeMac()) {
  return panels[key]?.[1] || customPlugin(key, p)?.title || tr("Плагин")
}
function placement(key, p = activeMac()) {
  if (key === 'tasks') return { place: 'left', full: true }
  const cfg = s.live ? p?.snapshot?.placements : fromStore('placements.' + p?.host, {})
  const value = cfg?.[key]
  return {
    place: Object.hasOwn(locations, value?.place) ? value.place : key === 'tasks' ? 'left' : 'drawer',
    full: value?.full ?? key === 'tasks',
  }
}
function pinnedAt(place) {
  return pluginKeys().filter((k) => placement(k).place === place)
}
function leftShortcuts() {
  return assistantShortcut() + pinnedAt('left').map(navPanel).join('')
}
function shelf(place) {
  if (small() && place === 'right') return ''
  const items = pinnedAt(place)
  if (!items.length) return ''
  return `<nav class="plugin-shelf shelf-${place}" aria-label="${locations[place][1]}">${items.map((k) => act('toggle:' + k, toolMark(k, 20) + (place === 'bottom' ? ' <span class="grow">' + esc(panelName(k)) + '</span>' : ''), 'btn ' + (s.panel === k ? 'lit' : ''), signalTitle(k))).join('')}</nav>`
}
function extensions() {
  const p = activeMac(),
    v = customPlugin(s.panel, p)
  if (v?.interactive) return '<div id="plugin-rect"></div>'
  if (!v) return `<article class="extra"><p>${tr("На этом Маке плагин недоступен.")}</p></article>`
  return `<article class="extra"><section><div class="extension-origin">${macGlyph(p, 21)}${esc(p.name)} ${hint('v' + v.version)}</div>${v.rows.map((t) => `<div class="stat"><strong>${esc(t.label)}</strong><span>${esc(t.value)}</span></div>`).join('') || `<p>${tr("Здесь пока нет данных.")}</p>`}</section></article>`
}
function themeSample(dark) {
  const active = s.dark === dark
  return act(
    'theme:' + (dark ? 1 : 0),
    `<span class="theme-sample ${dark ? 'night' : ''}"><i></i><i></i><i></i></span>${dark ? tr("Тёмная") : tr("Светлая")}<span class="spacer"></span>${active ? icon('check', 16) : ''}`,
    'theme-option' + (active ? ' selected' : ''),
  )
}
function settingsScreen() {
  const p = popupMac()
  if (s.prefPage === 'skills') return skillScreen()
  if (s.prefPage === 'mac') return macForm(p)
  if (s.prefPage) return preferenceDetail(p, s.prefPage)
  const preview = (list) => `<span class="preview-icons">${list.slice(0, 5).join('')}</span>`
  const arrow = icon('chevron-right', 15)
  const group = (title, body, extra = '') =>
    `<section><div class="pref-caption"><h2>${esc(title)}</h2>${extra}</div><div class="pref-items">${body}</div></section>`
  const entry = (id, ic, title, detail = '') => line(id, ic, title, detail + arrow)
  const macPicker = `<div class="pref-hosts">${macs()
    .map((m, i) =>
      act(
        'pref-host:' + i,
        macGlyph(m, 22) + esc(m.name),
        'host-option' + (m === p ? ' selected' : ''),
      ),
    )
    .join('')}${mobilePrimary() ? '' : btn('pair', 'plus', tr("Подключить Mac"))}</div>`
  const textSize = `<div class="pref-static">${icon('type', 18)}<span class="grow">${tr("Текст в чате")}</span><div class="text-scale">${btn('font:-1', 'minus', tr("Уменьшить текст"), '', 15)}<span>${macLayout() ? Math.round(12 * s.scale) + ' px' : Math.round(100 * s.scale) + '%'}</span>${btn('font:1', 'plus', tr("Увеличить текст"), '', 15)}</div></div>`
  return `<section class="preferences" role="dialog" aria-modal="true" aria-label="${tr("Настройки")}">
 <header>${btn('back', 'arrow-left', tr("Назад"))}<b>${tr("Настройки")}</b></header>
 <div class="preferences-body"><div class="pref-content">
 ${group(tr("Оформление"), '<div class="theme-options">' + themeSample(false) + themeSample(true) + '</div>' + textSize + languageRow())}
 ${group(
   tr("Маки"),
   (p ? macPicker : '') +
     (p
       ? entry('lib-custom:' + macs().indexOf(p), 'pencil', tr("Оформление Мака")) +
         entry(
           'prefs:agents',
           'bot',
           tr("Агенты"),
           preview(pickerFamilies(orderedProfiles(p)).map((m) => agentIcon(m.name, 14))),
         ) +
         (p.snapshot?.localSkills ? entry('skill-open', 'book-open', tr("Скиллы")) : '') +
         entry(
           'menu:plugins',
           'panels-top-left',
           tr("Плагины"),
           preview(
             pluginKeys(p)
               .filter((k) => k !== 'tasks')
               .map((k) => toolMark(k, 16, p)),
           ),
         ) +
         entry('usage', 'chart-no-axes-column', tr("Лимиты"), hint(tr("Закреплено · ") + (usagePins(p).length + pinnedMetrics(p).length)))
       : entry('pair', 'qr-code', tr("Подключить Mac"))),
   act('menu:connections', tr("Подключения") + arrow, 'pref-link'),
 )}
 ${group(tr("Управление"), entry('prefs:voice', 'mic', tr("Голосовое управление")) +
    (desktop() || (android() && mobilePrimary())
      ? entry('prefs:alerts', 'bell', tr("Уведомления агентов"), hint(alertsEnabled() ? tr("Включено") : tr("Выключено")))
      : '') + appUpdateRow())}
 </div></div></section>`
}
function pluginMenu(which) {
  const p = popupMac()
  const top = (title, back = false, right = '') =>
    `<header>${back ? btn('plugin-back', 'chevron-left', tr("Все плагины"), '', 17) : ''}<b class="grow">${esc(title)}</b>${right}</header>`
  if (which === 'placement') {
    const k = s.editingPlugin,
      { place, full } = placement(k, p)
    const opt = (key, label, ic, yes) =>
      line(key, ic, label, yes ? icon('check', 15) : '', yes ? 'current-choice' : '')
    return (
      top(pluginTitle(k, p), true) +
      `<div class="picker-caption">${tr("Закрепить")} · ${esc(p?.name || 'Riff')}</div>${Object.entries(
        locations,
      )
        .map(([v, [ic, t]]) => opt('place:' + v, t, ic, place === v))
        .join(
          '',
        )}<div class="picker-caption">${tr("Открывать")}</div>${opt('expand:0', tr("Рядом с чатом"), 'columns-3', !full)}${opt('expand:1', tr("На весь экран"), 'maximize-2', full)}`
    )
  }
  return (
    top(tr("Плагины"), false, p ? hint(p.name) : '') +
    '<div class="plugin-rows">' +
    pluginKeys(p)
      .filter((k) => k !== 'tasks')
      .sort((a, b) =>
        small()
          ? Number(placement(b, p).place === 'right') - Number(placement(a, p).place === 'right')
          : 0,
      )
      .map((k, i) => {
        const active = s.panel === k && p === activeMac(),
          { place } = placement(k, p)
        const label = pluginTitle(k, p)
        const info = signalHint(k, p)
        const control = act(
          'toggle:' + k,
          toolMark(k, 24, p) +
            `<span class="grow">${esc(label)}${info ? '<small>' + esc(info) + '</small>' : ''}</span>` +
            (active ? icon('check', 17) : ''),
          'plugin-item',
          signalTitle(k, p),
        )
        return `<div class="plugin-row${active ? ' active' : ''}${i === (powerVisible(p) ? 3 : 2) ? ' first-custom' : ''}">${control}${btn('place-plugin:' + k, place === 'drawer' ? 'pin' : locations[place][0], label + ' · ' + locations[place][1] + tr(" · Изменить расположение"), 'pin-place' + (place === 'drawer' ? '' : ' is-pinned'), 17)}</div>`
      })
      .join('') +
    '</div>'
  )
}
// Both the design lab and the native client may scale the workspace.
let origin
function popupOrigin(a, node) {
  if (node?.closest('.menu')) return
  if (!node && s.popup && !['settings'].includes(s.popup)) return
  const target = node || $$('[data-a]').find((el) => el.dataset.a === a && el.offsetWidth)
  if (!target || !app.contains(target)) {
    origin = null
    return
  }
  const parent = target.closest(
    '.preferences,.drawer,.sidebar,.topbar,.rail,.compose-tools,.context-bar,.panel-top,.thread',
  )
  const group = parent?.classList[0]
  const inGroup = group ? '.' + group + ' ' : ''
  const query = inGroup + '[data-a="' + CSS.escape(target.dataset.a || a) + '"]'
  const all = $$(query)
  origin = { query, index: all.indexOf(target), rect: target.getBoundingClientRect() }
}
function positionPopup(restoreWorker = workerScroll()) {
  const el = $('#overlay .menu')
  if (!el || (s.popup === 'usage' && app.classList.contains('phone'))) return
  const a = app.getBoundingClientRect(),
    scale = a.width / app.offsetWidth || 1,
    w = app.clientWidth,
    h = app.clientHeight
  const gap = 8,
    offset = 5
  const widths = {
    usage: 394,
    wake: 263,
    hubTargets: 329,
    hubProfiles: 416,
    hubModels: 295,
    workers: 368,
    access: 338,
    contextUsage: 264,
    branch: 322,
    cwd: 316,
    updates: macLayout() ? 310 : 338,
    library: macLayout() ? 225 : 260,
    folderForm: macLayout() ? 270 : 308,
    chatName: macLayout() ? 270 : 304,
    chatMenu: macLayout() ? 242 : 260,
    chatDelete: macLayout() ? 284 : 312,
    destination: macLayout() ? 240 : 272,
    connections: 278,
    host: 264,
    hostChats: 302,
    context: 306,
    iconMotion: 158,
    profiles: 416,
    agents: 340,
    models: 292,
    accounts: 334,
    plugins: 308,
    placement: 308,
    pair: 370,
    quality: 305,
    add: 296,
  }
  const ww = Math.min(w - 2 * gap, widths[s.popup] || 300)
  const limit =
    s.popup === 'usage'
      ? 426
      : s.popup === 'updates'
        ? Math.min(macLayout() ? 362 : 424, Math.max(220, h * 0.6))
        : h
  Object.assign(el.style, {
    top: 'auto',
    bottom: 'auto',
    left: 'auto',
    right: 'auto',
    width: ww + 'px',
    maxWidth: 'none',
    minWidth: 0,
    maxHeight: Math.min(limit, h - 2 * gap) + 'px',
  })
  const element = origin && $$(origin.query)[origin.index]
  const fallback = {
    hubProfiles: $('[data-a="menu:hubProfiles"]'),
    usage: $('.usage-entry'),
    hubTargets: $('[data-a="menu:hubTargets"]'),
    workers: $('.worker-pill, .worker-recent'),
    tabSwitcher: $('.compact-tabs'),
    add: $('[data-a="file-choose"]'),
    branch: $('[data-a="menu:branch"]'),
    access: $('[data-a="menu:access"]'),
    contextUsage: $('.context-meter'),
    cwd: $('[data-a="menu:cwd"]'),
    updates: $('.cli-badge'),
    plugins: $('.topbar [data-a="menu:plugins"]') || $('.panel-picker'),
    agents: $('.context-bar [data-a="menu:agents"]'),
    models: $('.model-choice'),
    accounts: $('.model-choice'),
    connections: $('.network'),
    profiles: $('.sidebar-top [data-a="create"]'),
  }[s.popup]
  const trigger = element?.offsetWidth ? element : !origin ? fallback : null
  const box = trigger?.getBoundingClientRect() || origin?.rect
  const height = el.offsetHeight
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi))
  let x = (w - ww) / 2,
    y = (h - height) / 2,
    max = h - 2 * gap,
    corner = 'center'
  if (box && s.popup !== 'pair') {
    const left = (box.left - a.left) / scale,
      right = (box.right - a.left) / scale,
      top = (box.top - a.top) / scale,
      bottom = (box.bottom - a.top) / scale
    const nearLeft = left + right < w
    const below = h - gap - bottom - offset,
      above = top - gap - offset
    const down = height <= below || (height > above && below >= above)
    const start = trigger?.closest(
      '.panel-top,.chat-info,.compose-tools,.sidebar-top,.rail,.pref-hosts',
    )
      ? true
      : trigger?.closest('.topbar,.preferences,.network')
        ? false
        : nearLeft
    x = clamp(start ? Math.min(left, w - ww - gap) : right - ww, gap, w - ww - gap)
    const side = trigger?.closest('.rail') && right + ww + offset + gap <= w
    if (side) {
      x = right + offset
      y = clamp(top, gap, h - height - gap)
      corner = 'left ' + Math.round(top - y + (bottom - top) / 2) + 'px'
    } else {
      max = Math.max(0, down ? below : above)
      if (max < Math.min(190, height) && !['plugins', 'placement'].includes(s.popup)) {
        // On very short screens only, use the whole safe height.
        max = h - 2 * gap
        y = clamp(down ? bottom + offset : top - height - offset, gap, h - height - gap)
      } else {
        y = down ? bottom + offset : top - Math.min(max, height) - offset
      }
      corner = Math.round(clamp((left + right) / 2 - x, 0, ww)) + 'px ' + (down ? 'top' : 'bottom')
    }
  }
  Object.assign(el.style, {
    left: Math.round(x) + 'px',
    top: Math.round(Math.max(gap, y)) + 'px',
    maxHeight: Math.floor(Math.min(max, limit)) + 'px',
    transformOrigin: corner,
  })
  if (s.popup === 'workers') restoreWorker?.(el)
}
function visitMac(p) {
  if (!p || p === activeMac()) return
  const first = chats().find((c) => c.hostId === p.host)
  s.terminal = null
  if (first) switchChat(first.id)
  else {
    s.id = ''
    s.hostId = p.host
    closePanel()
  }
}
function hidePopup() {
  if (s.popup === 'settings' && s.prefPage === 'skills') return leaveSkillScreen()
  if (s.popup === 'disconnect') s.popup = 'host'
  else if (s.popup === 'settings' && s.prefPage === 'edit' && s.profileEdit?.proposed) {
    s.profileEdit = null
    s.prefPage = ''
    s.popup = ''
    s.prefs = false
  } else if (s.popup === 'settings' && s.prefPage === 'edit' && s.profileForNew) {
    s.profileForNew = false
    s.profileEdit = null
    s.prefPage = ''
    s.prefs = false
    s.popup = 'profiles'
  } else if (s.popup === 'settings' && s.prefPage === 'mac' && s.fastEdit) {
    s.popup = ''
    s.prefPage = ''
    s.prefs = false
  } else if (s.popup === 'settings' && s.prefPage) {
    s.prefPage = s.prefPage === 'edit' ? 'agents' : ''
    s.profileEdit = null
  } else if (s.popup === 'placement') s.popup = 'plugins'
  else if (s.popup !== 'settings' && s.prefs) s.popup = 'settings'
  else {
    s.popup = ''
    s.prefs = false
  }
  overlay()
}
async function setPlacement(delta) {
  const p = popupMac(),
    key = s.editingPlugin
  if (!p || !pluginKeys(p).includes(key)) return toast(tr("Плагин недоступен"))
  const value = { ...placement(key, p), ...delta }
  try {
    if (!s.live) {
      const name = 'placements.' + p.host
      remember(name, { ...fromStore(name, {}), [key]: value })
    } else {
      const fresh = await rpc(p, { type: 'place', key, ...value })
      if (p.snapshot) p.snapshot.placements = fresh
    }
    if (s.popup === 'placement' && key === s.editingPlugin && p === popupMac()) {
      if (delta.place) s.popup = 'plugins'
      draw()
    }
  } catch {
    toast(tr("Не удалось сохранить расположение на ") + p.name)
  }
}
function macPins(p, key, fallback = []) {
  if (!p) return fallback
  if (s.live) return p.snapshot?.pins?.[key] ?? fallback
  return fromStore((key === 'limits' ? 'pins' : key) + '.' + p.host, fallback)
}
function orderedProfiles(p) {
  const pins = macPins(p, 'models')
  return (p?.profiles || [])
    .map((v, i) => ({ ...v, i }))
    .sort((a, b) => Number(pins.includes(b.id)) - Number(pins.includes(a.id)))
}
function pinnedChat(c) {
  return c && !c.parent && macPins(hostOf(c), 'chats').includes(c.remote || c.id)
}
function pinChatEntry(c) {
  const pinned = pinnedChat(c)
  return c && !c.parent
    ? line('chat-pin', pinned ? 'pin-off' : 'pin', pinned ? tr("Открепить чат") : tr("Закрепить чат"))
    : ''
}
async function togglePin(p, key, item, initial = []) {
  if (!p || !item) return
  const before = macPins(p, key, initial)
  const on = !before.includes(item)
  let next = on ? [...before, item] : before.filter((i) => i !== item)
  if (!s.live) {
    remember((key === 'limits' ? 'pins' : key) + '.' + p.host, next)
  } else {
    if (!p.snapshot || p.offline) return toast(tr("Мак не в сети"))
    const update = async () => {
      const pins = await rpc(p, { type: 'pin', key, item, initial, on })
      if (p.snapshot) p.snapshot.pins = pins
    }
    p.savingPins = (p.savingPins || Promise.resolve())
      .then(update)
      .catch(() => toast(tr("Не удалось изменить закрепление на ") + p.name))
    await p.savingPins
  }
  draw()
}
