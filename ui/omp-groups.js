// Group definitions are scoped to one host. The server snapshots the member
// IDs on the first turn and rechecks every change, fork and worker request.
function macGroups(p) {
  return s.live ? p.snapshot?.groups || [] : fromStore('groups.' + p.host, [])
}
function ompProfiles(p, group) {
  const rows = orderedProfiles(p).filter((v) => driverFor(v) === 'omp')
  return group ? group.profiles.map((id) => rows.find((f) => f.id === id)).filter(Boolean) : rows
}
function pickerGroup(state) {
  return state.family?.name === 'OMP' && state.mode !== 'assistant' ? state.group : null
}
function pickerGroupBar(state) {
  if (state.family.name !== 'OMP' || state.mode === 'assistant') return ''
  const groups = macGroups(state.p)
  const g = state.group
  const canEdit = state.mode === 'settings'
  if (!groups.length && !g && !canEdit) return ''
  const items = groups.map(
    (v) => `<option value="${esc(v.id)}" ${g?.id === v.id ? 'selected' : ''}>${esc(v.label)}</option>`,
  )
  if (g && !groups.some((v) => v.id === g.id))
    items.push(`<option value="${esc(g.id)}" selected disabled>${esc(g.label)} · ${tr("удалена")}</option>`)
  return `<div class="catalog-groups">${icon('layers', 13)}
  <select id="omp-group" aria-label="${tr("Группа OMP")}"><option value="">${tr("Все профили")}</option>${items.join('')}</select>
  ${canEdit && g ? btn('catalog-group-edit', 'pencil', tr("Изменить группу"), '', 13) : ''}
  ${canEdit ? act('catalog-group-new', icon('plus', 13) + tr("Группа"), 'catalog-group-new', tr("Создать группу")) : ''}</div>`
}
function chooseGroup(id) {
  const state = catalogUI
  if (!state || state.family.name !== 'OMP' || state.mode === 'assistant') return
  const g = macGroups(state.p).find((v) => v.id === id)
  const f = g ? ompProfiles(state.p, g)[0] : state.family.profiles[0]
  if (!f && state.mode !== 'settings') {
    toast(tr("Профили этой группы сейчас недоступны"))
    overlay()
    return
  }
  state.group = g
  const choice = f || state.family.profiles[0]
  state.active.set('OMP', choice.id)
  selectCatalogProfile(state, choice)
  overlay()
}
function groupEditor(state) {
  const draft = state.edit
  const profiles = ompProfiles(state.p)
  const lines = profiles
    .map((f) => {
      const checked = draft.profiles.includes(f.id)
      return `<button data-a="catalog-group-member:${esc(f.id)}" aria-pressed="${checked}" class="catalog-model${checked ? ' selected' : ''}">${agentIcon(profileLogo(f), 14)}<span class="grow">${esc(f.label)}</span>${icon(checked ? 'circle-check' : 'circle', 15)}</button>`
    })
    .join('')
  return `<div class="catalog-detail group-edit"><div class="catalog-head">${icon('layers', 15)}<b class="grow">${draft.id ? tr("Группа OMP") : tr("Новая группа OMP")}</b>${btn('catalog-group-cancel', 'x', tr("Закрыть"), '', 15)}</div>
  <input id="omp-group-label" maxlength="48" placeholder="${tr("Название группы")}" aria-label="${tr("Название группы")}" value="${esc(draft.label)}">
  <div class="catalog-models" data-keep="group-members">${lines}</div>
  <p>${profiles.length < 2 ? tr("Нужно хотя бы два профиля OMP на этом Маке.") : tr("Выбери от двух профилей. В существующих чатах состав сохранится.")}</p>
  <div class="catalog-foot">${draft.id ? act('catalog-group-remove', draft.confirm ? tr("Подтвердить удаление") : tr("Удалить"), 'group-remove') : ''}
    <button class="catalog-apply" data-a="catalog-group-save" ${!draft.label.trim() || draft.profiles.length < 2 ? 'disabled' : ''}>${draft.id ? tr("Сохранить") : tr("Создать")}</button>
  </div></div>`
}
async function groupAction(state, k, v) {
  if (state.mode !== 'settings' || state.saving || state.family.name !== 'OMP') return
  const p = state.p,
    draft = state.edit
  if (k === 'catalog-group-new' || k === 'catalog-group-edit') {
    const g = k === 'catalog-group-edit' ? state.group : null
    state.edit = {
      id: g?.id,
      label: g?.label || '',
      profiles: g ? ompProfiles(p, g).map((f) => f.id) : [],
    }
    overlay()
    $('#omp-group-label')?.focus()
    return
  }
  if (!draft) return
  if (k === 'catalog-group-cancel') {
    state.edit = null
    overlay()
    return
  }
  if (k === 'catalog-group-member') {
    if (!ompProfiles(p).some((f) => f.id === v)) return
    draft.profiles = draft.profiles.includes(v)
      ? draft.profiles.filter((id) => id !== v)
      : [...draft.profiles, v]
    draft.confirm = false
    overlay()
    return
  }
  const remove = k === 'catalog-group-remove'
  if (remove && !draft.confirm) {
    draft.confirm = true
    overlay()
    return
  }
  if (!remove && k !== 'catalog-group-save') return
  const body = remove
    ? { type: 'group_remove', id: draft.id }
    : { type: 'group_save', id: draft.id, label: draft.label.trim(), profiles: draft.profiles }
  state.saving = true
  try {
    const g = s.live ? await rpc(p, body) : { ...body, id: body.id || randomId() }
    if (!remove && !g?.id) throw Error(tr("Обнови Riff на этом Маке"))
    const groups = macGroups(p).filter((t) => t.id !== draft.id && t.id !== g?.id)
    if (!remove) groups.push(g)
    if (s.live) p.snapshot.groups = groups
    else remember('groups.' + p.host, groups)
    if (state === catalogUI) {
      state.edit = null
      chooseGroup(remove ? '' : g.id)
      toast(remove ? tr("Группа удалена") : tr("Группа сохранена"))
    }
  } catch (e) {
    toast(e.message || tr("Не удалось сохранить группу"))
  } finally {
    state.saving = false
  }
}
function groupInput(el) {
  const draft = catalogUI?.edit
  if (!draft) return
  draft.label = el.value
  draft.confirm = false
  const save = $('[data-a="catalog-group-save"]')
  if (save) save.disabled = !draft.label.trim() || draft.profiles.length < 2
}
function groupMembers(c, p) {
  if (!c.group) return ''
  const selected = c.nextProfile || c.profile
  const accounts = ompProfiles(p, c.group).map(
    (f) =>
      `<button data-a="group-switch:${esc(f.id)}" class="catalog-account${selected === f.id ? ' selected' : ''}" aria-pressed="${selected === f.id}" title="${esc(f.label)}">${agentIcon(profileLogo(f), 12)}<span>${esc(pickerAccount(f, 'OMP'))}</span></button>`,
  )
  return `<div class="chat-group">${icon('layers', 13)}<b class="grow">${esc(c.group.label)}</b>${c.nextProfile ? `<span>${tr("Со следующего сообщения")}</span>` : ''}</div>
    <div class="catalog-accounts" aria-label="${tr("Участники группы")}">${accounts.join('') || tr("Нет доступных профилей")}</div>`
}
function switchGroupMember(c, id) {
  if (!c?.group || c.parent || s.popup !== 'models') return
  const target = ompProfiles(hostOf(c), c.group).find((f) => f.id === id)
  if (!target || id === (c.nextProfile || c.profile)) return
  if (
    c.working ||
    c.queued ||
    c.submitting ||
    c.permission ||
    workersOf(c).some((w) => w.working) ||
    ['offered', 'running'].includes(c.offer?.status)
  )
    return toast(tr("Дождись завершения текущего задания"))
  if (c.live && !c.local) {
    c.nextProfile = c.profile === id ? null : id
  } else {
    c.profile = id
    c.provider = target.label
  }
  c.modelSettings = null
  c.modelChoice = c.model = target.model || ''
  c.effort = target.effort || ''
  c.serviceTier = target.serviceTier || ''
  c.permissionMode = 'ask'
  c.overrides = { permissionMode: 'ask', effort: c.effort, serviceTier: c.serviceTier }
  draw()
}
