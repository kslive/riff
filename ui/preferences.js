// Profiles belong to a Mac. Speech preferences belong to the current device.
const profileDrivers = { codex: 'Codex', claude: 'Claude', omp: 'OMP', kimi: 'Kimi' }
const driverFor = (f) =>
  f?.tools ||
  { Codex: 'codex', Claude: 'claude', GLM: 'omp', DeepSeek: 'omp', Kimi: 'kimi', OMP: 'omp' }[f?.label]
function profileLogo(f) {
  const prefix = String(f.model || '')
    .toLowerCase()
    .split('/')[0]
  return (
    {
      anthropic: 'Claude',
      zai: 'GLM',
      'zai-coding-plan': 'GLM',
      glm: 'GLM',
      'kimi-code': 'Kimi',
      moonshot: 'Kimi',
      deepseek: 'DeepSeek',
      'deepseek-api': 'DeepSeek',
    }[prefix] ||
    providers.find((v) => f.label?.toLowerCase().startsWith(v.toLowerCase())) ||
    driverFor(f) ||
    f.label
  )
}
function profileTemplates(p, tools) {
  return p.profiles.filter((v) => !v.custom && v.id !== 'shell' && driverFor(v) === tools)
}
function profileOptions(p, f, field) {
  const bases = profileTemplates(p, f.tools)
  const base = bases.find((x) => x.id === f.base) || bases.find((x) => x.id === f.tools) || bases[0]
  const select = (key, label, values, current) =>
    `<label class="pref-field"><span>${label}</span><select data-profile-field="${key}">${values.map(([id, text]) => `<option value="${esc(id)}" ${id === current ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select>${icon('chevron-down', 14)}</label>`
  const picker =
    !f.id && bases.length > 1
      ? select(
          'base',
          f.tools === 'omp' ? 'Профиль OMP' : 'Профиль',
          bases.map((x) => [x.id, x.label]),
          base.id,
        )
      : ''
  const models = base?.models || []
  if (f.tools === 'omp' && models.length && base.id !== 'omp') {
    const selected = models.includes(f.model) ? f.model : models[0]
    return (
      picker +
      select(
        'model',
        'Модель',
        models.map((m) => [m, displayModel(m, base)]),
        selected,
      )
    )
  }
  return picker + field('model', 'Модель', f.tools === 'omp' ? 'provider/model' : 'По умолчанию', 128)
}
function showProfileOffer(p, m, key) {
  const f = m.profile_offer
  const base = p?.profiles.find((x) => x.id === f.base && !x.custom)
  if (!base) return `<div class="action-note">Профиль недоступен на этом Маке</div>`
  const saved = p.profiles.find(
    (v) => v.label === f.label && (v.base || v.id) === f.base && (!f.model || v.model === f.model),
  )
  const subtitle = [p.name, base.label, f.model && displayModel(f.model, base)]
    .filter(Boolean)
    .join(' · ')
  const label = saved ? 'Добавлено' : 'Настроить'
  return `<button class="agent-proposal" data-a="agent-offer" data-host="${esc(p.host)}" data-base="${esc(f.base)}" data-label="${esc(f.label)}" data-model="${esc(f.model || '')}" data-msg="${key}" ${saved ? 'disabled' : ''}>
  ${agentIcon(profileLogo(base), 19)}<span class="grow">${esc(f.label)}<small>${esc(subtitle)}</small></span><span>${label}</span>${icon(saved ? 'check' : 'chevron-right', 14)}</button>`
}
function editProposedProfile(el) {
  const { host, base, label, model } = el.dataset
  const p = macs().find((m) => m.host === host)
  const f = p?.profiles.find((x) => x.id === base && !x.custom)
  if (!f || p.offline || !driverFor(f)) return toast('Профиль на этом Маке недоступен')
  if (model && !f.models?.includes(model) && f.model !== model)
    return toast('Модель уже недоступна на этом Маке')
  s.prefHost = p.host
  s.profileForNew = false
  s.prefs = true
  s.popup = 'settings'
  s.prefPage = 'edit'
  s.profileEdit = {
    tools: driverFor(f),
    custom: true,
    base,
    label,
    model,
    separate: false,
    proposed: true,
  }
  s.confirmRemove = false
  overlay()
}
const voiceMode = () => fromStore('commands', true)
const languages = [
  ['system', 'Как на устройстве'],
  ['ru-RU', 'Русский'],
  ['en-US', 'English'],
]
const voiceLanguage = () => fromStore('speech-language', 'system')
function loadDemoProfiles() {
  for (const p of demoMacs) {
    const saved = fromStore('profiles.' + p.host, null)
    if (Array.isArray(saved)) p.profiles = saved
    applyOrg(p, fromStore('organization.' + p.host, null))
  }
}
function sampleChat(p, f, account = 0, selection = {}) {
  const chat = {
    account: Number(account),
    rev: 1,
    branch: '',
    project: 'Projects',
    cwd: '',
    began: Date.now(),
    options: [],
    tickets: [],
    id: 'preview-' + randomId(),
    hostId: p.host,
    hostLabel: p.name,
    provider: f.label,
    group: selection.group,
    model: selection.model ?? (f.model || f.label),
    effort: selection.effort ?? f.effort ?? '',
    serviceTier: selection.serviceTier ?? f.serviceTier ?? '',
    profile: f.id,
    permissionMode: newChatMode(f),
    title: 'Новый чат',
    note: '',
    prompt: '',
    updated: Date.now(),
    status: 3,
    draft: '',
    messages: [],
    sample: true,
  }
  demos.push(chat)
  if (s.newFolder) storeOrg(p, { type: 'file_chat', chat: chat.id, folder: s.newFolder })
  s.newFolder = ''
  switchChat(chat.id)
  closePanel()
  draw()
  $('#draft')?.focus()
}
function preferenceDetail(p, page) {
  const head =
    page === 'agents'
      ? 'Агенты'
      : page === 'edit'
        ? s.profileEdit?.id
          ? 'Профиль агента'
          : 'Добавить агента'
        : 'Голосовое управление'
  let body = ''
  const group = (title, rows, note = '') =>
    `<section><div class="pref-caption"><h2>${esc(title)}</h2></div><div class="pref-items">${rows}</div>${note ? '<p class="pref-note">' + esc(note) + '</p>' : ''}</section>`
  const pick = (key, label, yes) =>
    act(key, `<span class="grow">${esc(label)}</span>${yes ? icon('check', 16) : ''}`, 'line')
  if (page === 'voice') {
    body =
      group(
        'Микрофон в чате',
        pick('voice-mode:1', 'Команды и диктовка', voiceMode()) +
          pick('voice-mode:0', 'Только диктовка', !voiceMode()),
        'Диктовка заполняет черновик. Отправляешь ты.',
      ) +
      group(
        'Язык распознавания',
        (desktop()
          ? [['system', 'Автоматически'], ...languages.slice(1), ['uk-UA', 'Українська']]
          : languages
        )
          .map(([k, t]) => pick('voice-lang:' + k, t, voiceLanguage() === k))
          .join(''),
        desktop()
          ? 'TinyASR распознаёт речь на этом Маке. Аудио не сохраняется. В черновик попадает только текст.'
          : '',
      ) +
      (voiceMode()
        ? `<section><div class="pref-caption"><h2>Примеры команд</h2></div><div class="phrase-list">${['Покажи задачи', 'Открой терминал', 'Покажи лимиты', 'Открой симуляторы' + (p ? ' на ' + p.name : '')].map((t) => '<span>' + icon('audio-lines', 16) + esc(t) + '</span>').join('')}</div></section>`
        : '')
  } else if (!p) {
    body = noMac()
  } else if (page === 'agents') {
    const scan =
      s.live && p.snapshot?.agentScan && !p.offline
        ? btn('catalog-refresh', 'refresh-cw', 'Найти агентов и модели заново', '', 15)
        : ''
    body =
      '<section><div class="pref-caption"><h2>' +
      esc(p.name) +
      '</h2>' +
      scan +
      '</div><div class="pref-items">' +
      agentPicker(p, 'settings') +
      '</div></section>'
  } else if (page === 'edit' && s.profileEdit) {
    const f = s.profileEdit
    const provider = `<div class="driver-list">${agentTypes(p)
      .filter((k) => !f.id || k === f.tools)
      .map((k) =>
        act(
          'profile-driver:' + k,
          agentIcon(k, 19) + profileDrivers[k],
          k === f.tools ? 'selected' : '',
        ),
      )
      .join('')}</div>`
    const field = (key, title, placeholder, length = 48) =>
      `<label class="pref-field"><span>${esc(title)}</span><input maxlength="${length}" value="${esc(f[key] || '')}" data-profile-field="${key}" placeholder="${esc(placeholder)}" spellcheck="false" autocorrect="off" autocomplete="off"></label>`
    const account =
      (!f.id || f.custom) && ['codex', 'claude'].includes(f.tools)
        ? group(
            'Авторизация',
            pick('profile-auth:0', 'Основной аккаунт', !f.separate) +
              pick('profile-auth:1', 'Отдельный аккаунт', f.separate),
            f.separate && !f.id ? 'После добавления войди в аккаунт через терминал этого профиля.' : '',
          )
        : ''
    const saved = p.profiles.find((v) => v.id === f.id)
    const login =
      saved &&
      (saved.login ?? ['claude', 'codex'].includes(f.tools)) &&
      !!saved.separate === f.separate &&
      p.profiles.some((v) => v.id === 'shell')
        ? group(
            'Вход',
            line('profile-login', 'square-terminal', 'Войти через CLI', icon('arrow-up-right', 15)),
            '',
          )
        : ''
    body =
      group(
        p.name,
        provider + field('label', 'Название', profileDrivers[f.tools]) + profileOptions(p, f, field),
        f.tools === 'omp'
          ? 'Аккаунт и список моделей берутся из выбранного профиля OMP на этом Маке.'
          : '',
      ) +
      account +
      login +
      `<div class="pref-commit">${f.custom && f.id ? act('profile-remove', s.confirmRemove ? 'Подтвердить удаление' : 'Удалить', 'remove-agent') : ''}<div class="spacer"></div>${act('back', 'Отмена', 'cancel-agent')}${act('profile-save', f.id ? 'Сохранить' : 'Добавить', 'save-agent')}</div>`
  }
  return `<section class="preferences" role="dialog" aria-modal="true" aria-label="${head}"><header>${btn('back', 'arrow-left', 'Назад')}<b>${head}</b></header>
   <div class="preferences-body"><div class="pref-content">${body}</div></div></section>`
}
function agentTypes(p) {
  return Object.keys(profileDrivers).filter((k) => !s.live || p?.profiles?.some((v) => v.tools === k))
}
function preferenceAction(k, v, index) {
  const p = popupMac()
  if (k === 'prefs') {
    s.prefs = true
    s.popup = 'settings'
    s.prefPage = v
    if (v === 'edit') {
      const f = index != null ? p.profiles[Number(index)] : null
      const tools = driverFor(f) || agentTypes(p)[0]
      const choices = profileTemplates(p, tools)
      const base = choices.find((t) => t.id === tools) || choices[0]
      s.profileEdit = {
        id: f?.id,
        base: f?.base || f?.id || base?.id,
        tools,
        custom: f?.custom ?? !f,
        label: f?.label || '',
        model: f?.model || (!f && tools === 'omp' ? base?.model || base?.models?.[0] : '') || '',
        separate: !!f?.separate,
      }
      s.confirmRemove = false
    }
  } else if (k === 'voice-mode') remember('commands', v === '1')
  else if (k === 'voice-lang') remember('speech-language', v)
  else if (k === 'profile-driver' && !s.profileEdit.id) {
    if (s.profileEdit.tools === v) return
    const options = profileTemplates(p, v)
    const base = options.find((t) => t.id === v) || options[0]
    s.profileEdit.base = base?.id
    s.profileEdit.model = base?.model || base?.models?.[0] || ''
    s.profileEdit.tools = v
    if (!['claude', 'codex'].includes(v)) s.profileEdit.separate = false
  } else if (k === 'profile-auth') s.profileEdit.separate = v === '1'
  else if (k === 'profile-login') {
    const f = p?.profiles.find((profile) => profile.id === s.profileEdit?.id)
    if (!f || p.offline) return toast('Мак не в сети')
    if (!s.live) return toast('Вход доступен в приложении на подключённом Маке')
    s.popup = ''
    s.prefs = false
    s.prefPage = ''
    s.profileForNew = false
    s.profileEdit = null
    s.newFolder = ''
    const chat = ls.runs.find(
      (c) => c.hostId === p.host && c.profile === f.id && c.local && !terminalIn(c),
    )
    if (chat) switchChat(chat.id)
    else startAgent(p, f)
    openTerminal(p, { ...f, login: true }, current())
    draw()
    return
  } else if (k === 'profile-save' || k === 'profile-remove') {
    if (k === 'profile-remove' && !s.confirmRemove) {
      s.confirmRemove = true
      overlay()
      return
    }
    return saveProfile(p, k === 'profile-remove')
  }
  overlay()
  if (k === 'prefs') $('.preferences-body').scrollTop = 0
}
async function saveProfile(p, remove) {
  const form = s.profileEdit
  if (!p || !form || form.busy) return
  const label = form.label.trim() || profileDrivers[form.tools],
    model = form.model.trim()
  if (
    !remove &&
    p.profiles.some((v) => v.id !== form.id && v.label.toLowerCase() === label.toLowerCase())
  )
    return toast('Укажи уникальное название профиля')
  if (!remove && model && (/[\s\u0000-\u001f]/.test(model) || model.startsWith('-')))
    return toast('Проверь идентификатор модели')
  const item = {
    id: form.id,
    base: form.base,
    tools: form.tools,
    label,
    model: model || null,
    separate: !!form.separate,
  }
  form.busy = true
  try {
    if (s.live) {
      const profiles = await rpc(p, { type: remove ? 'profile_remove' : 'profile_save', ...item })
      p.profiles = profiles
      if (p.snapshot) p.snapshot.profiles = profiles
    } else {
      if (remove) p.profiles = p.profiles.filter((f) => f.id !== form.id)
      else if (form.id)
        Object.assign(
          p.profiles.find((f) => f.id === form.id),
          item,
          { edited: true },
        )
      else p.profiles.push({ ...item, id: 'profile-' + randomId(), custom: true })
      remember('profiles.' + p.host, p.profiles)
    }
    if (s.profileEdit === form) {
      if (form.proposed) {
        s.prefs = false
        s.prefPage = ''
        s.popup = ''
      } else if (s.profileForNew) {
        s.prefPage = ''
        s.profileForNew = false
        s.prefs = false
        s.popup = 'profiles'
      } else s.prefPage = 'agents'
      s.profileEdit = null
      draw()
    }
  } catch (e) {
    toast(e.message || 'Не удалось сохранить профиль')
  } finally {
    form.busy = false
  }
}
