// Profiles belong to a Mac. Speech preferences belong to the current device.
const profileDrivers = { codex: 'Codex', claude: 'Claude', omp: 'OMP', kimi: 'Kimi' }
const driverFor = (f) =>
  f?.tools ||
  { Codex: 'codex', Claude: 'claude', GLM: 'omp', DeepSeek: 'omp', Kimi: 'kimi', OMP: 'omp' }[f?.label]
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
function sampleChat(p, f, account = 0) {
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
    model: f.model || f.label,
    profile: f.id,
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
        languages.map(([k, t]) => pick('voice-lang:' + k, t, voiceLanguage() === k)).join(''),
      ) +
      (voiceMode()
        ? `<section><div class="pref-caption"><h2>Примеры команд</h2></div><div class="phrase-list">${['Покажи задачи', 'Открой терминал', 'Покажи лимиты', 'Открой симуляторы' + (p ? ' на ' + p.name : '')].map((t) => '<span>' + icon('audio-lines', 16) + esc(t) + '</span>').join('')}</div></section>`
        : '')
  } else if (!p) {
    body = noMac()
  } else if (page === 'agents') {
    const pins = macPins(p, 'models')
    const rows = orderedProfiles(p)
      .filter((v) => v.id !== 'shell' && driverFor(v))
      .map((v) => {
        const yes = pins.includes(v.id)
        return `<div class="pref-profile">${act('prefs:edit:' + v.i, agentIcon(v.label === profileDrivers[driverFor(v)] || ['GLM', 'DeepSeek'].includes(v.label) ? v.label : driverFor(v), 22) + `<span class="grow">${esc(v.label)}<small>${esc([profileDrivers[driverFor(v)] !== v.label ? profileDrivers[driverFor(v)] : '', v.model === v.label ? '' : v.model || 'По умолчанию', v.separate ? 'Отдельный вход' : ''].filter(Boolean).join(' · '))}</small></span>`, 'profile-select')}${btn('model-pin:' + v.i, yes ? 'pin-off' : 'pin', yes ? 'Открепить' : 'Закрепить профиль', 'pin-place' + (yes ? ' is-pinned' : ''), 16)}${btn('prefs:edit:' + v.i, 'chevron-right', 'Изменить ' + v.label, '', 16)}</div>`
      })
      .join('')
    const allowed = agentTypes(p).length > 0
    body = group(
      p.name,
      rows +
        (allowed
          ? line('prefs:edit', 'plus', 'Добавить агента', '', 'add-agent')
          : '<p class="pref-note">Запусти хост с доступом к агентам.</p>'),
      '',
    )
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
      ['claude', 'codex'].includes(f.tools) &&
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
        provider +
          field('label', 'Название', profileDrivers[f.tools]) +
          field('model', 'Модель', f.tools === 'omp' ? 'provider/model' : 'По умолчанию', 128),
        f.tools === 'omp' ? 'Для GLM и DeepSeek укажи идентификатор модели из OMP на этом Маке.' : '',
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
      s.profileEdit = {
        id: f?.id,
        tools,
        custom: f?.custom ?? !f,
        label: f?.label || '',
        model: f?.model || '',
        separate: !!f?.separate,
      }
      s.confirmRemove = false
    }
  } else if (k === 'voice-mode') remember('commands', v === '1')
  else if (k === 'voice-lang') remember('speech-language', v)
  else if (k === 'profile-driver' && !s.profileEdit.id) {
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
      if (s.profileForNew) {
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
