// Groups and pins never cross a host boundary. Chats retain their original ID.
const expandedLists = new Set()
const org = (p) => p?.organization || { folders: [], chats: {}, identity: null }
const localKey = (c) => c?.remote || c?.id
const swatches = [
  '#83858d',
  '#50535b',
  '#337bea',
  '#7554d9',
  '#c84096',
  '#eb714a',
  '#ecab28',
  '#219565',
  '#138b99',
]
const emojiSet = ['🍎', '💻', '🍊', '🍒', '🪐', '🧊', '🌿', '⛰️', '🎧', '🌊', '⚡', '🦦']
function applyOrg(p, data) {
  if (!data) return
  p.defaultName ||= p.name
  mergeFolds(p, data)
  p.organization = data
  p.name = data.identity?.name || p.defaultName
  p.identity = data.identity
  for (const c of chats())
    if (c.hostId === p.host) {
      c.hostLabel = p.name
      c.baseTitle ??= c.title
      c.title = data.aliases?.[localKey(c)] || c.baseTitle
    }
}
function seenFolder(p, id) {
  return org(p).folders.find((v) => v.id === id)
}
// Aggregate by root chat before the five-row cutoff. A chat with several
// workers counts once, and a pending question need not stop other work.
function branchActivity(p, matches) {
  const counts = new Map()
  if (s.search || p.offline || p.retrying || p.disconnecting) return counts
  const state = org(p)
  const parents = new Map(state.folders.map((f) => [f.id, f.parent]))
  const families = new Map()
  for (const c of matches) {
    const id = c.parent || c.id
    if (!families.has(id)) families.set(id, { running: false, waiting: false })
    const family = families.get(id)
    for (const member of [c, ...(c.nativeWorkers || [])]) {
      if (member.failed) continue
      const blocked = member.permission || member.offer?.status === 'offered'
      if ((!blocked && member.status === 1) || member.activeCommands?.length) family.running = true
      if (blocked || member.status === 0 || member.questionPending) family.waiting = true
    }
  }
  for (const c of matches) {
    if (c.parent) continue
    const { running, waiting } = families.get(c.id)
    const unread = !running && !waiting && showResultDot(c, p)
    if (!running && !waiting && !unread) continue
    const path = new Set([''])
    let folder = state.chats[localKey(c)]
    while (folder && parents.has(folder) && !path.has(folder)) {
      path.add(folder)
      folder = parents.get(folder)
    }
    for (const id of path) {
      if (!counts.has(id)) counts.set(id, [0, 0, 0])
      const row = counts.get(id)
      if (waiting) row[0]++
      if (running) row[1]++
      if (unread) row[2]++
    }
  }
  return counts
}
function branchSignal(counts) {
  if (!counts) return { html: '', label: '' }
  const states = [1, 0].filter((k) => counts[k])
  const label = states.map((k) => ' · ' + statusLabel(k) + ' ' + counts[k]).join('') +
    (counts[2] ? ' · ' + tr("Новый результат") + ' ' + counts[2] : '')
  const marks = states.map((k) => mark(k) + (counts[k] > 1 ? counts[k] : '')).join('') +
    (counts[2] ? resultDot : '')
  return { html: `<span class="branch-activity" aria-hidden="true">${marks}</span>`, label }
}
function folderRows(p, i, matches, activity) {
  const state = org(p)
  const roots = matches
    .filter((c) => !c.parent)
    .sort((a, b) => Number(pinnedChat(b)) - Number(pinnedChat(a)) || b.updated - a.updated)
  const family = (c) => chatEntry(c)
  if (s.search) return roots.map(family).join('')
  const paths = new Map()
  for (const c of roots) {
    const f = state.chats[localKey(c)]
    const key = seenFolder(p, f) ? f : ''
    if (!paths.has(key)) paths.set(key, [])
    paths.get(key).push(c)
  }
  function branch(id, depth) {
    if (depth > 8) return ''
    const token = p.host + '/' + id
    const subfolders = state.folders.filter((v) => v.parent === id)
    const all = paths.get(id) || []
    const pins = all.filter(pinnedChat),
      other = all.filter((v) => !pinnedChat(v))
    const more = expandedLists.has(token)
    const recent = other.filter((c, n) => n < 5 || c.id === s.id || unreadResult(c, p))
    const list = more ? other : recent
    const hidden = other.length - recent.length
    const next = hidden
      ? act(
          'lib-more:' + i + ':' + id,
          icon(more ? 'chevron-up' : 'chevron-down', 13) +
            (more ? tr("Свернуть") : tr("Больше")) +
            (more ? '' : hint(hidden)),
          'list-more',
        )
      : ''
    function groupRow(f) {
      const key = i + ':' + f.id,
        open = !folderCollapsed(p, f)
      const signal = branchSignal(!open && activity.get(f.id))
      const face = act('lib-add:' + key, folderGlyph(f), 'folder-face', tr("Настроить · ") + f.name)
      const title = act(
        'lib-fold:' + key,
        `<span class="grow">${esc(f.name)}</span>${f.pinned ? icon('pin', 12) : ''}${signal.html}${icon(open ? 'chevron-down' : 'chevron-right', 13)}`,
        'group-name',
        f.name + signal.label,
        open,
      )
      const subtree = open && branch(f.id, depth + 1)
      const add = act('lib-add:' + key, icon('plus', 14) + tr("Добавить"), 'in-folder-add')
      return `<section class="subject"><div class="group-top" data-folder="${esc(key)}">${face}${title}</div>${open ? '<div class="inside-folder">' + (subtree || add) + '</div>' : ''}</section>`
    }
    const pinned =
      subfolders
        .filter((f) => f.pinned)
        .map(groupRow)
        .join('') + pins.map(family).join('')
    const rest =
      subfolders
        .filter((f) => !f.pinned)
        .map(groupRow)
        .join('') +
      list.map(family).join('') +
      next
    return pinned + (pinned && rest ? '<div class="folder-break"></div>' : '') + rest
  }
  return branch('', 0)
}
function chatEntry(c) {
  const control = btn(
    'lib-chat:' + c.id,
    macLayout() ? 'ellipsis' : 'settings-2',
    tr("Действия с чатом"),
    'chat-options',
    15,
  )
  return `<div class="chat-link" draggable="true" data-chatid="${esc(c.id)}">${row(c)}${control}</div>`
}
const folderIcons = [
  'folder',
  'folder-git-2',
  'layers',
  'code-xml',
  'messages-square',
  'star',
  'box',
  'shapes',
  'globe',
  'cloud',
  'tag',
  'music-2',
  'pen-tool',
  'headphones',
  'rocket',
  'book-open',
  'cpu',
  'zap',
]
function folderGlyph(f, n = 17) {
  const glyph = folderIcons.includes(f.icon) ? f.icon : f.kind === 'project' ? 'folder-git-2' : 'folder'
  const tone = swatches.includes(f.color) && f.color !== swatches[0] ? f.color : 'var(--soft)'
  return `<span class="folder-face-ink" style="color:${tone}">${f.emoji ? esc(f.emoji) : icon(glyph, n)}</span>`
}
function folderEditor() {
  const form = s.folderConfig
  const picker = s.folderStyle
    ? `<div class="folder-style">
    <div class="folder-grid">${folderIcons.map((key) => act('lib-glyph:' + key, icon(key, 16), 'btn' + (key === form.icon && !form.emoji ? ' current-choice' : ''), key)).join('')}</div>
    <div class="folder-tints">${swatches.map((color) => act('lib-tint:' + color, `<i style="background:${color}">${form.color === color ? icon('check', 11) : ''}</i>`, 'color-choice', color)).join('')}</div>
    <label class="emoji-field">${tr("Свой эмодзи")}<input id="folder-emoji" maxlength="16" value="${esc(form.emoji || '')}" autocomplete="off" placeholder="＋"></label>
  </div>`
    : ''
  return `<div class="group-form">
    <div class="folder-edit-title">
      <button class="folder-style-button" data-a="lib-style" aria-label="${tr("Значок и цвет")}" title="${tr("Значок и цвет")}" aria-expanded="${!!s.folderStyle}">
        ${folderGlyph(form, 16)}${icon(s.folderStyle ? 'chevron-up' : 'chevron-down', 10)}
      </button>
      <input id="folder-name" value="${esc(s.folderDraft)}" maxlength="48" autocomplete="off" placeholder="${tr("Название")}" aria-label="${tr("Название")}">
    </div>
    ${picker}
    <div class="pref-commit">
      <button class="folder-pin" data-a="lib-pin-form" aria-pressed="${!!form.pinned}">${icon('pin', 13)}${tr("Закрепить")}</button>
      <div class="spacer"></div>
      ${act('lib-save', s.renaming ? tr("Сохранить") : tr("Создать"), 'save-agent')}
    </div>
  </div>`
}
function deletionVersion(c) {
  return { id: localKey(c), draft: !!c.local, rev: c.turnRev || 0, progress: c.rev || 0 }
}
function deletionIssue(p, c) {
  if (!s.live) return ''
  if (c.submitting || c.working || c.queued || c.permission || chats().some((w) => w.parent === c.id && w.working))
    return tr("Сначала останови агента или дождись завершения работы.")
  const t = terminalIn(c)
  if (t && !t.closed) return tr("Сначала закрой терминал этого чата.")
  if (p.offline || p.retrying) return tr("Мак не в сети")
  if (!p.snapshot?.chatDelete || (p.via && !ls.peers.find((m) => m.host === p.via)?.snapshot?.chatDelete))
    return tr("Для удаления чатов обнови Riff на подключённых Маках.")
  return ''
}
function deletionDialog(p, c) {
  const d = s.deletion
  if (!c || d?.chat !== c.id || d.host !== p.host) return ''
  const issue = deletionIssue(p, c)
  const detail = c.local
    ? tr("Черновик и неотправленные сообщения будут удалены.")
    : tr("Чат, прогресс и копии результатов удалятся из Riff на всех устройствах. Файлы проекта сохранятся.")
  return (
    '<header><b>' + tr("Удалить чат?") + '</b></header>' +
    '<div class="delete-target">' + agentIcon(c.provider, 18) +
    '<div><b>' + esc(d.title) + '</b><span>' + esc(p.name) + '</span></div></div>' +
    '<p>' + esc(issue || detail) + '</p><div class="team-go">' +
    act('dismiss', issue ? tr("Закрыть") : tr("Отмена"), 'cancel-agent') +
    (issue ? '' : act('lib-delete-accept', d.pending ? tr("Удаление…") : tr("Удалить"), 'delete-confirm')) +
    '</div>'
  )
}

// A paired device may retire a thread even when its text field has focus.
// Never transfer a removed chat's draft or tabs to its neighbour.
function releaseChats(removed) {
  if (!removed.length) return false
  const gone = new Set(removed.map((c) => c.id))
  for (const c of removed) {
    const w = workspaceFor(c)
    w.items.forEach(discardDoc)
    documentsByChat.delete(w.id)
    panelIntents.delete(c.id)
    if (pendingChoices.has(c.id)) rememberChoice(c.id, null)
  }
  for (const [key, t] of ls.sessions) {
    if (!gone.has(t.chatId)) continue
    clearTimeout(t.timer)
    t.closed = true
    t.view?.dispose()
    t.node?.remove()
    ls.sessions.delete(key)
    if (s.terminal === t) s.terminal = null
  }
  let redraw = false
  if (gone.has(s.organizingChat)) {
    if (['chatMenu', 'chatName', 'chatDelete', 'destination'].includes(s.popup)) {
      s.popup = ''
      redraw = true
    }
    s.organizingChat = ''
    s.deletion = null
  }
  if (gone.has(s.id)) {
    const host = removed.find((c) => c.id === s.id).hostId
    const next = chats().find((c) => c.hostId === host && !c.parent)
    if (s.live) remember('recent', { host, chat: next?.id || '' })
    s.id = next?.id || ''
    if (!s.assistant) {
      if (recording && localSpeech()) endDictation(true)
      s.voice = false
      s.hostId = host
      s.terminal = next ? terminalFor(next) : null
      s.actionsOpen = false
      if (!s.prefs) closePanel()
      redraw = true
    }
  }
  return redraw
}
async function confirmChatDeletion(p, c) {
  const d = s.deletion
  if (s.popup !== 'chatDelete' || !c || !p || d?.pending || d?.chat !== c.id || d.host !== p.host) return
  if (deletionIssue(p, c)) return overlay()
  const changed = tr("Чат изменился. Открой меню ещё раз.")
  if (d.title !== c.title || JSON.stringify(d.version) !== JSON.stringify(deletionVersion(c))) {
    hidePopup()
    return toast(changed)
  }
  d.pending = true
  overlay()
  let ids = [localKey(c)]
  try {
    if (s.live) {
      if (p.savingPins) await p.savingPins
      const result = await rpc(p, { type: 'delete_chat', ...d.version })
      if (!result?.deleted?.includes(localKey(c))) throw Error()
      ids = result.deleted
      // Ignore any earlier snapshot that arrives after acknowledgement.
      p.chatEpoch = (p.chatEpoch || 0) + 1
      p.since = null
      const snap = p.snapshot
      snap.chats = (snap.chats || []).filter((row) => !ids.includes(row.id))
      snap.runs = (snap.runs || []).filter((row) => !ids.includes(row.id))
      if (snap.pins?.chats) snap.pins.chats = snap.pins.chats.filter((id) => !ids.includes(id))
    } else {
      ids.push(...chats().filter((w) => w.parent === c.id).map(localKey))
      remember('chats.' + p.host, macPins(p, 'chats').filter((id) => !ids.includes(id)))
    }
    const group = org(p)
    for (const id of ids) {
      if (group.aliases) delete group.aliases[id]
      if (group.chats) delete group.chats[id]
    }
    if (!s.live) remember('organization.' + p.host, group)
    const list = chats()
    const removed = list.filter((r) => r.hostId === p.host && ids.includes(localKey(r)))
    for (const r of removed) list.splice(list.indexOf(r), 1)
    releaseChats(removed)
    draw()
    if (s.live) refreshOne(p)
  } catch (e) {
    d.pending = false
    if (s.deletion === d) hidePopup()
    const messages = {
      'Chat busy': tr("Сначала останови агента или дождись завершения работы."),
      'Chat terminal open': tr("Сначала закрой терминал этого чата."),
      'Chat changed': changed,
    }
    toast(messages[e.cause] || tr("Не удалось удалить чат. Проверь подключение к Маку."))
    if (s.live) refreshOne(p)
  }
}
// A Riff ID is scoped to the Mac. The native thread ID is different and
// may change when the user switches accounts or the working directory.
function riffSessionId(p, c) {
  if (!s.live || !p || !c?.agentChat || c.local || c.parent || c.hostId !== p.host ||
      !/^[\w-]{43}$/.test(p.host) || !/^chat-[\w.-]{1,59}$/.test(c.remote) ||
      c.remote.startsWith('chat-hub-')) return ''
  return 'riff:' + p.host + '.' + c.remote
}
let sessionMenu
async function loadNativeId(p, c) {
  const menu = sessionMenu = { id: riffSessionId(p, c) }
  if (!menu.id || !p.snapshot?.sessionIds || p.offline || p.retrying) return
  menu.loading = true
  try {
    const data = await rpc(p, { type: 'chat', id: c.remote, sessionId: true })
    if (data?.profile !== c.profile || typeof data?.id !== 'string' || !/^[\w.-]{1,64}$/.test(data.id) ||
        !['Codex', 'Claude', 'OMP', 'Kimi'].includes(data.provider)) return
    menu.native = data
  } catch {
    // The stable Riff ID remains available if the provider ID cannot be read.
  } finally {
    menu.loading = false
    if (sessionMenu === menu && s.popup === 'chatMenu' && s.organizingChat === c.id) overlay()
  }
}
function nativeIdRow(id, profile) {
  if (!id || sessionMenu?.id !== id || sessionMenu.loading === undefined) return ''
  const native = sessionMenu.native
  if (native && native.profile === profile)
    return line('lib-copy-native', 'copy', tr("Скопировать ID {0}", native.provider))
  // Keep the delete action at the same position throughout the lookup.
  const label = sessionMenu.loading ? tr("Загружаю ID агента…") : tr("ID агента недоступен")
  return `<button class="line" disabled>${icon('copy')}<span class="grow">${esc(label)}</span></button>`
}
function libraryMenu(which) {
  const p = macs().find((m) => m.host === s.organizing)
  if (!p) return noMac()
  const group = seenFolder(p, s.folderId)
  const c = chats().find((m) => m.id === s.organizingChat)
  const header = (t) =>
    `<header><b class="grow">${esc(t)}</b>${btn('dismiss', 'x', tr("Закрыть"), '', 15)}</header>`
  if (which === 'chatDelete') return deletionDialog(p, c)
  if (which === 'chatMenu') {
    if (!c) return ''
    const id = riffSessionId(p, c)
    return (
      header(c.title) +
      line('lib-title', 'pencil', tr("Переименовать")) +
      line('lib-pin', pinnedChat(c) ? 'pin-off' : 'pin', pinnedChat(c) ? tr("Открепить") : tr("Закрепить")) +
      line('lib-move', 'folder-open', tr("Переместить"), icon('chevron-right', 14)) +
      (id ? '<hr>' + line('lib-copy-session', 'copy', tr("Скопировать ID сессии")) : '') +
      nativeIdRow(id, c.profile) +
      '<hr>' +
      line('lib-delete', 'trash-2', tr("Удалить чат"), '', 'delete-chat')
    )
  }
  if (which === 'chatName' && c) {
    return (
      header(tr("Переименовать чат")) +
      '<div class="group-form"><label class="folder-edit-title">' +
      agentIcon(c.provider, 16) +
      `<input id="chat-name" maxlength="80" aria-label="${tr("Имя чата")}" autocomplete="off" placeholder="${tr("Имя агента или тема")}" value="` +
      esc(s.chatName) +
      '"></label><div class="pref-commit">' +
      (s.originalAlias ? act('lib-name-default', tr("Сбросить"), 'cancel-agent') : '') +
      '<div class="spacer"></div>' +
      act('lib-name-save', tr("Сохранить"), 'save-agent') +
      '</div></div>'
    )
  }
  if (which === 'destination') {
    const dest = org(p).chats[localKey(c)] || ''
    const tree = (parent, depth) =>
      depth > 8
        ? ''
        : org(p)
            .folders.filter((f) => f.parent === parent)
            .map(
              (f) =>
                `<div style="padding-left:${depth * 12}px">${line('lib-into:' + f.id, f.kind === 'project' ? 'folder-git-2' : 'folder', f.name, dest === f.id ? icon('check', 15) : '')}${tree(f.id, depth + 1)}</div>`,
            )
            .join('')
    return (
      header(tr("Переместить")) +
      line('lib-into:', 'monitor', p.name, dest ? '' : icon('check', 15)) +
      tree('', 0) +
      line('lib-new:folder', 'folder-plus', tr("Создать папку"))
    )
  }
  if (which === 'folderForm') {
    const title = s.renaming
      ? group.kind === 'project'
        ? tr("Изменить проект")
        : tr("Изменить папку")
      : s.folderKind === 'project'
        ? tr("Новый проект")
        : tr("Новая папка")
    return header(title) + folderEditor()
  }
  const edit = group
    ? line('lib-rename', 'pencil', tr("Название и значок")) +
      line(
        'lib-pin-group',
        group.pinned ? 'pin-off' : 'pin',
        group.pinned ? tr("Открепить") : tr("Закрепить"),
      ) +
      '<hr>'
    : ''
  return (
    (group ? '' : header(p.name)) +
    edit +
    line('lib-session', 'square-pen', tr("Новая сессия")) +
    line('lib-new:folder', 'folder-plus', tr("Новая папка")) +
    line('lib-new:project', 'folder-git-2', tr("Новый проект")) +
    (group
      ? line(
          'lib-dissolve',
          'archive',
          s.confirmGroup ? tr("Оставить чаты и убрать группу") : tr("Разгруппировать"),
        )
      : line('lib-custom:' + macs().indexOf(p), 'pencil', tr("Оформление Мака")))
  )
}
async function storeOrg(p, req) {
  if (s.live) {
    const data = await rpc(p, req)
    if (p.snapshot) p.snapshot.organization = data
    applyOrg(p, data)
    return data
  }
  const next = structuredClone(org(p))
  if (req.type === 'appearance') next.identity = req.identity
  if (req.type === 'rename_chat') {
    next.aliases ??= {}
    if (req.name) next.aliases[req.chat] = req.name
    else delete next.aliases[req.chat]
  }
  if (req.type === 'folder_save') {
    const f = next.folders.find((g) => g.id === req.id)
    const { type, id, ...fields } = req
    if (f) Object.assign(f, fields)
    else next.folders.push({ id: 'group-' + randomId(), ...fields })
  }
  if (req.type === 'file_chat') {
    if (req.folder) next.chats[req.chat] = req.folder
    else delete next.chats[req.chat]
  }
  if (req.type === 'folder_remove') {
    const parent = next.folders.find((f) => f.id === req.id)?.parent || ''
    next.folders = next.folders.filter((f) => f.id !== req.id)
    for (const f of next.folders) if (f.parent === req.id) f.parent = parent
    for (const key in next.chats) if (next.chats[key] === req.id) next.chats[key] = parent
  }
  remember('organization.' + p.host, next)
  applyOrg(p, next)
  return next
}
function macForm(p) {
  const f = s.macEdit
  const sample = { name: f.name || p.name, defaultName: p.defaultName, identity: f }
  return `<section class="preferences" role="dialog" aria-label="${tr("Оформление Мака")}"><header>${btn('back', 'arrow-left', tr("Назад"))}<b>${tr("Оформление Мака")}</b></header>
 <div class="preferences-body"><div class="pref-content mac-config">
 <div class="mac-form-preview">${macGlyph(sample, 72)}<strong id="mac-preview">${esc(sample.name)}</strong></div>
 <div class="pref-items"><label class="pref-field"><span>${tr("Имя в Riff")}</span><input id="mac-name" maxlength="42" autocomplete="off" value="${esc(f.name)}" aria-label="${tr("Имя Мака")}"></label>
 <div class="color-picks">${swatches.map((color) => act('lib-color:' + color, `<i style="background:${color}">${f.color === color ? icon('check', 14) : ''}</i>`, 'color-choice', color)).join('')}</div></div>
 <section><div class="pref-caption"><h2>${tr("Значок")}</h2></div>
 <div class="pref-items"><div class="avatar-list">${['studio', 'mini', 'notebook'].map((key) => act('lib-symbol:' + key, macGlyph({ name: p.name, identity: { kind: key } }, 29), 'avatar-choice' + (key === f.kind ? ' selected' : ''), key)).join('')}${emojiSet.map((x, i) => act('lib-emoji:' + i, x, 'avatar-choice' + (x === f.emoji && f.kind === 'emoji' ? ' selected' : ''))).join('')}</div>
 <label class="pref-field"><span>${tr("Свой эмодзи")}</span><input id="emoji-text" maxlength="16" autocomplete="off" value="${esc(f.kind === 'emoji' ? f.emoji : '')}" placeholder="🙂"></label>
 <label class="image-select">${icon('image', 17)}${tr("Выбрать изображение")}<input type="file" id="mac-file" accept="image/png,image/jpeg,image/webp"></label></div></section>
 <div class="pref-commit">${act('lib-reset', tr("Сбросить"), 'pref-link')}<span class="spacer"></span>${act('lib-apply', tr("Сохранить"), 'save-agent')}</div>
 </div></div></section>`
}
async function pickMacImage(file) {
  const f = s.macEdit
  if (!file || !f) return
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 12 * 1024 * 1024)
    return toast(tr("Выбери PNG, JPEG или WebP до 12 МБ"))
  try {
    const img = await createImageBitmap(file)
    const side = Math.min(img.width, img.height)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 96
    const context = canvas.getContext('2d')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, 96, 96)
    context.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 96, 96)
    img.close()
    const data = canvas.toDataURL('image/jpeg', 0.84)
    if (data.length > 24576) throw Error()
    if (s.macEdit === f) {
      f.photo = data
      f.kind = 'photo'
      f.emoji = ''
      overlay()
    }
  } catch {
    toast(tr("Не удалось открыть изображение"))
  }
}
async function libraryAction(a, node) {
  const [k, v, id = ''] = a.split(':')
  const p = macs().find((m) => m.host === s.organizing)
  const c = chats().find((m) => m.id === s.organizingChat)
  const f = s.macEdit
  const token = macs()[Number(v)]?.host + '/' + id
  try {
    if (k === 'lib-fold' || k === 'lib-more') {
      if (k === 'lib-fold') toggleFolder(macs()[Number(v)], id)
      else if (expandedLists.has(token)) expandedLists.delete(token)
      else expandedLists.add(token)
      draw()
      return
    }
    if (k === 'lib-add') {
      popupOrigin(a, node)
      s.organizing = macs()[Number(v)].host
      s.folderId = id
      s.organizingChat = ''
      s.confirmGroup = false
      s.popup = 'library'
    } else if (k === 'lib-chat') {
      const chat = chats().find((m) => m.id === v)
      if (!chat || chat.parent) return
      popupOrigin(a, node)
      s.organizing = chat.hostId
      s.organizingChat = v
      s.folderId = ''
      s.popup = 'chatMenu'
      loadNativeId(hostOf(chat), chat)
    } else if (k === 'lib-copy-session' || k === 'lib-copy-native') {
      const ref = riffSessionId(p, c)
      if (!ref || s.popup !== 'chatMenu' || sessionMenu?.id !== ref) return
      const native = k === 'lib-copy-native'
      const data = sessionMenu.native
      if (native && (!data || c.profile !== data.profile)) return
      const value = native ? data.id : ref
      const result = clipboardPut(value, native
        ? tr("ID {0} скопирован", data.provider)
        : tr("ID скопирован. Вставь в другой чат на {0}", p.name))
      sessionMenu = null
      hidePopup()
      return result
    } else if (k === 'lib-delete-accept') {
      return confirmChatDeletion(p, c)
    } else if (k === 'lib-delete') {
      if (!p || !c || c.hostId !== p.host || c.parent) return
      s.deletion = { host: p.host, chat: c.id, title: c.title, version: deletionVersion(c) }
      s.popup = 'chatDelete'
    } else if (k === 'lib-title') {
      if (!c || !p) return
      s.originalAlias = org(p).aliases?.[localKey(c)] || ''
      s.chatName = c.title
      s.popup = 'chatName'
    } else if (k === 'lib-name-save' || k === 'lib-name-default') {
      const name = k === 'lib-name-default' ? '' : $('#chat-name')?.value.trim()
      if (!c || !p || s.naming) return
      if (!name && k !== 'lib-name-default') return $('#chat-name')?.focus()
      s.naming = true
      try {
        await storeOrg(p, { type: 'rename_chat', chat: localKey(c), name, previous: s.originalAlias })
      } finally {
        s.naming = false
      }
      if (s.popup === 'chatName' && s.organizingChat === c.id) {
        s.popup = ''
        draw()
      }
      return
    } else if (k === 'lib-pin') {
      s.popup = ''
      return togglePin(p, 'chats', localKey(c))
    } else if (k === 'lib-move') s.popup = 'destination'
    else if (k === 'lib-new' || k === 'lib-rename') {
      const group = seenFolder(p, s.folderId)
      s.folderStyle = false
      s.renaming = k === 'lib-rename'
      s.folderKind = s.renaming ? group.kind : v
      s.folderDraft = s.renaming ? group.name : ''
      s.folderConfig = {
        icon: s.folderKind === 'project' ? 'folder-git-2' : 'folder',
        emoji: '',
        color: swatches[0],
        pinned: false,
        ...(s.renaming ? group : {}),
      }
      s.popup = 'folderForm'
    } else if (k === 'lib-pin-group') {
      const item = seenFolder(p, s.folderId)
      if (!item) return
      await storeOrg(p, { ...item, type: 'folder_save', pinned: !item.pinned })
      s.popup = ''
      draw()
      return
    } else if (k === 'lib-style') {
      s.folderStyle = !s.folderStyle
      return overlay()
    } else if (k === 'lib-glyph' || k === 'lib-tint' || k === 'lib-pin-form') {
      if (!s.folderConfig) return
      if (k === 'lib-glyph') Object.assign(s.folderConfig, { icon: v, emoji: '' })
      if (k === 'lib-tint') s.folderConfig.color = v
      if (k === 'lib-pin-form') s.folderConfig.pinned = !s.folderConfig.pinned
      overlay()
      return
    } else if (k === 'lib-save') {
      const name = $('#folder-name')?.value.trim()
      if (!name) return $('#folder-name')?.focus()
      const data = await storeOrg(p, {
        ...s.folderConfig,
        type: 'folder_save',
        id: s.renaming ? s.folderId : '',
        parent: s.renaming ? seenFolder(p, s.folderId)?.parent || '' : s.folderId,
        name,
        kind: s.folderKind,
      })
      if (c && !s.renaming)
        await storeOrg(p, { type: 'file_chat', chat: localKey(c), folder: data.folders.at(-1).id })
      s.popup = ''
      draw()
      return
    } else if (k === 'lib-dissolve') {
      if (!s.confirmGroup) {
        s.confirmGroup = true
        overlay()
        return
      }
      await storeOrg(p, { type: 'folder_remove', id: s.folderId })
      s.popup = ''
      draw()
      return
    } else if (k === 'lib-into') {
      if (!c) return
      await storeOrg(p, { type: 'file_chat', chat: localKey(c), folder: v })
      s.popup = ''
      draw()
      return
    } else if (k === 'lib-session') {
      s.newFolder = s.folderId
      s.creating = macs().indexOf(p)
      s.popup = 'profiles'
    } else if (k === 'lib-custom' || k === 'lib-reset') {
      const target = k === 'lib-custom' ? macs()[Number(v)] : p
      if (!target) return
      s.fastEdit = k === 'lib-custom' ? !s.prefs : s.fastEdit
      s.nav = false
      s.prefHost = s.organizing = target.host
      s.prefs = true
      s.prefPage = 'mac'
      s.popup = 'settings'
      s.macEdit = {
        name: target.defaultName || target.name,
        kind: 'auto',
        color: swatches[0],
        emoji: '',
        photo: '',
        ...(k === 'lib-reset' ? {} : target.identity),
      }
    } else if (k === 'lib-symbol') {
      Object.assign(f, { kind: v, emoji: '', photo: '' })
    } else if (k === 'lib-emoji') {
      Object.assign(f, { kind: 'emoji', emoji: emojiSet[Number(v)], photo: '' })
    } else if (k === 'lib-color') f.color = v
    else if (k === 'lib-apply') {
      f.name = f.name.trim()
      if (!f.name) return $('#mac-name')?.focus()
      if (f.kind === 'emoji' && !f.emoji) f.kind = 'auto'
      await storeOrg(p, { type: 'appearance', identity: f })
      s.prefPage = ''
      s.popup = s.fastEdit ? '' : 'settings'
      s.prefs = !!s.popup
      draw()
      return
    }
    overlay()
    if (s.popup === 'folderForm') {
      $('#folder-name')?.focus()
      if (s.renaming) $('#folder-name')?.select()
    }
    if (s.popup === 'chatDelete') $('.menu-chatDelete .cancel-agent')?.focus({ preventScroll: true })
    if (s.popup === 'chatName') {
      $('#chat-name')?.focus()
      $('#chat-name')?.select()
    }
  } catch (e) {
    toast(e.message || tr("Не удалось сохранить изменения"))
  }
}
function oneEmoji(value) {
  const trimmed = value.trim()
  return typeof Intl.Segmenter === 'function'
    ? [...new Intl.Segmenter().segment(trimmed)][0]?.segment || ''
    : Array.from(trimmed)[0] || ''
}
function libraryEvents() {
  const originFor = (e) => e.target.closest('.group-top,.chat-link .chat-row,.mac-label')
  function showMenu(target) {
    if (target.dataset.folder)
      return libraryAction('lib-add:' + target.dataset.folder, target.querySelector('.folder-face'))
    const [key, id] = target.dataset.a.split(':')
    libraryAction((key === 'chat' ? 'lib-chat:' : 'lib-custom:') + id, target)
  }
  let touch,
    disarm = 0
  const cancelHold = () => {
    clearTimeout(touch?.timer)
    touch = null
  }
  document.addEventListener('contextmenu', (e) => {
    const trigger = e.target.closest?.(
      '[data-a="toggle:tasks"],[data-a="toggle:progress"],.panel-picker:has(.live-progress),[data-a="hub-open"]',
    )
    if (trigger && macLayout()) {
      e.preventDefault()
      cancelHold()
      popupOrigin(trigger.dataset.a, trigger)
      s.popup = 'iconMotion'
      overlay()
      return
    }
    const target = originFor(e)
    if (!target) return
    e.preventDefault()
    cancelHold()
    if (performance.now() > disarm) showMenu(target)
  })
  document.addEventListener(
    'pointerdown',
    (e) => {
      cancelHold()
      const target = originFor(e)
      if (e.pointerType === 'mouse' || !target) return
      touch = {
        x: e.clientX,
        y: e.clientY,
        timer: setTimeout(() => {
          cancelHold()
          disarm = performance.now() + 550
          showMenu(target)
        }, 500),
      }
    },
    { passive: true },
  )
  document.addEventListener(
    'pointermove',
    (e) => {
      if (touch && Math.hypot(e.clientX - touch.x, e.clientY - touch.y) > 9) cancelHold()
    },
    { passive: true },
  )
  for (const name of ['pointerup', 'pointercancel', 'dragstart'])
    document.addEventListener(name, cancelHold)
  document.addEventListener(
    'click',
    (e) => {
      if (performance.now() < disarm && originFor(e)) {
        e.stopImmediatePropagation()
        e.preventDefault()
      }
    },
    true,
  )
  let moving
  document.addEventListener('dragstart', (e) => {
    const row = e.target.closest('.chat-link')
    if (!row) return
    moving = chats().find((m) => m.id === row.dataset.chatid)
    e.dataTransfer.setData('application/x-cove-chat', row.dataset.chatid)
    e.dataTransfer.effectAllowed = 'move'
  })
  function clearDrop() {
    $$('.drop-folder').forEach((el) => el.classList.remove('drop-folder'))
  }
  function dropTarget(e) {
    if (!moving) return
    const node = e.target.closest('.group-top,.mac-row')
    const host = node?.closest('[data-mac]')?.dataset.mac
    if (!host || host !== moving.hostId) return
    e.preventDefault()
    return node
  }
  document.addEventListener('dragover', (e) => {
    clearDrop()
    dropTarget(e)?.classList.add('drop-folder')
  })
  document.addEventListener('dragend', () => {
    clearDrop()
    moving = null
  })
  document.addEventListener('drop', async (e) => {
    const node = dropTarget(e)
    if (!node || !moving) return
    const folder = node.dataset.folder?.split(':')[1] || ''
    const host = hostOf(moving)
    const chat = localKey(moving)
    moving = null
    clearDrop()
    try {
      await storeOrg(host, { type: 'file_chat', chat, folder })
      draw()
    } catch {
      toast(tr("Не удалось переместить чат"))
    }
  })
  document.addEventListener('input', (e) => {
    const el = e.target
    if (el.id === 'mac-name') {
      s.macEdit.name = el.value
      $('#mac-preview').textContent = el.value
    }
    if (el.id === 'folder-name') s.folderDraft = el.value
    if (el.id === 'folder-emoji' && !e.isComposing) {
      const symbol = oneEmoji(el.value)
      el.value = s.folderConfig.emoji = symbol
      $('.folder-edit-title .folder-face-ink').outerHTML = folderGlyph(s.folderConfig, 16)
    }
    if (el.id === 'emoji-text' && !e.isComposing) {
      const value = el.value.trim()
      const symbol =
        typeof Intl.Segmenter === 'function'
          ? [...new Intl.Segmenter().segment(value)][0]?.segment || ''
          : Array.from(value)[0] || ''
      Object.assign(s.macEdit, { kind: symbol ? 'emoji' : 'auto', emoji: symbol, photo: '' })
      el.value = symbol
      const sample = { ...popupMac(), identity: s.macEdit }
      $('.mac-form-preview').firstElementChild.outerHTML = macGlyph(sample, 72)
    }
  })
  document.addEventListener('change', (e) => {
    if (e.target.id === 'mac-file') pickMacImage(e.target.files?.[0])
  })
}
