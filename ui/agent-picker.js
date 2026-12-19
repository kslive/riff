// One local selection per open menu. Pointer movement never changes a chat,
// starts a process, or saves settings. Profile IDs are scoped to a Mac.
let catalogUI = null
const familyOrder = ['Codex', 'Claude', 'Kimi', 'DeepSeek', 'OMP']
function pickerFamilies(rows) {
  const map = new Map(familyOrder.map((name) => [name, []]))
  for (const v of rows) {
    if (v.id === 'shell') continue
    const driver = driverFor(v)
    let name = profileDrivers[driver]
    if (driver === 'omp' && v.id !== 'omp') {
      const logo = profileLogo(v)
      if (logo === 'Kimi' || logo === 'DeepSeek') name = logo
    }
    map.get(name)?.push(v)
  }
  return [...map].filter(([, v]) => v.length).map(([name, profiles]) => ({ name, profiles }))
}
function effortTarget(el) {
  return el?.closest('.agent-picker') ? catalogUI?.draft : current()
}
function pickerChoice(state) {
  const d = state.draft
  return {
    profile: d.pickerProfile.id,
    model: d.model,
    ...(missingSetting(d) ? { effort: d.effort, serviceTier: d.serviceTier } : turnSettings(d)),
    ...(pickerGroup(state) ? { group: state.group } : {}),
  }
}
function changedEffort(target) {
  if (target !== catalogUI?.draft) return savePendingChoice(target)
  const state = catalogUI
  if (state.mode === 'assistant') {
    setAssistantModel(state.p, pickerChoice(state))
    const trigger = $('[data-a="menu:hubProfiles"] span')
    if (trigger)
      trigger.textContent = target.model
        ? displayModel(target.model, target.pickerProfile)
        : target.pickerProfile.label
  }
  if (state.mode === 'settings') {
    const save = $('.agent-picker [data-a="catalog-apply"]')
    if (save) save.disabled = false
  }
}
function selectCatalogProfile(state, f) {
  const r = state.mode === 'assistant' ? assistantRoom(state.p) : null
  let d = state.byId.get(f.id)
  const last = r?.profile === f.id ? r : r ? savedAssistantChoice(state.p, f) : f
  if (!d || d.baseChoice !== last.baseChoice) {
    const model = last.model ?? f.model ?? ''
    d = { baseChoice: last.baseChoice, model, effort: last.effort || '', serviceTier: last.serviceTier || '' }
    state.byId.set(f.id, d)
  }
  d.pickerProfile = f
  d.provider = f.label
  state.draft = d
  state.choices = modelChoices(d)
}
function pickerAccount(f, name, p) {
  if (name === 'Codex') return accountLabel(p, f)
  if (name === 'Kimi' && f.id === 'omp-kimi') return 'OMP'
  if (name === 'Kimi' && f.id === 'kimi') return 'Kimi Code'
  return f.label.replace(/ · OMP$/, '')
}
function pickerProfileControls(state, f) {
  const { p, mode } = state
  if (mode !== 'settings') return ''
  const yes = macPins(p, 'models').includes(f.id)
  return (
    btn(
      'model-pin:' + f.i,
      yes ? 'pin-off' : 'pin',
      yes ? tr("Открепить") : tr("Закрепить профиль"),
      'pin-place' + (yes ? ' is-pinned' : ''),
      14,
    ) + btn('prefs:edit:' + f.i, 'settings-2', tr("Изменить профиль ") + f.label, '', 15)
  )
}
function pickerPanel(state, family) {
  const d = state.draft,
    f = d.pickerProfile,
    name = family.name,
    mode = state.mode
  if (state.edit) return groupEditor(state)
  const profiles = pickerGroup(state) ? ompProfiles(state.p, state.group) : family.profiles
  const groupBar = pickerGroupBar(state)
  if (!profiles.length)
    return (
      '<div class="catalog-detail">' +
      groupBar +
      `<p class="pref-note">${tr("Профили этой группы сейчас недоступны")}</p></div>`
    )
  const accounts =
    profiles.length > 1
      ? `<div class="catalog-accounts" aria-label="${tr("Профили")}">${profiles
          .map((v, i) =>
            act(
              'catalog-profile:' + i,
              (name === 'OMP' ? agentIcon(profileLogo(v), 12) : '') +
                '<span>' +
                esc(pickerAccount(v, name, state.p)) +
                '</span>',
              'catalog-account' + (v.id === f.id ? ' selected' : ''),
              accountLabel(state.p, v),
            ),
          )
          .join('')}</div>`
      : ''
  const models = state.choices
    .map((model, i) => {
      const selected = model === d.model,
        label = displayModel(model, f)
      return act(
        'catalog-model:' + i,
        '<span class="grow">' + esc(label) + '</span>' + (selected ? icon('check', 14) : ''),
        'catalog-model' + (selected ? ' selected' : ''),
        label,
      )
    })
    .join('')
  const apply = { create: tr("Начать чат"), assistant: tr("Готово"), settings: tr("Сохранить выбор") }[mode]
  const caps = effortControl(d)
  const source =
    mode === 'settings'
      ? '<span class="catalog-source">' +
        esc(profileDrivers[driverFor(f)]) +
        ' · ' +
        (f.separate ? tr("отдельный вход") : tr("авторизация в CLI")) +
        '</span>'
      : ''
  const isDefault =
    mode === 'settings' &&
    d.model === (f.model || '') &&
    d.effort === (f.effort || '') &&
    d.serviceTier === (f.serviceTier || '')
  return `<div class="catalog-detail">
    <div class="catalog-head">${agentIcon(profileLogo(f), 15)}<b class="grow">${esc(accountLabel(state.p, f))}</b>${pickerProfileControls(state, f)}${mode === 'settings' ? '' : btn('dismiss', 'x', tr("Закрыть"), '', 14)}</div>
    ${groupBar}${accounts}
    <div class="catalog-models" data-keep="models-${esc(f.id)}" aria-label="${tr("Модели")}">${models}</div>
    ${caps}
    <div class="catalog-foot">${source}<button class="catalog-apply" data-a="catalog-apply" ${isDefault ? 'disabled' : ''}>${apply}${mode === 'create' ? icon('arrow-right', 13) : ''}</button></div>
  </div>`
}
function agentPicker(p, mode) {
  if (!p) return line('pair', 'qr-code', tr("Подключить Mac"))
  const rows = mode === 'assistant' ? assistantProfiles(p) : orderedProfiles(p)
  const families = pickerFamilies(rows)
  if (!families.length)
    return (
      '<p class="pref-note">' +
      (p.snapshot?.agentScan === false
        ? tr("На этом Маке выключен поиск агентов.")
        : tr("Не нашёл Codex, Claude Code, Kimi Code или OMP. Установи нужный CLI на этом Маке и обнови список.")) +
      '</p>'
    )
  if (!catalogUI || catalogUI.host !== p.host || catalogUI.mode !== mode)
    catalogUI = { mode, host: p.host, byId: new Map(), active: new Map() }
  const state = catalogUI
  state.p = p
  state.families = families
  const selected =
    state.draft?.pickerProfile?.id ||
    (mode === 'assistant' ? assistantProfile(p)?.id : rows.find((v) => driverFor(v))?.id)
  const family =
    (state.group && state.family?.name === 'OMP' && families.find((t) => t.name === 'OMP')) ||
    families.find((t) => t.profiles.some((v) => v.id === selected)) ||
    families[0]
  state.family = family
  const profiles = pickerGroup(state) ? ompProfiles(p, state.group) : family.profiles
  const f = profiles.find((v) => v.id === selected) || profiles[0] || family.profiles[0]
  selectCatalogProfile(state, f)
  state.active.set(family.name, f.id)
  const sidebar = families
    .map(
      ({ name }, i) =>
        `<button data-a="catalog-family:${i}" class="catalog-family${name === family.name ? ' selected' : ''}" aria-pressed="${name === family.name}">${agentIcon(name, 15)}<span class="grow">${name}</span>${icon('chevron-right', 12)}</button>`,
    )
    .join('')
  const add =
    mode === 'assistant'
      ? ''
      : act(
          mode === 'settings' ? 'prefs:edit' : 'create-profile',
          icon('plus', 14) + tr("Добавить"),
          'catalog-add',
          tr("Добавить агента"),
        )
  return `<div class="agent-picker picker-${mode}">
  <div class="catalog-root"><div class="catalog-host" title="${esc(p.name)}">${esc(p.name)}</div>
  <div class="catalog-families">${sidebar}</div>${add}</div>${pickerPanel(state, family)}</div>`
}
function pickerAction(k, v, anchor) {
  const state = catalogUI
  if (!state || !anchor?.closest('.agent-picker')) return
  const { mode, p, draft: d } = state
  if (k.startsWith('catalog-group-')) return groupAction(state, k, v)
  if (state.edit) return
  if (k === 'catalog-family' || k === 'catalog-profile') {
    const family = k === 'catalog-family' ? state.families[Number(v)] : state.family
    if (!family) return
    const profiles =
      family.name === 'OMP' && state.group ? ompProfiles(p, state.group) : family.profiles
    const f =
      k === 'catalog-family'
        ? profiles.find((m) => m.id === state.active.get(family.name)) ||
          profiles[0] ||
          family.profiles[0]
        : profiles[Number(v)]
    if (!f || (d.pickerProfile.id === f.id && state.family === family)) return
    state.family = family
    state.active.set(family.name, f.id)
    selectCatalogProfile(state, f)
    overlay()
    return
  }
  if (k === 'catalog-model') {
    const choice = state.choices[Number(v)]
    if (choice === undefined) return
    chooseModel(d, choice)
    if (mode === 'assistant') {
      setAssistantModel(p, pickerChoice(state))
      draw()
    } else overlay()
    return
  }
  if (k !== 'catalog-apply' || !readyToSend(d)) return
  const f = d.pickerProfile
  const choice = pickerChoice(state)
  if (mode === 'assistant') {
    setAssistantModel(p, choice)
    s.popup = ''
    draw()
    $('#assistant-note')?.focus({ preventScroll: true })
    return
  }
  if (mode === 'settings') return savePickerDefaults(state, choice)
  if (
    choice.group &&
    !macGroups(p).some(
      (g) =>
        g.id === choice.group.id &&
        JSON.stringify(g.profiles) === JSON.stringify(choice.group.profiles) &&
        g.profiles.includes(f.id),
    )
  )
    return toast(tr("Группа изменилась. Выбери её ещё раз"))
  if (p.offline || !p.profiles.some((v) => v.id === f.id)) return toast(tr("Агент недоступен на этом Маке"))
  s.prefs = false
  if (s.live) startAgent(p, f, choice)
  else sampleChat(p, f, 0, choice)
}
async function savePickerDefaults(state, choice) {
  const { p, draft } = state,
    f = draft.pickerProfile
  if (state.saving) return
  state.saving = true
  try {
    if (s.live) {
      const rows = await rpc(p, {
        type: 'profile_save',
        id: f.id,
        tools: driverFor(f),
        label: f.label,
        separate: !!f.separate,
        model: choice.model || null,
        effort: choice.effort,
        serviceTier: choice.serviceTier,
      })
      p.profiles = rows
      if (p.snapshot) p.snapshot.profiles = rows
    } else {
      Object.assign(p.profiles[f.i], {
        model: choice.model,
        effort: choice.effort,
        serviceTier: choice.serviceTier,
      })
      remember('profiles.' + p.host, p.profiles)
    }
    if (state === catalogUI) {
      overlay()
      toast(tr("Выбор сохранён для новых чатов"))
    }
  } catch (e) {
    toast(e.message || tr("Не удалось сохранить выбор"))
  } finally {
    state.saving = false
  }
}
async function rescanAgents(p, el) {
  if (!p?.snapshot?.agentScan || p.offline || el.disabled) return
  el.disabled = true
  try {
    const rows = await rpc(p, { type: 'profile_scan' })
    if (!Array.isArray(rows)) throw Error(tr("Проверь версию Riff на этом Маке"))
    p.profiles = p.snapshot.profiles = rows
    if (p === popupMac() && s.prefPage === 'agents') {
      catalogUI = null
      overlay()
      toast(tr("Список агентов обновлён"))
    }
  } catch (e) {
    toast(e.message || tr("Не удалось найти агентов"))
  } finally {
    el.disabled = false
  }
}
function hoverCatalog(e) {
  const el = e.target.closest?.('.catalog-family')
  if (!el || e.pointerType === 'touch' || el.classList.contains('selected') || !catalogUI) return
  const [k, v] = el.dataset.a.split(':')
  pickerAction(k, v, el)
}
function catalogKeys(e) {
  const el = e.target.closest?.('.catalog-family,.catalog-account,.catalog-model')
  if (!el || !catalogUI) return false
  let target
  if (e.key === 'ArrowRight' && el.matches('.catalog-family'))
    target = $('.catalog-account.selected') || $('.catalog-model.selected')
  else if (e.key === 'ArrowLeft') target = $('.catalog-family.selected')
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const peers = [...el.parentElement.children],
      i = peers.indexOf(el)
    target = peers[(i + (e.key === 'ArrowDown' ? 1 : -1) + peers.length) % peers.length]
  } else return false
  e.preventDefault()
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  return true
}
