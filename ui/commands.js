// Command suggestions stay attached to the editor. A tap never submits a partial question.
const commands = () => [
  ['side', tr("<вопрос>"), tr("Задать вопрос в отдельной ветке этого чата")],
  ['btw', tr("<вопрос>"), tr("Спросить в стороне, сохранив основной диалог")],
  ['fork', '', tr("Создать ветку от последнего ответа")],
  ['usage', '', tr("Открыть лимиты этого Мака")],
  ['plan', '', tr("Перейти к планированию")],
  ['default', '', tr("Вернуться к обычной работе")],
  ['model', '', tr("Выбрать модель этого агента")],
  ['effort', '', tr("Изменить глубину рассуждения")],
  ['permissions', '', tr("Посмотреть разрешения чата")],
  ['skill', tr("[имя]"), tr("Выбрать скилл этого Мака")],
  ['mcp', '', tr("Посмотреть инструменты этого Мака")],
  ['new', '', tr("Начать чат с тем же агентом")],
  ['clear', '', tr("Начать с чистого контекста и сохранить старый чат")],
  ['copy', '', tr("Скопировать последний ответ")],
  ['status', '', tr("Показать контекст и состояние чата")],
  ['terminal', '', tr("Открыть терминал чата")],
  ['progress', '', tr("Открыть прогресс этой сессии")],
  ['tasks', '', tr("Открыть задачи всех Маков")],
  ['myness', '', tr("Показать симуляторы этого Мака")],
  ['plugins', '', tr("Выбрать плагин")],
  ['orchestration', tr("[задача]"), tr("Поручить части работы субагентам")],
  ['files', '', tr("Открыть результаты в Прогрессе")],
  ['riff', tr("[поручение]"), tr("Открыть ассистента Riff")],
  ['settings', '', tr("Открыть настройки")],
]
const commandUI = { items: [], slot: 0, hidden: '', id: '' }
function profileOf(c) {
  if (c?.pickerProfile) return c.pickerProfile
  if (c?.group)
    return ompProfiles(hostOf(c), c.group).find((f) => f.id === (c.nextProfile || c.profile))
  const p = hostOf(c)
  return (
    p?.profiles?.find((v) => v.id === c?.profile) || p?.profiles?.find((v) => v.label === c?.provider)
  )
}
function availableCommands(c) {
  const agent = profileOf(c)
  const driver = driverFor(agent)
  const caps = hostOf(c)
  return commands().filter(([k]) => {
    if (k === 'skill') return !!caps?.snapshot?.localSkills
    if (k === 'effort') return !!modelCaps(c).efforts.length
    if (k === 'plan')
      return !s.live || ['codex', 'claude'].includes(driver) || c.modes?.includes('plan')
    if (k === 'orchestration') return !c.parent && !c.plan && teamCandidates(caps, c).length > 0
    if (k === 'files') return !!resultList(c).length
    if (k === 'riff') return typeof assistantMac === 'function' && assistantMac()
    if (k === 'terminal') return caps?.profiles?.some((v) => v.id === 'shell')
    if (k === 'fork' || k === 'btw' || k === 'side' || k === 'copy')
      return !c.local && (!c.sample || c.messages?.length || c.inherited)
    if (['clear', 'new'].includes(k)) return !!agent
    return true
  })
}
function clearSlash(freeze = false) {
  const el = $('#draft')
  if (freeze) commandUI.hidden = el?.value || ''
  commandUI.items = []
  $('#commands')?.remove()
  el?.removeAttribute('aria-activedescendant')
  el?.removeAttribute('aria-controls')
}
function commandMenu(el, modified = false) {
  if (!el) return
  const c = current(),
    input = el.value
  if (!c || s.assistant || (c.live && !c.agentChat)) return clearSlash()
  if (modified || commandUI.id !== c.id) {
    commandUI.hidden = ''
    commandUI.slot = 0
    commandUI.id = c.id
  }
  const match = input.match(/^\/([a-z0-9_-]*)$/i)
  if (!match || commandUI.hidden === input) return clearSlash()
  const query = match[1].toLowerCase()
  const items = availableCommands(c).filter(([n]) => n.startsWith(query))
  if (!items.length) return clearSlash()
  commandUI.items = items
  if (commandUI.slot >= items.length) commandUI.slot = 0
  let box = $('#commands')
  if (!box) {
    box = document.createElement('section')
    box.id = 'commands'
    box.setAttribute('role', 'listbox')
    box.setAttribute('aria-label', tr("Команды чата"))
    el.closest('.composer').append(box)
    box.addEventListener('mousedown', (e) => e.preventDefault())
    box.addEventListener('pointermove', (e) => {
      const target = e.target.closest('[data-index]')
      if (target && e.pointerType === 'mouse') highlightCommand(Number(target.dataset.index), false)
    })
  }
  box.innerHTML =
    `<header>${tr("Команды")}</header>` +
    items
      .map(
        ([name, arg, desc], i) =>
          `<button role="option" id="cmd-${i}" data-index="${i}" data-a="command:${name}" tabindex="-1"><span><code>/${esc(name)}</code> ${arg ? `<small>${esc(arg)}</small>` : ''}</span><span class="cmd-description">${esc(desc)}</span></button>`,
      )
      .join('')
  el.setAttribute('aria-controls', 'commands')
  sizeCommands()
  highlightCommand(commandUI.slot, true)
}
function sizeCommands() {
  const box = $('#commands')
  if (!box) return
  const boxTop = box.closest('.composer').getBoundingClientRect().top
  const main = $('.main').getBoundingClientRect()
  const factor = app.getBoundingClientRect().height / app.clientHeight || 1
  const available = Math.floor((boxTop - main.top) / factor) - 15
  box.style.maxHeight = Math.min(342, Math.max(58, available)) + 'px'
  box.classList.toggle('short', available < 160)
}
function highlightCommand(i, scroll) {
  const items = commandUI.items
  const box = $('#commands')
  if (!box || !items.length) return
  const n = (commandUI.slot = (i + items.length) % items.length)
  box.querySelector('[aria-selected="true"]')?.setAttribute('aria-selected', 'false')
  const el = $('#cmd-' + n)
  if (!el) return
  el.setAttribute('aria-selected', 'true')
  $('#draft').setAttribute('aria-activedescendant', el.id)
  if (scroll) {
    if (n === 0) box.scrollTop = 0
    else if (el.offsetTop < box.scrollTop) box.scrollTop = el.offsetTop
    else if (el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight)
      box.scrollTop = el.offsetTop + el.offsetHeight - box.clientHeight + 3
  }
}
function commandKeys(e) {
  if (e.target.id !== 'draft' || !$('#commands') || !commandUI.items.length) return false
  if (e.key === 'Escape') clearSlash(true)
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp')
    highlightCommand(commandUI.slot + (e.key === 'ArrowDown' ? 1 : -1), true)
  else if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
    const active = commandUI.items[commandUI.slot]
    executeCommand(active[0])
  } else return false
  e.preventDefault()
  return true
}
function editDraft(c, txt, focus = true) {
  c.draft = txt
  if (current() !== c) return
  const el = $('#draft')
  if (el) {
    el.value = txt
    if (focus) {
      el.focus({ preventScroll: true })
      el.setSelectionRange(txt.length, txt.length)
    }
    growDraft(el)
    geometry()
  }
}
function lastAnswer(c) {
  if (c.live) {
    const rows = transcriptRows((c.older || []).concat(c.messages || []))
    for (let i = rows.length - 1; i >= 0; i--)
      if (rows[i]?.role === 'assistant') return rows[i].text
    return ''
  }
  return c === demos[0]
    ? tr("Собрал плеер. Обложка движется в ритм эфира, а при сгибе звук продолжает играть.")
    : c.inherited || c.note
}
function branchNote(c) {
  const source = chats().find((m) => m.id === c.fromChat)
  const child = chats().filter((m) => m.fromChat === c.id)
  const ref = (m, msg) =>
    act(
      'chat:' + m.id,
      icon('git-fork', 14) +
        '<span class="grow">' +
        esc(msg) +
        ' · ' +
        esc(m.title) +
        '</span>' +
        icon('chevron-right', 14),
      'related-chat',
    )
  return (
    (source ? ref(source, tr("Исходный чат")) : '') +
    child.map((m) => ref(m, m.branchType === 'side' ? tr("Вопрос") : tr("Ветка"))).join('')
  )
}
function branchChat(c, k, body) {
  const src = lastAnswer(c)
  if (!src) return toast(tr("Дождись ответа агента для создания ветки"))
  const p = hostOf(c),
    profile = profileOf(c)
  if (!profile) return toast(tr("Профиль недоступен на этом Маке"))
  if (k === 'new' || k === 'clear') return s.live ? startAgent(p, profile) : sampleChat(p, profile)
  const side = k !== 'fork'
  // A fork gets an independent session and a stable snapshot of the public transcript.
  // Keep the new id local until the first turn succeeds.
  if (c.live) startAgent(p, profile)
  else sampleChat(p, profile, c.account)
  const fresh = current()
  if (fresh === c) return
  Object.assign(fresh, {
    fromChat: c.id,
    branchTitle: c.title,
    group: c.group,
    branchType: side ? 'side' : 'fork',
    cutRev: c.loaded || c.turnRev,
    project: c.project,
    cwd: cwdOf(c),
    git: c.git,
    branch: c.branch,
    title: (side ? tr("Вопрос · ") : tr("Ветка · ")) + c.title,
    account: c.account,
    plan: c.plan,
    permissionMode: activeMode(c),
    ...turnSettings(c),
    inherited: src,
    draft: body || '',
  })
  c.draft = ''
  draw()
  $('#draft')?.focus()
  if (body) action('send')
}
function submitCommand(c) {
  if (s.assistant || (c.live && !c.agentChat)) return false
  const match = /^\/([a-z][a-z0-9_-]*)(?:\s+([\s\S]*))?$/i.exec(c.draft.trim())
  if (!match) return false
  const key = match[1].toLowerCase()
  const name = key === 'cove' ? 'riff' : key
  if (!commands().some(([k]) => k === name)) return false
  if (!availableCommands(c).some(([k]) => k === name)) {
    toast(tr("Эта команда сейчас недоступна"))
    return true
  }
  // A named skill is sent with the message and resolved again by the host.
  if (name === 'skill' && match[2]?.trim()) return false
  executeCommand(name, match[2]?.trim() || '')
  return true
}
function executeCommand(name, body = '') {
  const c = current()
  if (!c || !availableCommands(c).some(([k]) => k === name)) return
  clearSlash()
  if (name === 'skill') {
    editDraft(c, '', false)
    return openSkills(hostOf(c), true)
  }
  if ((name === 'side' || name === 'btw') && !body) return editDraft(c, '/' + name + ' ')
  if (name === 'side' || name === 'btw' || name === 'fork') return branchChat(c, name, body)
  if (name === 'orchestration') {
    if (!body) return editDraft(c, '/orchestration ')
    editDraft(c, body, false)
    c.delegate = true
    return action('send')
  }
  if (body && !['plan', 'default', 'riff'].includes(name))
    return toast(tr("Эта команда вызывается без текста"))
  if (name === 'copy') {
    const txt = lastAnswer(c)
    if (!txt) return toast(tr("Пока нет ответа"))
    navigator.clipboard
      ?.writeText(txt)
      .then(() => toast(tr("Ответ скопирован")))
      .catch(() => toast(tr("Нет доступа к буферу обмена")))
  }
  editDraft(c, '', false)
  if (name === 'new' || name === 'clear') {
    const p = hostOf(c),
      f = profileOf(c)
    return c.live ? startAgent(p, f) : sampleChat(p, f, c.account)
  }
  if (name === 'plan' || name === 'default') {
    c.plan = name === 'plan'
    c.overrides = { ...c.overrides, plan: c.plan }
    if (c.plan) c.delegate = false
    draw()
    editDraft(c, body)
    if (body) action('send')
    return
  }
  if (name === 'riff') return openAssistant(body)
  if (name === 'files') return showResults()
  if (['progress', 'tasks', 'myness'].includes(name)) {
    if (s.panel === name && !s.full) return
    return action('toggle:' + name)
  }
  if (name === 'terminal' || name === 'usage') return action(name)
  if (name === 'copy') return
  const menu = {
    model: 'models',
    permissions: 'access',
    status: 'status',
    mcp: 'mcp',
    effort: 'effort',
    plugins: 'plugins',
    settings: 'settings',
  }[name]
  if (menu) action('menu:' + menu, $('[data-a="menu:models"]'))
}
function commandSettings(what, c, p) {
  if (!c) return ''
  const title = {
    access: tr("Режим работы"),
    status: tr("О чате"),
    effort: tr("Глубина рассуждения"),
    mcp: tr("Инструменты"),
  }[what]
  const top = `<header><b class="grow">${title}</b>${hint(p?.name || '')}</header>`
  const check = (v) => (v ? icon('check', 15) : '')
  const choices = (rows, selected) =>
    rows.map(([key, label, ic, value]) => line(key, ic, label, check(value === selected))).join('')
  if (what === 'access') return permissionChoices(c, p)
  if (what === 'effort') return top + effortControl(c)
  if (what === 'mcp') {
    const snap = s.live ? p?.snapshot : null
    const names = s.live ? snap?.mcp || [] : ['Riff', tr("Браузер"), tr("Почта"), tr("Календарь")]
    const projects = snap?.mcpProjects || []
    const cwd = cwdOf(c)
    const active = projects
      .filter(({ folder }) => cwd === folder || cwd.startsWith(folder + '/'))
      .sort((a, b) => b.folder.length - a.folder.length)[0]
    const row = (name, label = '') =>
      `<div class="cmd-info">${icon('blocks', 14)}<span class="grow">${esc(name)}</span>${label ? hint(label) : ''}</div>`
    return (
      top +
      names.map((v) => row(v, snap?.mcpRestricted?.includes(v) ? tr("Только в OpenClaw") : '')).join('') +
      projects
        .map(
          (project) =>
            `<div class="cmd-info project-tools">${icon('folder', 14)}<b class="grow">${esc(project.folder)}</b>${hint(project === active ? tr("В этом чате") : tr("Только в папке"))}</div>` +
            project.names.map((v) => row(v)).join(''),
        )
        .join('') +
      (names.length ? '' : `<p class="pref-note">${tr("На этом Маке нет доступных агентов.")}</p>`)
    )
  }
  const amount = contextAmount(c)
  return (
    top +
    `<div class="cmd-info">${agentIcon(c.provider)}${esc(c.provider)}<span class="spacer"></span>${hint(c.model ? displayModel(c.model, profileOf(c)) : '')}</div>` +
    (amount != null
      ? `<div class="cmd-info">${tr("Контекст")}<span class="spacer"></span>${hint(tr("Занято ") + amount + '%')}</div>`
      : '') +
    line('menu:access', 'shield-check', tr("Режим"), hint(c.plan ? tr("План") : tr("Обычный"))) +
    line('usage', 'chart-no-axes-column', tr("Лимиты")) +
    (availableCommands(c).some(([k]) => k === 'effort')
      ? line(
          'menu:effort',
          'sparkles',
          tr("Рассуждение"),
          hint(missingSetting(c) || effortLabel(turnSettings(c).effort || modelCaps(c).defaultEffort)),
        )
      : '')
  )
}
const contextAmount = (c) =>
  c.context?.window > 0 && Number.isFinite(c.context.used)
    ? Math.min(100, Math.max(0, Math.round((c.context.used * 100) / c.context.window)))
    : c.live
      ? (c.contextPct ?? null)
      : c.sample
        ? 0
        : Math.min(96, 17 + c.messages.length * 2 + (c === demos[0] ? 17 : 0))
function contextMeter(c) {
  const n = contextAmount(c)
  return n === null
    ? ''
    : act(
        'menu:contextUsage',
        `<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.8"><circle cx="10" cy="10" r="8" opacity=".21"/><circle cx="10" cy="10" r="8" stroke-linecap="round" transform="rotate(-90 10 10)" pathLength="100" stroke-dasharray="${Math.max(0, Math.min(100, n))} 100"/></svg>`,
        'btn context-meter',
        tr("Контекст · занято ") + n + '%',
      )
}
