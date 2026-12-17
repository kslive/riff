// The organizer tree is independent of the working directory on a paired Mac.
// A relative path is always resolved by that Mac against its shared root.
function cwdOf(c) {
  if (!c) return ''
  return c.cwd ?? (s.live ? '' : c.project || '')
}
function gitOf(c) {
  return c?.git ?? (cwdOf(c) ? null : hostOf(c)?.snapshot?.git)
}
function pathParent(path) {
  return path.split('/').slice(0, -1).join('/')
}
function pathTitle(path, root) {
  return path.split('/').at(-1) || root
}
function sampleFolders(p, base) {
  const top = [
    ...new Set(
      demos
        .filter((c) => c.hostId === p.host)
        .map((c) => c.originalProject ?? c.project)
        .filter(Boolean),
    ),
  ]
  const names =
    base === ''
      ? [...new Set([...top, 'Design', 'Notes'])].sort()
      : base.includes('/')
        ? []
        : ['apps', 'docs', 'src', 'tests']
  return {
    path: '~/Projects',
    folders: names.map((name) => ({ name, child: !base, path: base ? base + '/' + name : name })),
  }
}
async function browseFolders(c, base) {
  const p = hostOf(c)
  if (!c || !p) return
  const d = (s.pathView = { base, chat: c.id, host: p.host })
  s.popup = 'cwd'
  if (s.live) overlay()
  try {
    const items = s.live ? await rpc(p, { type: 'folders', base }) : sampleFolders(p, base)
    Object.assign(d, items)
  } catch (e) {
    d.error = p.offline ? tr("Мак не в сети") : tr("Папка недоступна на этом Маке")
  }
  if (s.popup === 'cwd' && s.pathView === d && current()?.id === d.chat) overlay()
}
function directoryMenu(c) {
  const d = s.pathView,
    p = hostOf(c)
  if (!d || !c || c.id !== d.chat) return ''
  const here = cwdOf(c),
    target = d.path + (here ? '/' + here : ''),
    root = d.path?.split('/').at(-1) || p.project
  const folder = pathTitle(d.base, root)
  const header = `<header><b class="grow">${tr("Рабочая папка")}</b>${hint(p.name)}</header>`
  if (!d.folders)
    return (
      header +
      `<p>${esc(d.error || tr("Читаю папки…"))}</p>` +
      (d.error && d.base ? line('cwd-root', 'folder-open', tr("К общей папке")) : '')
    )
  const title = `<div class="cwd-copy"><span title="${esc(target)}">${esc(target)}</span>${btn('cwd-copy', 'copy', tr("Скопировать путь"), '', 16)}</div>`
  const crumb = `<div class="cwd-location">${d.base ? btn('cwd-up', 'arrow-left', tr("На уровень выше"), '', 15) : ''}
 ${act('cwd-here', icon('folder-open', 16) + '<span class="grow">' + esc(folder) + '</span>' + (here === d.base ? icon('check', 15) : hint(tr("Выбрать"))), 'line', tr("Выбрать папку ") + folder)}</div>`
  return (
    header +
    title +
    (d.folders.length > 6
      ? `<div class="find">${icon('search', 15)}<input id="find-directory" type="search" autocomplete="off" placeholder="${tr("Поиск папки")}"></div>`
      : '') +
    crumb +
    `<div class="cwd-list">${d.folders
      .map(
        (v, i) =>
          `<div class="cwd-line">${line('cwd-choose:' + i, 'folder', v.name, here === v.path ? icon('check', 15) : '', here === v.path ? 'selected' : '')}
   ${v.child ? btn('cwd-browse:' + i, 'chevron-right', tr("Вложенные папки · ") + v.name, '', 15) : ''}</div>`,
      )
      .join(
        '',
      )}<small class="cwd-empty">${d.folders.length ? tr("Папка не найдена") : tr("Нет вложенных папок")}</small></div>`
  )
}
async function directoryAction(k, v, c) {
  const d = s.pathView,
    p = hostOf(c)
  if (!p || !d || d.chat !== c?.id || p.host !== d.host || d.saving) return
  const here = cwdOf(c)
  if (k === 'cwd-copy') {
    hidePopup()
    return clipboardPut(d.path + (here ? '/' + here : ''))
  }
  if (k === 'cwd-up' || k === 'cwd-root')
    return browseFolders(c, k === 'cwd-up' ? pathParent(d.base) : '')
  const path = k === 'cwd-here' ? d.base : d.folders?.[Number(v)]?.path
  if (typeof path !== 'string') return
  if (k === 'cwd-browse') return browseFolders(c, path)
  if (here === path) return hidePopup()
  if (c.files?.some((f) => f.path)) return toast(tr("Сначала убери вложения из прежней папки"))
  d.saving = true
  try {
    if (s.live) {
      const result = await rpc(p, {
        type: 'change_directory',
        id: c.remote,
        base: path,
        previous: here,
        draft: !!c.local,
      })
      const row = ls.runs.find((a) => a.id === c.id)
      if (!row) return
      Object.assign(row, {
        cwd: path,
        git: result.git,
        project: result.name,
        branch: result.git?.current || '',
      })
      if (!c.local) await refreshOne(p)
    } else {
      c.originalProject ??= c.project
      c.cwd = path
      c.project = pathTitle(path, 'Projects')
      c.branch = ['Aurora', 'Sonar', 'Draft'].includes(path)
        ? demos.find((m) => m !== c && m.hostId === p.host && m.project === path)?.branch || 'main'
        : ''
    }
    if (s.pathView === d && current()?.id === d.chat && s.popup === 'cwd') {
      s.popup = ''
      draw()
    }
  } catch (e) {
    toast(/active|pending|busy/i.test(e.cause || e.message) ? tr("Дождись завершения текущего запроса") : e.message)
  } finally {
    d.saving = false
  }
}
