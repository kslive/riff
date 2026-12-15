// The provider and account are fixed once a chat exists. Model changes apply on the next turn.
const demoFamilies = {
  Codex: ['GPT-5.5', 'GPT-5.4', 'GPT-5.4 mini', 'GPT-5.3 Codex'],
  Claude: ['Opus 4.8', 'Sonnet 4.6', 'Haiku 4.5'],
  Kimi: ['K2', 'K2 Thinking'],
  GLM: ['GLM', 'GLM Air'],
  DeepSeek: ['DeepSeek', 'DeepSeek Reasoner'],
  OMP: ['OMP'],
}
const choiceName = {
  ask: 'Спрашивать',
  auto: 'Автопроверка',
  'accept-edits': 'Разрешать правки',
  'full-access': 'Полный доступ',
}
const choiceIcon = {
  ask: 'hand',
  auto: 'shield-check',
  'accept-edits': 'file-pen-line',
  'full-access': 'shield-alert',
}
const choiceDesc = {
  ask: 'Запрашивать разрешение на действия',
  auto: 'Агент проверяет запросы сам',
  'accept-edits': 'Спрашивать о действиях кроме правок',
  'full-access': 'Доступ к файлам и сети без запросов',
}
function modelChoices(c) {
  const f = profileOf(c)
  if (!f) return [c.model || c.provider]
  const options = s.live
    ? f.models
    : demoFamilies[f.label] || demoFamilies[profileDrivers[driverFor(f)]]
  return [
    ...new Set([
      f.model || (!s.live ? c.model : '') || '',
      ...(options || []),
      ...(c.model ? [c.model] : []),
    ]),
  ]
}
function modelMenu(c, p) {
  if (!c) return ''
  const agent = profileOf(c)
  const canThink = availableCommands(c).some(([k]) => k === 'effort')
  const choices = modelChoices(c)
    .map((name, i) => {
      const selected = (c.modelChoice ?? c.model ?? '') === name
      return act(
        'pick-model:' + i,
        `<span class="grow">${esc(name || 'По умолчанию')}</span>${selected ? icon('check', 16) : ''}`,
        'line',
      )
    })
    .join('')
  return (
    `<header>${agentIcon(agent?.tools || c.provider, 18)}<b class="grow">${esc(c.provider)}</b>${hint('Модель')}</header>${choices}` +
    (canThink
      ? line(
          'menu:effort',
          'sparkles',
          'Рассуждение',
          hint(
            { low: 'Низкое', medium: 'Среднее', high: 'Высокое', xhigh: 'Макс.' }[c.effort] || 'Авто',
          ) + icon('chevron-right', 13),
          'agent-account',
        )
      : '')
  )
}
function permissionModes(c) {
  const f = profileOf(c)
  if (s.live) return f?.permissions?.length ? f.permissions : ['ask']
  const d = driverFor(f)
  return [
    'ask',
    ...(d === 'claude' ? ['accept-edits'] : []),
    ...(['claude', 'codex'].includes(d) ? ['auto'] : []),
    'full-access',
  ]
}
function activeMode(c) {
  return permissionModes(c).includes(c.permissionMode) ? c.permissionMode : 'ask'
}
function permissionButton(c) {
  const mode = activeMode(c)
  return btn(
    'menu:access',
    choiceIcon[mode],
    'Разрешения · ' + choiceName[mode],
    mode === 'full-access' ? 'danger-mode' : '',
    17,
  )
}
function permissionChoices(c) {
  return (
    `<header><b class="grow">Разрешения</b>${hint(c.provider)}</header>` +
    permissionModes(c)
      .map((k) =>
        act(
          'set-access:' + k,
          icon(choiceIcon[k], 18) +
            `<span class="grow">${choiceName[k]}<small>${choiceDesc[k]}</small></span>${activeMode(c) === k ? icon('check', 15) : ''}`,
          'line policy ' + (k === 'full-access' ? 'powerful' : ''),
        ),
      )
      .join('')
  )
}
function contextCard(c) {
  const pct = contextAmount(c)
  if (pct == null) return ''
  const sample = Math.round((200000 * pct) / 100)
  const usage = c.context || {
    used: sample,
    window: 200000,
    rows: [
      ['Инструкции', Math.min(pct, 3)],
      ['Инструменты', Math.min(5, Math.max(0, pct - 3))],
      ['Сообщения', Math.max(0, pct - 8)],
    ]
      .filter(([, n]) => n > 0)
      .map(([label, percentage]) => ({ label, percentage })),
  }
  const n = (v) => Number(v).toLocaleString('ru-RU')
  const shown = usage.window ? n(usage.used) + ' / ' + n(usage.window) : pct + '%'
  return `<div class="context-detail"><header><b>Контекст</b><span class="spacer"></span>${hint(shown)}</header><div class="context-line" role="progressbar" aria-valuenow="${pct}" aria-label="Заполнение окна контекста"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></div>${(usage.rows || []).map((r) => `<div><span class="grow">${esc(r.label)}</span>${hint(r.deferred ? n(r.tokens) : r.percentage + '%')}</div>`).join('')}${usage.estimated ? '<small>По последнему ответу</small>' : ''}</div>`
}
function checkoutControls(c) {
  const branch = c.branch || gitOf(c)?.current
  return (
    act(
      'menu:cwd',
      icon('folder', 13) + '<span class="grow">' + esc(c.project || 'Папка') + '</span>',
      'inline',
      'Рабочая папка · ' + (c.project || 'Выбрать'),
    ) +
    (branch
      ? act('menu:branch', icon('git-branch', 13) + esc(branch), 'inline', 'Ветки Git · ' + branch)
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
    `<header><b class="grow">Ветки Git</b>${hint(c.project)}</header>` +
    (s.askBranch
      ? `<p>Переключить ${esc(c.project)} с ${esc(chosen)} на ${esc(s.askBranch)}?</p><div class="team-go">${act('dismiss', 'Отмена')}${act('branch-ok', 'Переключить', 'team-start')}</div>`
      : (list.length > 4
          ? `<div class="find">${icon('search', 15)}<input id="find-branch" type="search" autocomplete="off" placeholder="Поиск ветки"></div>`
          : '') +
        '<div class="branch-list">' +
        list.map(row).join('') +
        '</div>' +
        line('copy-branch', 'copy', 'Скопировать имя ветки') +
        (git?.busy
          ? '<p class="mode-note">В рабочей копии есть изменения или идёт работа агента.</p>'
          : ''))
  )
}
async function clipboardPut(text, done) {
  if (typeof text !== 'string') return
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text)
    else {
      const box = document.createElement('textarea')
      box.value = text
      document.body.appendChild(box)
      box.select()
      const ok = document.execCommand('copy')
      box.remove()
      if (!ok) throw Error()
    }
    toast(done || 'Скопировано · ' + text)
  } catch {
    toast('Не удалось скопировать')
  }
}
function attachMenu(c) {
  return (
    '<header><b>Добавить к сообщению</b></header>' +
    line('file-gallery', 'images', 'Фото') +
    line('file-open', 'file', 'Файлы') +
    (c && c.project
      ? line('file-project', 'folder-open', 'Файл из проекта', icon('chevron-right', 15))
      : '')
  )
}
function projectFilesMenu(c) {
  const list = s.projectItems || []
  return `<header>${btn('menu:add', 'chevron-left', 'Вернуться к вложениям')}<b class="grow">${esc(c.project)}</b></header>${list.length ? '<div class="find">' + icon('search', 15) + '<input id="find-project" type="search" autocomplete="off" placeholder="Поиск файла"></div>' : ''}${list.map((path, i) => line('file-local:' + i, 'file-text', path, '', 'project-item')).join('') || '<p class="mode-note">Нет доступных файлов.</p>'}`
}
function attachments(c) {
  return c.files?.length
    ? '<div class="draft-files">' +
        c.files
          .map((file, i) =>
            act(
              'file-remove:' + i,
              (file.preview ? '<img src="' + esc(file.preview) + '" alt="">' : icon('file-text', 17)) +
                '<span class="grow">' +
                esc(file.name) +
                '</span>' +
                icon('x', 14),
              'draft-file',
              'Убрать ' + file.name,
            ),
          )
          .join('') +
        '</div>'
    : ''
}
async function attachFiles(c, files) {
  if (!c || !files?.length) return
  c.files ||= []
  for (const file of files) {
    if (c.files.length >= 6) {
      toast('До шести файлов за один запрос')
      break
    }
    if (file.size + c.files.reduce((sum, v) => sum + (v.size || 0), 0) > 2200000) {
      toast('На один запрос доступно 2,2 МБ')
      continue
    }
    const data = await new Promise((resolve) => {
      const r = new FileReader()
      r.onload = () => resolve(r.result)
      r.onerror = () => resolve('')
      r.readAsDataURL(file)
    })
    if (!data) continue
    c.files.push({
      name: file.name,
      size: file.size,
      body: data.split(',')[1],
      preview: /^image\/(png|jpeg|webp)$/.test(file.type) ? data : '',
    })
  }
  const active = chats().find((m) => m.id === c.id)
  if (active) active.files = c.files
  if (current()?.id === c.id) {
    draw()
    $('#draft')?.focus()
  }
}
function chooseFiles(c, photos) {
  const picker = document.createElement('input')
  picker.type = 'file'
  picker.multiple = true
  if (photos) picker.accept = 'image/*'
  picker.onchange = () => attachFiles(c, Array.from(picker.files))
  picker.click()
}
async function fieldAction(k, v, c, anchor) {
  if (!c) return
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
      return toast('Не удалось открыть список файлов')
    }
    if (current()?.id !== c.id || s.popup !== 'add') return
    s.popup = 'projectFiles'
    overlay()
    return
  }
  if (k === 'file-local') {
    const path = s.projectItems?.[i]
    if (!path) return
    c.files ||= []
    if (c.files.length >= 6) return toast('До шести вложений')
    c.files.push({ name: path.split('/').pop(), path })
  }
  if (k === 'file-remove') c.files?.splice(i, 1)
  if (k === 'pick-model') {
    const choice = modelChoices(c)[i]
    if (choice === undefined) return
    c.modelChoice = c.model = choice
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
      if (gitOf(c)?.busy) return toast('Сначала дождись агента и заверши терминал')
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
        return toast(e.message || 'Не удалось переключить ветку')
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
