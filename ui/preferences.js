// Profiles belong to a Mac. Speech preferences belong to the current device.
const profileDrivers = { codex: 'Codex', claude: 'Claude', omp: 'OMP', kimi: 'Kimi' }
const driverFor = (f) =>
  f?.tools ||
  { Codex: 'codex', Claude: 'claude', GLM: 'omp', DeepSeek: 'omp', Kimi: 'kimi', OMP: 'omp' }[f?.label]
function profileLogo(f) {
  if (f.tools === 'codex') return 'Codex'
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
// Use the Mac's profile order, never the picker order or the list of
// successful quota requests. A second preset can still share login 1.
function codexLogins(p) {
  return (p?.profiles || []).filter((v) => v.separate && driverFor(v) === 'codex')
}
function codexNumber(p, f) {
  if (driverFor(f) !== 'codex') return 0
  const extra = codexLogins(p)
  if (!extra.length) return 0
  if (!f.separate) return 1
  const i = extra.findIndex((v) => v.id === f.id)
  return i < 0 ? 0 : i + 2
}
function accountLabel(p, f) {
  const n = codexNumber(p, f)
  if (!n) return f.label
  const name = 'Codex ' + n
  return f.label === 'Codex' || f.label === name ? name : n + ' · ' + f.label
}
function accountMark(p, f) {
  const n = codexNumber(p, f)
  return n ? `<small class="codex-number" title="${esc(accountLabel(p, f))}">${n}</small>` : ''
}
function codexTemplate(p) {
  const bases = profileTemplates(p, 'codex')
  return bases.find((v) => v.id === 'codex') || bases[0]
}
function canSignIn(p, f) {
  return s.live && !p.offline && !!f && f.login !== false && p.profiles.some((v) => v.id === 'shell')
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
          f.tools === 'omp' ? tr("Профиль OMP") : tr("Профиль"),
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
        tr("Модель"),
        models.map((m) => [m, displayModel(m, base)]),
        selected,
      )
    )
  }
  return picker + field('model', tr("Модель"), f.tools === 'omp' ? 'provider/model' : tr("По умолчанию"), 128)
}
function showProfileOffer(p, m, key) {
  const f = m.profile_offer
  const base = p?.profiles.find((x) => x.id === f.base && !x.custom)
  if (!base) return `<div class="action-note">${tr("Профиль недоступен на этом Маке")}</div>`
  const saved = p.profiles.find(
    (v) => v.label === f.label && (v.base || v.id) === f.base &&
      (!f.model || v.model === f.model) && (!f.separate || v.separate),
  )
  const subtitle = [p.name, base.label, f.separate && tr("отдельный вход"), f.model && displayModel(f.model, base)]
    .filter(Boolean)
    .join(' · ')
  const label = saved ? tr("Добавлено") : tr("Настроить")
  return `<button class="agent-proposal" data-a="agent-offer" data-host="${esc(p.host)}" data-base="${esc(f.base)}" data-label="${esc(f.label)}" data-model="${esc(f.model || '')}" data-separate="${f.separate === true}" data-msg="${key}" ${saved ? 'disabled' : ''}>
  ${agentIcon(profileLogo(base), 19)}<span class="grow">${esc(f.label)}<small>${esc(subtitle)}</small></span><span>${label}</span>${icon(saved ? 'check' : 'chevron-right', 14)}</button>`
}
function editProposedProfile(el) {
  const { host, base, label, model } = el.dataset
  const separate = el.dataset.separate === 'true'
  const p = macs().find((m) => m.host === host)
  const f = p?.profiles.find((x) => x.id === base && !x.custom)
  if (!f || p.offline || !driverFor(f)) return toast(tr("Профиль на этом Маке недоступен"))
  if (model && !f.models?.includes(model) && f.model !== model)
    return toast(tr("Модель уже недоступна на этом Маке"))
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
    separate,
    newCodex: separate && driverFor(f) === 'codex',
    proposed: true,
  }
  s.confirmRemove = false
  overlay()
}
const voiceMode = () => fromStore('commands', true)
const voiceAutoSend = () => fromStore('speech-auto-send', true)
const languages = () => [
  ['system', tr("Как на устройстве")],
  ['ru-RU', 'Русский'],
  ['en-US', 'English'],
]
const voiceLanguage = () => {
  const language = fromStore('speech-language', 'system')
  return language === 'ru-RU' || language === 'en-US' ? language : 'system'
}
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
    title: tr("Новый чат"),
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
      ? tr("Агенты")
      : page === 'edit'
        ? s.profileEdit?.id
          ? tr("Профиль агента")
          : s.profileEdit?.newCodex ? tr("Добавить аккаунт Codex") : tr("Добавить агента")
        : page === 'alerts' ? tr("Уведомления агентов") : tr("Голосовое управление")
  let body = ''
  const group = (title, rows, note = '') =>
    `<section><div class="pref-caption"><h2>${esc(title)}</h2></div><div class="pref-items">${rows}</div>${note ? '<p class="pref-note">' + esc(note) + '</p>' : ''}</section>`
  const pick = (key, label, yes) =>
    act(key, `<span class="grow">${esc(label)}</span>${yes ? icon('check', 16) : ''}`, 'line')
  if (page === 'alerts' && desktop()) {
    const a = ls.macAlerts || {}
    const note = a.pending ? tr("Разреши уведомления в окне macOS.")
      : a.blocked ? tr("Уведомления отключены в macOS. Открой настройки системы и разреши их для Riff.")
      : a.failed ? tr("Не удалось запросить разрешение. Попробуй ещё раз.")
      : tr("Riff сообщит о вопросах, запросах разрешения и ответах со всех Маков, даже если окно закрыто. В открытом чате баннеры не появляются.")
    body = group(
      tr("Все чаты"),
      pick('alerts:on', tr("Включено"), !!a.enabled) + pick('alerts:off', tr("Выключено"), !a.enabled && !a.pending),
      note,
    ) + group(
      tr("Содержание"),
      pick('alerts:private', tr("Только статус"), !a.preview) +
        pick('alerts:preview', tr("Текст ответов и вопросов"), !!a.preview),
      tr("Текст может появиться на экране блокировки, если это разрешено в macOS."),
    ) + group(
      tr("Звук и показ"),
      pick('alerts:sound', tr("Со звуком"), a.sound !== false) +
        pick('alerts:silent', tr("Без звука"), a.sound === false) +
        (a.enabled ? pick('alerts:test', tr("Отправить пробное уведомление"), false) : '') +
        pick('alerts:system', tr("Настройки уведомлений macOS"), false),
    )
  } else if (page === 'alerts' && android()) {
    const on = alertsEnabled()
    const issue = window.CoveAndroid.alertsIssue?.(nativeTicket)
    const preview = window.CoveAndroid.alertPreviews?.(nativeTicket)
    body = group(
      tr("Все чаты"),
      pick('alerts:on', tr("Включено"), on) + pick('alerts:off', tr("Выключено"), !on),
      issue || tr("Основной Mac передаёт вопросы, запросы разрешения и результаты со всех подключённых Маков. В фоне Android показывает тихое уведомление о связи."),
    ) + group(
      tr("Содержание"),
      pick('alerts:private', tr("Только статус"), !preview) +
        pick('alerts:preview', tr("Текст ответов и вопросов"), preview),
      tr("Включи короткие отрывки из чатов. На экране блокировки их видимость зависит от настроек Android."),
    ) + group(
      tr("Звук и показ"),
      (on ? pick('alerts:test', tr("Отправить пробное уведомление"), false) : '') +
        pick('alerts:system', tr("Настройки уведомлений Android"), false),
      tr("Для вопросов и результатов можно выбрать разные звуки."),
    )
  } else if (page === 'voice') {
    body =
      group(
        tr("Микрофон в чате"),
        pick('voice-mode:1', tr("Команды и диктовка"), voiceMode()) +
          pick('voice-mode:0', tr("Только диктовка"), !voiceMode()),
      ) +
      group(
        tr("После паузы в речи"),
        pick('voice-send:auto', tr("Отправить сообщение"), voiceAutoSend()) +
          pick('voice-send:draft', tr("Оставить в черновике"), !voiceAutoSend()),
        tr("Продолжи говорить, чтобы отложить отправку. Карандаш оставит текст для правки."),
      ) +
      group(
        tr("Язык распознавания"),
        (localSpeech()
          ? [['system', tr("Автоматически")], ...languages().slice(1)]
          : languages()
        )
          .map(([k, t]) => pick('voice-lang:' + k, t, voiceLanguage() === k))
          .join(''),
        desktop()
          ? tr("TinyASR распознаёт речь на этом Маке. Аудио не сохраняется. В черновик попадает только текст.")
          : android()
            ? tr("TinyASR распознаёт речь на этом устройстве без сети. Аудио не сохраняется.")
            : '',
      ) +
      (voiceMode()
        ? `<section><div class="pref-caption"><h2>${tr("Примеры команд")}</h2></div><div class="phrase-list">${[tr("Покажи задачи"), tr("Открой терминал"), tr("Покажи лимиты"), tr("Открой симуляторы") + (p ? tr(" на ") + p.name : '')].map((t) => '<span>' + icon('audio-lines', 16) + esc(t) + '</span>').join('')}</div></section>`
        : '')
  } else if (!p) {
    body = noMac()
  } else if (page === 'agents') {
    const scan =
      s.live && p.snapshot?.agentScan && !p.offline
        ? btn('catalog-refresh', 'refresh-cw', tr("Найти агентов и модели заново"), '', 15)
        : ''
    body =
      '<section><div class="pref-caption"><h2>' +
      esc(p.name) +
      '</h2>' +
      scan +
      '</div><div class="pref-items">' +
      agentPicker(p, 'settings') +
      (codexTemplate(p)
        ? line('profile-codex', 'plus', tr("Добавить аккаунт Codex"), icon('chevron-right', 14))
        : '') +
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
      !f.newCodex && (!f.id || f.custom) && ['codex', 'claude'].includes(f.tools)
        ? group(
            tr("Авторизация"),
            pick('profile-auth:0', tr("Основной аккаунт"), !f.separate) +
              pick('profile-auth:1', tr("Отдельный аккаунт"), f.separate),
            f.separate && !f.id ? tr("После добавления войди в аккаунт через терминал этого профиля.") : '',
          )
        : ''
    const saved = p.profiles.find((v) => v.id === f.id)
    const login =
      saved &&
      (saved.login ?? ['claude', 'codex'].includes(f.tools)) &&
      !!saved.separate === f.separate &&
      p.profiles.some((v) => v.id === 'shell')
        ? group(
            tr("Вход"),
            line('profile-login', 'square-terminal', tr("Войти через CLI"), icon('arrow-up-right', 15)),
            '',
          )
        : ''
    const add = f.newCodex && canSignIn(p, p.profiles.find((v) => v.id === f.base)) ? tr("Добавить и войти") : tr("Добавить")
    body =
      group(
        p.name,
        f.newCodex
          ? field('label', tr("Название"), f.label)
          : provider + field('label', tr("Название"), profileDrivers[f.tools]) + profileOptions(p, f, field),
        f.newCodex
          ? tr("Отдельный вход через ChatGPT на этом Маке. У каждого аккаунта свои чаты, модели и лимиты.")
          : f.tools === 'omp'
          ? tr("Аккаунт и список моделей берутся из выбранного профиля OMP на этом Маке.")
          : '',
      ) +
      account +
      login +
      `<div class="pref-commit">${f.custom && f.id ? act('profile-remove', s.confirmRemove ? tr("Подтвердить удаление") : tr("Удалить"), 'remove-agent') : ''}<div class="spacer"></div>${act('back', tr("Отмена"), 'cancel-agent')}${act('profile-save', f.id ? tr("Сохранить") : add, 'save-agent')}</div>`
  }
  return `<section class="preferences" role="dialog" aria-modal="true" aria-label="${head}"><header>${btn('back', 'arrow-left', tr("Назад"))}<b>${head}</b></header>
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
  } else if (k === 'profile-codex') {
    const base = p && codexTemplate(p)
    if (!base || p.offline) return toast(tr("Профиль на этом Маке недоступен"))
    const n = codexLogins(p).length + 2
    let label = 'Codex ' + n
    const names = new Set(p.profiles.map((v) => v.label.toLowerCase()))
    for (let i = 2; names.has(label.toLowerCase()); i++) label = 'Codex ' + n + ' (' + i + ')'
    s.prefHost = p.host
    s.prefPage = 'edit'
    s.profileForNew = false
    s.profileEdit = { tools: 'codex', base: base.id, label, model: '', custom: true, separate: true, newCodex: true }
    s.confirmRemove = false
  } else if (k === 'alerts' && desktop()) {
    window.webkit?.messageHandlers?.chrome?.postMessage('alerts:' + v)
    return
  } else if (k === 'alerts' && android()) {
    window.CoveAndroid.alerts?.(nativeTicket, v)
    return
  } else if (k === 'voice-mode') remember('commands', v === '1')
  else if (k === 'voice-send') remember('speech-auto-send', v === 'auto')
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
    if (!f || p.offline) return toast(tr("Мак не в сети"))
    if (!s.live) return toast(tr("Вход доступен в приложении на подключённом Маке"))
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
  const signIn = form.newCodex && canSignIn(p, p.profiles.find((f) => f.id === form.base))
  if (form.newCodex && !form.label.trim()) return toast(tr("Укажи уникальное название профиля"))
  const label = form.label.trim() || profileDrivers[form.tools],
    model = form.model.trim()
  if (
    !remove &&
    p.profiles.some((v) => v.id !== form.id && v.label.toLowerCase() === label.toLowerCase())
  )
    return toast(tr("Укажи уникальное название профиля"))
  if (!remove && model && (/[\s\u0000-\u001f]/.test(model) || model.startsWith('-')))
    return toast(tr("Проверь идентификатор модели"))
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
      if (form.newCodex) {
        const saved = p.profiles.find((v) => v.label === label && v.separate && v.tools === 'codex')
        if (saved && signIn && canSignIn(p, saved) && popupMac()?.host === p.host) {
          form.id = saved.id
          return preferenceAction('profile-login')
        }
      }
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
    toast(e.message || tr("Не удалось сохранить профиль"))
  } finally {
    form.busy = false
  }
}
