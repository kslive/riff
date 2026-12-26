// A model choice takes effect on the next turn.
const demoFamilies = {
  Codex: ['GPT-5.5', 'GPT-5.4', 'GPT-5.4 mini', 'GPT-5.3 Codex'],
  Claude: ['Opus 4.8', 'Sonnet 4.6', 'Haiku 4.5'],
  Kimi: ['K2', 'K2 Thinking'],
  GLM: ['GLM', 'GLM Air'],
  DeepSeek: ['DeepSeek', 'DeepSeek Reasoner'],
  OMP: ['OMP'],
}
const choiceName = {
  get ask(){return tr("Спрашивать")},
  get auto(){return tr("Автопроверка")},
  get 'accept-edits'(){return tr("Разрешать правки")},
  get 'full-access'(){return tr("Полный доступ")},
}
const choiceIcon = {
  ask: 'hand',
  auto: 'shield-check',
  'accept-edits': 'file-pen-line',
  'full-access': 'shield-alert',
}
const choiceDesc = {
  get ask(){return tr("Запрашивать разрешение на действия")},
  get auto(){return tr("Агент проверяет запросы сам")},
  get 'accept-edits'(){return tr("Спрашивать о действиях кроме правок")},
  get 'full-access'(){return tr("Доступ к файлам и сети без запросов")},
}
function modelChoices(c) {
  const f = profileOf(c)
  if (!f) return [c.model || c.provider]
  const options =
    f.models || (!s.live ? demoFamilies[f.label] || demoFamilies[profileDrivers[driverFor(f)]] : [])
  return [
    ...new Set([
      f.model || (!s.live ? c.model : '') || '',
      ...(options || []),
      ...(c.model ? [c.model] : []),
    ]),
  ]
}
function modelCaps(c) {
  const agent = profileOf(c)
  const name = (c?.modelChoice ?? c?.model) || agent?.model || ''
  if (agent?.capabilities && Object.hasOwn(agent.capabilities, name)) return agent.capabilities[name]
  if (!s.live && ['claude', 'codex'].includes(driverFor(agent)))
    return {
      efforts:
        driverFor(agent) === 'codex' ? ['low', 'medium', 'high', 'xhigh'] : ['low', 'medium', 'high'],
      defaultEffort: 'medium',
    }
  return { efforts: [], fast: false }
}
function displayModel(name, profile) {
  if (!name) {
    const resolved = profile?.tools === 'claude' && profile.capabilities?.['']?.title
    return tr("По умолчанию") + (resolved ? ' · ' + displayModel(resolved).replace(/^Claude /, '') : '')
  }
  const title = profile?.capabilities?.[name]?.title
  const label = (title && title !== name ? title : name.split('/').pop())
    .replace(/\s+\(Retiring .+\)$/, '')
    .replace(/\s+(\d+)x Usage Cost$/i, ' · ×$1')
    .replace(
      /^gpt-(\d+(?:\.\d+)?)(?:-([a-z0-9-]+))?$/i,
      (_, num, family) =>
        'GPT-' +
        num +
        (family
          ? ' ' + family.replace(/(^|-)(\w)/g, (_, a, b) => (a ? ' ' : '') + b.toUpperCase())
          : ''),
    )
    .replace(
      /^claude-(\w+)-(\d+)-(\d+)(?:-\d{8})?$/i,
      (_, family, a, b) => 'Claude ' + family[0].toUpperCase() + family.slice(1) + ' ' + a + '.' + b,
    )
    .replace(/^(opus|sonnet|haiku|fable)$/i, (v) => v.charAt(0).toUpperCase() + v.slice(1))
    .replace(
      /^deepseek-(v[\d.]+-)?(.+)$/i,
      (_, version, model) =>
        'DeepSeek ' +
        (version ? version.slice(0, -1).toUpperCase() + ' ' : '') +
        model[0].toUpperCase() +
        model.slice(1),
    )
    .replace(/^glm-([\d.]+)(.*)$/i, 'GLM $1$2')
    .replace(/^k([\d.]+)-pro$/i, 'K$1 Pro')
  return label || name
}
function composerModel(c, f) {
  const resolved = f?.tools === 'claude' && f.capabilities?.['']?.title
  return displayModel(c.model || resolved || c.provider, f)
}
function speedOptions(caps) {
  // A pre-tier host can advertise just the original Fast switch.
  return caps.serviceTiers ?? (caps.fast ? [{ id: 'priority' }] : [])
}
function speedAllowed(caps, id) {
  return !id || id === 'default' || speedOptions(caps).some((t) => t.id === id)
}
function speedName(id, name) {
  if (id === 'default') return tr('Обычная')
  if (id === 'fast' || id === 'priority') return tr('Быстро')
  if (id === 'ultrafast') return tr('Ультрабыстро')
  return name || id
}
function speedControl(caps, selected) {
  const options = speedOptions(caps)
  if (!options.length) return ''
  const list = [{ id: 'default' }, ...options]
  return `<div class="speed-options" role="group" aria-label="${tr('Скорость ответа')}">${list.map(({ id, name }) => {
    const label = speedName(id, name)
    const hint = id === 'default' ? label : label + ' · ' + tr('Ускоренный ответ расходует больше лимита')
    return `<button type="button" class="speed-option" data-a="model-speed:${esc(id)}" aria-pressed="${selected === id}" title="${esc(hint)}">${esc(label)}</button>`
  }).join('')}</div>`
}
function turnSettings(c) {
  const caps = modelCaps(c)
  return {
    effort: caps.efforts.includes(c.effort) ? c.effort : '',
    serviceTier: speedOptions(caps).length ? (speedAllowed(caps, c.serviceTier) && c.serviceTier || 'default') : '',
  }
}
// Remember explicit choices while switching models, never across profiles.
function chooseModel(c, model) {
  if (model === (c.modelChoice ?? c.model ?? '')) return
  const settings = (c.modelSettings ||= new Map())
  settings.set(c.modelChoice ?? c.model ?? '', { effort: c.effort, serviceTier: c.serviceTier })
  c.model = model
  if (!c.pickerProfile) c.modelChoice = model
  const { effort, serviceTier } = settings.get(model) || c
  const caps = modelCaps(c)
  c.effort = caps.efforts.includes(effort) ? effort : ''
  c.serviceTier = speedOptions(caps).length && speedAllowed(caps, serviceTier) ? serviceTier || '' : ''
  if (!c.pickerProfile) {
    c.overrides = { ...c.overrides, effort: c.effort, serviceTier: c.serviceTier }
    savePendingChoice(c)
  }
}
function missingSetting(c, caps = modelCaps(c)) {
  if (!s.live) return ''
  if (c.effort && !caps.efforts.includes(c.effort)) return effortLabel(c.effort)
  if (!speedAllowed(caps, c.serviceTier)) return speedName(c.serviceTier)
  return ''
}
function readyToSend(c) {
  if (!missingSetting(c)) return true
  toast(tr("Выбранная настройка недоступна. Проверь меню модели."))
  return false
}
const effortLabel = (level) =>
  ({
    low: tr('Низкая'),
    medium: tr('Средняя'),
    high: tr('Высокая'),
    xhigh: tr('Очень высокая'),
    minimal: tr('Минимальная'),
    none: tr('Выкл.'),
    off: tr('Выкл.'),
    on: tr('Вкл.'),
    auto: tr("Авто"),
    max: tr('Максимальная'),
    ultra: tr('Ультра'),
    persistent: tr('Постоянная'),
  })[level] ||
  level ||
  tr("Авто")
function effortControl(c) {
  const caps = modelCaps(c)
  const { efforts, fast, defaultEffort } = caps
  const missing = missingSetting(c, caps)
  if (!speedOptions(caps).length && !efforts.length && !missing) return ''
  const { effort, serviceTier } = turnSettings(c)
  const selected = effort || defaultEffort || (efforts.length === 1 ? efforts[0] : '')
  // Unknown provider default gets an Auto stop until a level is chosen.
  const stops = !selected && efforts.length ? ['', ...efforts] : efforts
  const idx = Math.max(0, stops.indexOf(selected))
  const ratio = stops.length > 1 ? idx / (stops.length - 1) : 0
  // A range can put seven stops less than a finger-width apart on a phone.
  // Native selection also keeps the exact level if the catalogue reorders.
  const list = (android() || missing) && efforts.length
  const slider =
    list
      ? `<label class="effort-select"><select id="effort-range" aria-label="${tr("Глубина рассуждения")}">
        ${missing && !effort ? `<option selected disabled value="">${esc(missing)}</option>` : !selected ? `<option selected value="">${tr("Авто")}</option>` : ''}
        ${efforts.map((x) => `<option value="${esc(x)}" ${x === selected && (!missing || effort) ? 'selected' : ''}>${esc(effortLabel(x))}</option>`).join('')}
        </select>${icon('chevron-down', 13)}</label>`
      : efforts.length > 1
      ? `<div class="effort-range" style="--slot:${ratio}">
      <div class="effort-track">${stops.map((x, i) => `<i class="${i <= idx ? 'filled' : ''}" title="${esc(effortLabel(x))}"></i>`).join('')}</div>
      <input id="effort-range" type="range" min="${stops.length === efforts.length ? 0 : -1}" max="${efforts.length - 1}" step="1" value="${efforts.indexOf(selected)}" aria-label="${tr("Глубина рассуждения")}" aria-valuetext="${esc(effortLabel(selected))}">
    </div>`
      : '<div class="grow"></div>'
  const notice = missing
    ? `<div class="effort-missing" role="status"><span>${esc(missing)} · ${tr("Недоступно")}</span>${act('model-reset', tr("Сбросить"))}</div>`
    : ''
  return `<section class="effort-control">${notice}<div class="effort-strip">
    ${list || !efforts.length ? '' : `<output for="effort-range" title="${tr("Глубина рассуждения")}">${esc(effortLabel(selected))}</output>`}${slider}
    ${fast && !caps.serviceTiers ? `<button data-a="model-fast" class="fast-mode" aria-pressed="${serviceTier === 'priority'}" title="${tr("Ускоренный ответ расходует больше лимита")}">${icon('zap', 13)}${tr('Быстро')}</button>` : ''}
    </div>${caps.serviceTiers ? speedControl(caps, serviceTier) : ''}</section>`
}
function changeEffort(el) {
  const c = effortTarget(el)
  if (!c) return
  const levels = modelCaps(c).efforts
  const value = el.tagName === 'SELECT' ? el.value : el.valueAsNumber === -1 ? '' : levels[el.valueAsNumber]
  if (value !== '' && !levels.includes(value)) return
  c.effort = value
  c.overrides = { ...c.overrides, effort: value }
  changedEffort(c)
  if (el.tagName === 'SELECT') return overlay()
  const strip = el.closest('.effort-strip')
  strip.querySelector('output').textContent = effortLabel(value)
  el.setAttribute('aria-valuetext', effortLabel(value))
  const index = el.valueAsNumber - Number(el.min)
  el.parentElement.style.setProperty('--slot', index / Math.max(Number(el.max) - Number(el.min), 1))
  strip.querySelectorAll('i').forEach((dot, i) => dot.classList.toggle('filled', i <= index))
}
function modelMenu(c, p) {
  if (!c) return ''
  const agent = profileOf(c)
  const choices = modelChoices(c)
    .map((name, i) => {
      const selected = (c.modelChoice ?? c.model ?? '') === name
      return act(
        'pick-model:' + i,
        `<span class="grow">${esc(displayModel(name, agent))}</span>${selected ? icon('check', 16) : ''}`,
        'line' + (selected ? ' selected' : ''),
      )
    })
    .join('')
  return `<header>${agentIcon(agent ? profileLogo(agent) : c.provider, 16)}<b class="grow">${esc(codexNumber(p, agent) ? accountLabel(p, agent) : c.group && agent ? agent.label : c.provider)}</b>${hint(p?.name || '')}</header>${claudeLimits(p, agent)}${groupMembers(c, p)}<div class="model-rows">${choices}</div>${effortControl(c)}`
}
function permissionModes(c) {
  const f = profileOf(c)
  if (c?.parent) return [Object.hasOwn(choiceName, c.permissionMode) ? c.permissionMode : 'ask']
  if (s.live) return f?.permissions?.length ? f.permissions : ['ask']
  const d = driverFor(f)
  return [
    'ask',
    ...(d === 'claude' ? ['accept-edits'] : []),
    ...(['claude', 'codex', 'kimi'].includes(d) ? ['auto', 'full-access'] : []),
    ...(d === 'omp' ? ['full-access'] : []),
  ]
}
function newChatMode(profile) {
  if (['kimi', 'omp'].includes(driverFor(profile))) return 'ask'
  return permissionModes({ pickerProfile: profile }).includes('full-access') ? 'full-access' : 'ask'
}
function activeMode(c) {
  return permissionModes(c).includes(c.permissionMode) ? c.permissionMode : 'ask'
}
function permissionButton(c) {
  const mode = activeMode(c)
  return btn(
    'menu:access',
    choiceIcon[mode],
    tr("Разрешения · ") + choiceName[mode],
    mode === 'full-access' ? 'danger-mode' : '',
    17,
  )
}
function permissionChoices(c) {
  const driver = driverFor(profileOf(c))
  const inheritance = !s.live || hostOf(c)?.snapshot?.workerAccessSync
    ? tr("Субагенты в этом проекте наследуют выбранный режим. Если профиль его не поддерживает, он запросит разрешение.")
    : tr("Режим действует и для субагентов с тем же профилем в этом проекте.")
  const detail = (k) => {
    if (k === 'auto' && driver === 'kimi')
      return tr("Обычные действия автоматически, важные — с подтверждением")
    if (k === 'full-access' && driver === 'kimi')
      return tr("Kimi · без запросов, с учётом запретов профиля")
    if (k === 'full-access' && driver === 'omp')
      return tr("Файлы, команды и сеть без подтверждения. Остальные действия — по запросу")
    return choiceDesc[k]
  }
  return (
    `<header><b class="grow">${tr("Разрешения")}</b>${hint(c.provider)}</header>` +
    (c.parent || c.plan ? '' : `<div class="line policy"><small>${inheritance}</small></div>`) +
    permissionModes(c)
      .map((k) =>
        act(
          'set-access:' + k,
          icon(choiceIcon[k], 18) +
            `<span class="grow">${choiceName[k]}<small>${detail(k)}</small></span>${activeMode(c) === k ? icon('check', 15) : ''}`,
          'line policy ' + (k === 'full-access' ? 'powerful' : ''),
        ),
      )
      .join('')
  )
}
function contextCard(c) {
  const pct = contextAmount(c)
  if (pct == null) return ''
  const usage = c.context ?? (c.live ? {} : { used: pct * 2000, window: 200000 })
  const valid = Number.isFinite(usage.used) && Number.isFinite(usage.window) && usage.window > 0
  const n = (v) => Number(v).toLocaleString(appLocale())
  const ratio = valid ? (usage.used / usage.window) * 100 : pct
  const fill = Math.max(0, Math.min(100, ratio))
  const value = fill > 0 && fill < 1 ? '<1%' : fill > 99 && fill < 100 ? '>99%' : Math.round(fill) + '%'
  const tokens = valid
    ? `<div><span>${tr("Занято")}</span><strong>${n(usage.used)}<span> ${tr("из")} ${n(usage.window)}</span></strong></div><div><span>${tr("Свободно")}</span><strong>${n(Math.max(usage.window - usage.used, 0))}</strong></div>`
    : ''
  const details = (usage.rows || [])
    .map(
      (r) =>
        `<div><span>${esc(r.label)}</span><strong>${esc(r.deferred ? n(r.tokens) : r.percentage + '%')}</strong></div>`,
    )
    .join('')
  return `<section class="context-detail${fill >= 90 ? ' near-limit' : fill >= 75 ? ' filling' : ''}">
    <header><b>${tr("Контекст")}</b><strong>${esc(value)}</strong></header>
    <div class="context-line" role="progressbar" aria-valuenow="${fill.toFixed(1)}" aria-label="${tr("Заполнение окна контекста")}"><i style="width:${fill}%"></i></div>
    ${tokens}${details}
    ${valid ? `<small>${tr("Токены")}${usage.estimated ? tr(" · по последнему ответу") : ''}</small>` : ''}
   </section>`
}
function checkoutControls(c) {
  const branch = c.branch || gitOf(c)?.current
  return (
    act(
      'menu:cwd',
      icon('folder', 13) + '<span class="grow">' + esc(c.project || tr("Папка")) + '</span>',
      'inline',
      tr("Рабочая папка · ") + (c.project || tr("Выбрать")),
    ) +
    (branch
      ? act('menu:branch', icon('git-branch', 13) + esc(branch), 'inline', tr("Ветки Git · ") + branch)
      : '')
  )
}
function branchList(c) {
  const p = hostOf(c)
  return s.live
    ? gitOf(c)?.branches || []
    : [...new Set([c.branch, 'main', 'feat/fold', 'fix/controls', 'release/1.4'].filter(Boolean))]
}
function branchMenu(c) {
  if (!c) return ''
  const git = gitOf(c)
  const chosen = c.branch || git?.current
  const list = branchList(c)
  const row = (v, i) =>
    act(
      'select-branch:' + i,
      icon('git-branch', 16) +
        '<span class="grow">' +
        esc(v) +
        '</span>' +
        (v === chosen ? icon('check', 15) : ''),
      'line branch-row',
    )
  return (
    `<header><b class="grow">${tr("Ветки Git")}</b>${hint(c.project)}</header>` +
    (s.askBranch
      ? `<p>${tr("Переключить")} ${esc(c.project)} ${tr("с")} ${esc(chosen)} ${tr("на")} ${esc(s.askBranch)}?</p><div class="team-go">${act('dismiss', tr("Отмена"))}${act('branch-ok', tr("Переключить"), 'team-start')}</div>`
      : (list.length > 4
          ? `<div class="find">${icon('search', 15)}<input id="find-branch" type="search" autocomplete="off" placeholder="${tr("Поиск ветки")}"></div>`
          : '') +
        '<div class="branch-list">' +
        list.map(row).join('') +
        '</div>' +
        line('copy-branch', 'copy', tr("Скопировать имя ветки")) +
        (git?.busy
          ? `<p class="mode-note">${tr("В рабочей копии есть изменения или идёт работа агента.")}</p>`
          : ''))
  )
}
async function clipboardPut(text, done) {
  if (typeof text !== 'string') return
  let copied = false
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      copied = true
    } catch { /* Some WebViews expose the API but reject local origins. */ }
  }
  if (!copied) {
    const focus = document.activeElement
    const box = document.createElement('textarea')
    try {
      box.style.cssText = 'position:fixed;opacity:0;pointer-events:none'
      box.readOnly = true
      box.value = text
      document.body.appendChild(box)
      box.select()
      copied = document.execCommand('copy')
    } catch { /* Report a failed copy below. */ }
    finally {
      box.remove()
      focus?.focus?.({preventScroll:true})
    }
  }
  toast(copied ? done || tr("Скопировано · ") + text : tr("Не удалось скопировать"))
}
function attachMenu(c) {
  return (
    `<header><b>${tr("Добавить к сообщению")}</b></header>` +
    line('file-gallery', 'images', tr("Фото")) +
    line('file-open', 'file', tr("Файлы")) +
    (c && c.project
      ? line('file-project', 'folder-open', tr("Файл из проекта"), icon('chevron-right', 15))
      : '')
  )
}
function projectFilesMenu(c) {
  const list = s.projectItems || []
  return `<header>${btn('menu:add', 'chevron-left', tr("Вернуться к вложениям"))}<b class="grow">${esc(c.project)}</b></header>${list.length ? '<div class="find">' + icon('search', 15) + `<input id="find-project" type="search" autocomplete="off" placeholder="${tr("Поиск файла")}"></div>` : ''}${list.map((path, i) => line('file-local:' + i, 'file-text', path, '', 'project-item')).join('') || `<p class="mode-note">${tr("Нет доступных файлов.")}</p>`}`
}
async function fieldAction(k, v, c, anchor) {
  if (!c) return
  if (k === 'file-cancel') {
    const transfer = attachmentTransfers.get(c.id)
    if (transfer && !transfer.sent) transfer.cancelled = true
    draw()
    return
  }
  const p = hostOf(c)
  const i = Number(v)
  if (k === 'file-choose') {
    if (small() || android()) return action('menu:add', anchor)
    return chooseFiles(c, false)
  }
  if (k === 'file-open' || k === 'file-gallery') {
    s.popup = ''
    overlay()
    return chooseFiles(c, k === 'file-gallery')
  }
  if (k === 'file-project') {
    try {
      s.projectItems = s.live
        ? await rpc(p, { type: 'project_files', base: cwdOf(c) })
        : [
            'README.md',
            'app/src/PlayerScreen.kt',
            'app/src/RadioService.kt',
            'build.gradle.kts',
            'tests/PlayerTest.kt',
          ]
    } catch {
      return toast(tr("Не удалось открыть список файлов"))
    }
    if (current()?.id !== c.id || s.popup !== 'add') return
    s.popup = 'projectFiles'
    overlay()
    return
  }
  if (k === 'file-local') {
    if (readingFiles(c)) return toast(tr("Подготовка · {0}", attachmentJobs.get(c.id).name))
    const path = s.projectItems?.[i]
    if (!path) return
    c.files ||= []
    if (c.files.length >= 6) return toast(tr("До шести вложений"))
    c.files.push({ name: path.split('/').pop(), path })
  }
  if (k === 'file-remove') c.files?.splice(i, 1)
  if (k === 'pick-model') {
    const choice = modelChoices(c)[i]
    if (choice === undefined) return
    chooseModel(c, choice)
  }
  if (k === 'set-access') {
    if (!permissionModes(c).includes(v)) return
    c.permissionMode = v
    c.overrides = { ...c.overrides, permissionMode: v }
  }
  if (k === 'copy-branch') clipboardPut(c.branch || gitOf(c)?.current)
  if (k === 'select-branch') {
    const target = branchList(c)[i]
    if (!target) return
    if (target !== (c.branch || gitOf(c)?.current)) {
      if (gitOf(c)?.busy) return toast(tr("Сначала дождись агента и заверши терминал"))
      s.askBranch = target
      if (s.live) {
        overlay()
        return
      }
      return fieldAction('branch-ok', '', c)
    }
  }
  if (k === 'branch-ok' && s.askBranch) {
    const target = s.askBranch
    if (!s.live) {
      for (const row of chats())
        if (row.hostId === c.hostId && row.project === c.project) row.branch = target
    } else
      try {
        await rpc(p, {
          type: 'switch_branch',
          base: cwdOf(c),
          branch: target,
          previous: c.branch || gitOf(c)?.current,
        })
        await refreshOne(p)
      } catch (e) {
        s.askBranch = null
        overlay()
        return toast(e.message || tr("Не удалось переключить ветку"))
      }
  }
  s.popup = ''
  s.askBranch = null
  draw()
}
function fieldEvents() {
  document.addEventListener('paste', (e) => {
    if (e.target.id !== 'draft' || s.assistant || !e.clipboardData?.files.length) return
    e.preventDefault()
    attachFiles(current(), Array.from(e.clipboardData.files))
  })
  document.addEventListener('dragover', (e) => {
    if (e.target.closest('.main') && e.dataTransfer.types.includes('Files')) e.preventDefault()
  })
  document.addEventListener('drop', (e) => {
    if (!e.target.closest('.main') || !e.dataTransfer.files.length) return
    e.preventDefault()
    if (!s.assistant) attachFiles(current(), Array.from(e.dataTransfer.files))
  })
}
