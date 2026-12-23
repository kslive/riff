// Children belong to one chat on one host. No permanent "allow all agents" switch.
const workersOf = (c) =>
  c
    ? chats()
        .filter((m) => m.parent === c.id && m.hostId === c.hostId)
        .sort((a, b) => a.began - b.began)
    : []
const teamCandidates = (p, c) =>
  c?.group
    ? ompProfiles(p, c.group)
    : orderedProfiles(p).filter((v) => v.id !== 'shell' && driverFor(v))
function workerStatus(m) {
  if (m.failed) return tr("Ошибка")
  if (m.permission) return tr("Ждёт разрешения")
  if (m.status === 0) return tr("Ждёт ответа")
  return ['', tr("В работе"), tr("К проверке"), tr("Готово")][m.status] || tr("Открыть")
}
function activeWorkers(c) {
  if (!c) return []
  const active = (m) => !m.failed && (m.status === 0 || m.status === 1 || m.permission)
  const children = workersOf(c).filter(active)
  // Provider-owned helpers can also belong to a Riff child. Their local
  // titles or indices aren't unique across sessions, so count each once
  // inside the owning session and never deduplicate by display name.
  const builtIn = [c, ...children].flatMap((owner) =>
    (owner.nativeWorkers || []).filter(active).map((w) => ({ ...w, native: true, owner })),
  )
  return children.concat(builtIn)
}
// Only active workers count towards capacity. Keep the history available
// after a quick task, an interruption, a model change or reconnect.
function pastWorkers(c) {
  if (!c) return []
  const children = workersOf(c)
  const rows = children.filter((m) => !m.permission && (m.failed || m.status >= 2)).map((m) => ({
    riff: m.id, title: m.title, model: m.sessionModel, provider: m.provider, at: m.updated,
    outcome: m.failed ? 'failed' : m.status === 3 ? 'completed' : 'unknown',
  }))
  return rows.concat([c, ...children].flatMap((m) => m.recentWorkers || []))
    .sort((a, b) => b.at - a.at).slice(0, 24)
}
function workerHistory(rows) {
  if (!rows.length) return ''
  const body = rows.map((r) => {
    const status = r.outcome === 'completed' ? tr("Завершено")
      : r.outcome === 'failed' ? tr("Ошибка")
      : r.outcome === 'interrupted' ? tr("Остановлено") : tr("Результат не подтверждён")
    const when = r.at ? new Date(r.at).toLocaleTimeString(appLocale(), {hour:'2-digit', minute:'2-digit'}) : ''
    const source = r.riff ? 'Riff' : tr("Встроенные")
    const key = r.riff || JSON.stringify([r.at, r.provider, r.title])
    return '<div class="worker-row" data-worker="' + esc(key) + '">' + agentIcon(r.provider, 15) + '<div><div class="worker-title"><b>' + esc(r.title) +
      '</b></div><span>' + esc([source, r.model || r.provider, status, when].filter(Boolean).join(' · ')) + '</span></div></div>'
  }).join('')
  return '<section class="worker-section past-workers"><div class="worker-heading">' + icon('history',15) +
    tr("Недавние субагенты") + '<b>' + rows.length + '</b></div>' + body + '</section>'
}
function teamControl(c) {
  const list = activeWorkers(c)
  if (!list.length) {
    const past = pastWorkers(c)
    return past.length ? act('menu:workers', icon('history', 15) + tr("Недавние субагенты") +
      '<span>' + past.length + '</span>', 'worker-recent', tr("Недавние субагенты")) : ''
  }
  const waiting = list.some((m) => m.questionPending || m.status === 0 || m.permission)
  return act(
    'menu:workers',
    workerGlyph(list) + `${tr("Субагенты")} <span>` + list.length + '</span>',
    'worker-pill ' + (waiting ? 'ask' : 'working'),
    tr("Активные субагенты · ") + list.length,
  )
}
function workerGlyph(list) {
  if (list.some((v) => v.failed)) return icon('circle-alert', 15)
  if (list.some((v) => v.status === 0 || v.permission)) return icon('circle-help', 15)
  if (list.every((v) => v.status === 3)) return icon('circle-check', 15)
  return `<span class="worker-grid" aria-hidden="true">${Array.from({ length: 9 }, (_, i) => '<i style="--ix:' + ((i * 3 + Math.floor(i / 3)) % 9) + '"></i>').join('')}</span>`
}
function workerDock(c) {
  const list = workersOf(c)
  const card = permissionCard(c) || terminalProposal(c)
  if (!list.length) return card
  const waiting = list.filter((m) => (m.questionPending || m.status === 0) && !m.permission && m.question)
  const m = waiting[0]
  let ask = ''
  if (m) {
    const options = (m.options || [])
      .map((text, i) => act('team-answer:' + i, esc(text), 'worker-choice'))
      .join('')
    const own = s.workerReply === m.id || !options
    const other = own
      ? `<div class="worker-reply"><input id="worker-answer" type="text" autocomplete="off" placeholder="${tr("Ответить")}" aria-label="${tr("Свой ответ")}" value="${esc(m.replyDraft || '')}">${btn('team-answer:own', 'arrow-up', tr("Отправить ответ"), 'send', 16)}</div>`
      : act('team-write', tr("Свой ответ"), 'worker-write')
    ask = `<div class="worker-question"><header>${agentIcon(m.provider, 15)}<span>${esc(m.provider)} · ${esc(m.title)}</span>${waiting.length > 1 ? hint('1 / ' + waiting.length) : ''}</header><div>${esc(m.question)}</div><footer>${options}${other}</footer></div>`
  }
  return card || ask ? `<div class="worker-dock">${card || ask}</div>` : ''
}
function workerRow(c, m) {
  const summary = answers.preview(m.lastPublic)
  const detail = m.permission || m.status === 0
    ? workerStatus(m)
    : (m.native ? hostLabel(m.note) : m.note) || summary || workerStatus(m)
  const index = m.native && /^Субагент (\d+)$/.exec(m.title)
  const title = index ? tr("Субагент {0}", index[1]) : m.title
  const result = summary && summary !== detail ? `<p>${esc(summary)}</p>` : ''
  const parent = m.owner && m.owner !== c
    ? `<small>${icon('git-branch', 12)}<span class="grow">${esc(tr("Запустил · {0}", m.owner.title))}</span></small>`
    : ''
  const stop = !m.native && m.status === 1
    ? btn('team-stop:' + m.id, 'circle-stop', tr("Остановить · ") + m.title, 'worker-stop', 17)
    : ''
  const key = m.native ? JSON.stringify([m.owner.id, m.id || m.title, m.model]) : m.id
  return `<div class="worker-row" data-worker="${esc(key)}">${m.native ? mark(m.status) : chatMark(m)}<div>
    <div class="worker-title"><b>${esc(title)}</b></div>
    <span>${esc(detail)}</span>${result}${parent}</div>${stop}</div>`
}
function workerSection(c, list, builtIn) {
  const byModel = new Map()
  let count = 0
  for (const m of list) {
    if (!!m.native !== builtIn) continue
    const owner = m.owner || m
    const provider = m.provider || owner.provider
    // The composer may already show the user's choice for the next turn.
    const session = owner.sessionModel ?? owner.lastSession?.model ?? owner.model
    const model = builtIn && m.model || session
    const label = model ? displayModel(model, profileOf(owner)) : provider
    const name = builtIn && !m.model ? tr("Сессия · {0}", label) : label
    const key = JSON.stringify([provider, name])
    if (!byModel.has(key)) byModel.set(key, { name, provider, rows: [] })
    byModel.get(key).rows.push(workerRow(c, m))
    count++
  }
  const models = [...byModel.values()].map(({ name, provider, rows }) =>
    `<div class="worker-model"><div class="worker-model-heading" title="${esc(provider)}">${agentIcon(provider, 15)}<span class="grow">${esc(name)}</span><b>${rows.length}</b></div>${rows.join('')}</div>`,
  ).join('')
  const label = builtIn ? tr("Встроенные") : 'Riff'
  return `<section class="worker-section ${builtIn ? 'built-in' : 'riff'}" aria-label="${label}">
    <div class="worker-heading">${icon(builtIn ? 'cpu' : 'layers', 15)}${label}<b>${count}</b></div>
    ${models}</section>`
}
function workersMenu(c) {
  const list = activeWorkers(c)
  const past = workerHistory(pastWorkers(c))
  if (!list.length) return past
  return `<header><b class="grow">${tr("Субагенты")}</b><span>${tr("Всего")} <b>${list.length}</b></span></header>
    ${workerSection(c, list, false)}${workerSection(c, list, true)}${past}`
}
// Measuring a popup temporarily gives it the whole viewport. This can clamp
// scrollTop even if a poll didn't change a single row. Capture before patching.
function workerScroll() {
  const box = s.popup === 'workers' && $('.menu-workers')
  if (!box || box.scrollTop <= 0) return
  const top = box.scrollTop
  const end = box.scrollHeight - box.clientHeight - top <= 2
  const rows = [...box.querySelectorAll('[data-worker]')]
  const anchor = !end && rows.find((row) => row.offsetTop + row.offsetHeight > top)
  const offset = anchor && anchor.offsetTop - top
  const key = anchor && anchor.dataset.worker
  return (menu) => {
    const row = key && [...menu.querySelectorAll('[data-worker]')].find((r) => r.dataset.worker === key)
    const target = end ? menu.scrollHeight - menu.clientHeight : row ? row.offsetTop - offset : top
    if (Math.abs(menu.scrollTop - target) > 0.5) menu.scrollTop = target
  }
}
function refreshWorkers(c) {
  const dock = $('#worker-area')
  if (!dock || document.activeElement?.id === 'worker-answer') return
  if (
    document.activeElement?.id === 'provider-reply' &&
    [c, ...workersOf(c)].some((v) => v?.permission?.id === document.activeElement.dataset.request)
  )
    return
  uiTree.patch(dock, workerDock(c))
  uiTree.patch($('#worker-active'), teamControl(c))
  if (s.popup === 'workers') {
    if (!activeWorkers(c).length && !pastWorkers(c).length) s.popup = ''
    overlay()
  }
}
function teamChange(k, v, c, anchor) {
  if (!c) return
  if (k === 'team-stop') {
    const m = workersOf(c).find((m) => m.id === v)
    if (!m || m.status !== 1 || m.native) return
    if (s.live) return stopAgent(m)
    m.failed = true
    m.status = 2
    m.note = tr("Остановлен вручную")
  } else if (k === 'team-answer' || k === 'team-write') {
    const m = workersOf(c).find((m) => (m.questionPending || m.status === 0) && m.question && !m.permission)
    if (!m) return
    if (k === 'team-write') {
      s.workerReply = m.id
      refreshWorkers(c)
      $('#worker-answer')?.focus()
      return
    }
    const text = v === 'own' ? $('#worker-answer')?.value?.trim() : m.options[Number(v)]
    if (!text) return $('#worker-answer')?.focus()
    if (m.sending) return
    s.workerReply = null
    m.sending = true
    return giveAnswer(m, m.rev, text)
      .then(() => {
        m.replyDraft = ''
        refreshWorkers(current())
      })
      .catch((e) => toast(e.message))
      .finally(() => {
        m.sending = false
      })
  } else return
  draw()
}
function requestedProfiles(c) {
  if (!c || !c.draft) return []
  const text = c.draft.toLowerCase(),
    matches = []
  for (const f of teamCandidates(hostOf(c), c)) {
    const byName = {
      codex: /кодекс[ауе]?|codex/i,
      claude: /кло[уд]д?[ауе]?|claude/i,
      kimi: /кими|kimi/i,
      glm: /глм|glm/i,
      deepseek: /дипсик|deepseek/i,
      omp: /\bomp\b|омп/i,
    }[f.label.toLowerCase()]
    const pos = byName ? text.search(byName) : text.indexOf(f.label.toLowerCase())
    if (pos >= 0) matches.push([pos, f.id])
  }
  return matches
    .sort((a, b) => a[0] - b[0])
    .map((v) => v[1])
}
// An ordinary conversation permits a coordinator to interpret the actual
// conversation, including replies like "try again". Permission and a forced
// orchestration command are separate. A model mention is never an instruction.
function workerOptions(c) {
  if (
    !c ||
    c.parent ||
    c.plan ||
    /(?:без|не)\s+(?:запускай\s+|используй\s+|включай\s+)?(?:с[ау]б[ -]?агент|оркестр)|\b(?:no|without|don't use)\s+sub[ -]?agents?/i.test(
      c.draft || '',
    )
  )
    return { delegate: false, workers: [] }
  if (c.delegate) return { delegate: true, workers: requestedProfiles(c) }
  return { delegate: 'auto', workers: [] }
}
// Used by the standalone, offline design preview only.
function requestsWorkers(c) {
  if (!c || c.parent || c.plan) return false
  if (c.delegate) return true
  const text = c.draft.toLowerCase().trim()
  if (
    /(?:без|не)\s+(?:запускай\s+|используй\s+|включай\s+)?(?:с[ау]б[ -]?агент|оркестр)|\b(?:no|without|don't use)\s+subagents/i.test(
      text,
    )
  )
    return false
  if (
    /(?:попроси|запусти|подключи|назначь|поручи|позови|привлеки|делегируй|spawn|delegate|ask)\s+(?!(?:без|не)\s)/i.test(
      text,
    ) &&
    requestedProfiles(c).length
  )
    return true
  return /(?:запусти|используй|подключи|назначь|привлеки|делегируй|позови|поручи|создай|вызови)\s+(?:(?:до\s+)?(?:\d+|тр[её]х|двух|нескольких|пару|тр[оё]их|четыр[её]х|пяти|шести)\s+)?с[ау]б[ -]?агент|(?:с|через|включи|запусти|используй) оркестрац|\b(?:use|launch|spawn|call)\s+(?:\d+\s+)?sub[ -]?agents?\b/i.test(
    text,
  )
}
function teamExample(c = demos[0], profiles = null, fixture = true) {
  if (s.live || !c || c.parent) return
  const p = hostOf(c)
  const choices = teamCandidates(p, c)
  const ids = profiles?.length
    ? profiles
    : choices
        .filter((v) => v.label !== c.provider)
        .map((v) => v.id)
  c.teamExample = fixture
  if (!workersOf(c).length) {
    const items = [
      [tr("Аудио в фоне"), tr("При сворачивании звук сохраняется. Все 18 тестов прошли."), 3],
      [tr("Переход между экранами"), tr("Проверяю поворот и смену окна на Fold."), 1],
      [tr("Внешний экран"), tr("При складывании есть два варианта."), 0],
    ]
    const selected = fixture ? ids.slice(0, items.length) : ids
    selected.forEach((key, i) => {
      const v = choices.find((v) => v.id === key)
      if (!v) return
      let [title, note, status] = items[i] || []
      if (!fixture) {
        status = 1
        note = tr("В работе")
        title = c.draft.slice(0, 55)
      }
      const child = {
        ...demos[1],
        id: 'worker-' + randomId(),
        updated: ago(selected.length - i),
        began: ago(selected.length + 3 - i),
        hostId: p.host,
        hostLabel: p.name,
        project: c.project,
        branch: c.branch,
        profile: v.id,
        provider: v.label,
        model: v.model,
        title,
        note,
        status,
        parent: c.id,
        teamExample: false,
        delegate: false,
        messages: [],
        draft: '',
        prompt: tr("Проверь «{0}» и верни краткий результат в «{1}».", title, c.title),
        tickets: [
          { title: tr("Проверить сборку"), status: 'done', minutes: 4 },
          { title, status: status === 3 ? 'done' : 'working', minutes: 6 },
        ],
      }
      if (status === 0)
        Object.assign(child, {
          question: tr("Нужно ли сохранять кнопки плеера на внешнем экране?"),
          options: [tr("Оставить кнопки"), tr("Только обложка")],
          consequences: [tr("Можно управлять эфиром без раскрытия."), tr("Максимальный размер обложки.")],
          recommend: 'A',
        })
      demos.push(child)
    })
  }
  s.popup = ''
  switchChat(c.id)
  if (fixture && c === demos[0]) {
    c.status = 1
    c.question = ''
    c.note = tr("Проверяю поведение плеера на Fold.")
    c.prompt = tr("Запусти субагентов. Проверь фоновый звук, поворот и внешний экран Fold.")
  }
  closePanel()
}
// Present the requested scope without losing command arguments or affected paths.
// This is display code only. Only an explicit click answers the bound request.
function scopeFields(value) {
  if (typeof value !== 'object' || value == null)
    return esc(value === true ? tr("Да") : value === false ? tr("Нет") : String(value ?? ''))
  if (Array.isArray(value)) return value.map((v) => `<div>${scopeFields(v)}</div>`).join('')
  const labels = new Map(
    Object.entries({
      command: tr("Команда"),
      cwd: tr("Папка"),
      reason: tr("Причина"),
      grantRoot: tr("Доступ к папке"),
      changes: tr("Изменения"),
      path: tr("Путь"),
      diff: tr("Правка"),
      permissions: tr("Доступ"),
      network: tr("Сеть"),
      enabled: tr("Включено"),
      kind: tr("Тип"),
      host: tr("Хост"),
      port: tr("Порт"),
      protocol: tr("Протокол"),
      fileSystem: tr("Файлы"),
      read: tr("Чтение"),
      write: tr("Запись"),
      server: tr("Сервер"),
      message: tr("Запрос"),
      input: tr("Параметры"),
      description: tr("Описание"),
      file_path: tr("Файл"),
    }),
  )
  return Object.entries(value)
    .filter(([, v]) => v != null)
    .map(([k, v]) => {
      const rendered =
        typeof v === 'string' && ['command', 'diff'].includes(k)
          ? `<pre>${esc(v)}</pre>`
          : scopeFields(v)
      return `<div class="scope-line"><span>${esc(labels.get(k) || k)}</span><div>${rendered}</div></div>`
    })
    .join('')
}
function permissionDetails(r) {
  let payload
  try {
    payload = JSON.parse(r.detail)
  } catch {
    payload = r.detail
  }
  if (
    r.tool === 'Запрос MCP' &&
    typeof payload?.server === 'string' &&
    typeof payload.message === 'string'
  ) {
    const m = /^Allow the ([\w.-]+) MCP server to run tool "([\w.-]+)"\?$/.exec(payload.message)
    const name = m?.[1] === payload.server ? m?.[2] : null
    // The host reserves this MCP id. Keep provider messages and permission tokens intact.
    const builtIn = payload.server === 'cove'
    const server = builtIn ? 'Riff' : payload.server
    const action =
      builtIn &&
      new Map(
        Object.entries({
          macs_list: tr("Найти Маки в локальной сети"),
          progress_read: tr("Прочитать прогресс этого чата"),
          progress_report: tr("Обновить шаги задачи"),
          progress_start: tr("Создать план в этом чате"),
          progress_finish: tr("Завершить задачу"),
          progress_attach: tr("Добавить файл к результатам чата"),
          plugin_publish: tr("Установить или обновить плагин"),
          workspace_prompt: tr("Передать поручение в другой чат"),
          workspace_sessions: tr("Найти чаты на подключённых Маках"),
          worker_start: tr("Запустить субагента"),
          worker_stop: tr("Остановить субагента"),
          terminal_request: tr("Предложить команду для терминала"),
        }),
      ).get(name)
    return `<b>${esc(action || (name ? tr("Вызвать инструмент «{0}»", name) : tr("Запрос сервера")))}</b><small>${esc(server)}${name ? ' · ' + esc(name) : ''}</small>${name ? '' : `<div>${esc(payload.message)}</div>`}`
  }
  return `<b>${esc(hostLabel(r.tool))}</b>${scopeFields(payload)}`
}
function permissionCard(c) {
  const pending = [c, ...workersOf(c)].find((v) => v?.permission)
  if (!pending) return ''
  const r = pending.permission
  const origin = pending === c ? pending.provider : pending.provider + ' · ' + pending.title
  const label = origin + ' · ' + pending.hostLabel
  if (r.question) return providerQuestion(pending, r, label)
  return `<section class="worker-question permission-request decision" data-request="${esc(r.id)}" aria-label="${tr("Запрос разрешения")}"><header>${agentIcon(pending.provider, 15)}<span>${esc(label)}</span></header>
   <div class="scope">${permissionDetails(r)}</div>
   <footer>${act('decision:no:' + r.id, tr("Отклонить"), 'worker-choice')}${act('decision:yes:' + r.id, tr("Разрешить один раз"), 'worker-choice allow-once')}</footer>
 </section>`
}
async function resolvePermission(c, request, approve, response) {
  const item = [c, ...workersOf(c)].find((v) => v?.permission?.id === request)
  if (!item || item.deciding) return
  item.deciding = true
  for (const btn of $$('.permission-request button')) btn.disabled = true
  try {
    if (item.live) {
      const p = hostOf(item)
      if (!p || p.host !== item.hostId || p.offline) throw Error(tr("Мак не в сети"))
      await rpc(p, { type: 'decision', id: item.remote, request, approve, response })
      if (p.loading) await p.loading
      await refreshOne(p)
    } else {
      item.permission = null
      item.note = response || (approve ? tr("Запрос разрешён") : tr("Запрос отклонён"))
      if (response) {
        item.question = ''
        item.status = 1
      }
      draw()
    }
  } catch (e) {
    toast(e.message || tr("Запрос уже закрыт"))
  } finally {
    providerDrafts.delete(request)
    item.deciding = false
    for (const btn of $$('.permission-request button')) btn.disabled = false
  }
}
const providerDrafts = new Map()
function providerQuestion(item, r, origin) {
  const q = r.question
  const speaking = recording?.request === r.id && localSpeech()
  const voice =
    edition === 'native'
      ? btn(
          speaking ? 'finish-reply' : 'dictate-reply:' + r.id,
          speaking ? 'square' : 'mic',
          speaking ? tr("Закончить диктовку") : tr("Продиктовать ответ"),
          '',
          16,
        )
      : ''
  const options = q.choices
    .map((o, i) =>
      act(
        'respond:' + i + ':' + r.id,
        '<span>' +
          esc(o.label) +
          '</span>' +
          (o.description ? '<small>' + esc(o.description) + '</small>' : ''),
        'worker-choice input-option',
      ),
    )
    .join('')
  return `<section class="worker-question permission-request input-request" aria-label="${tr("Вопрос агента")}">
 <header><span class="source" title="${esc(origin)}">${agentIcon(item.provider, 16)}</span><b>${esc(q.text)}</b>${btn('decision:no:' + r.id, 'x', tr("Пропустить вопрос"), '', 14)}</header><div class="agent-options">${options}</div>
 <div class="worker-reply"><input id="provider-reply" type="text" autocomplete="off" data-request="${esc(r.id)}" value="${esc(providerDrafts.get(r.id) || '')}" placeholder="${speaking ? tr("Слушаю…") : tr("Свой ответ")}" aria-label="${tr("Свой ответ")}" maxlength="2000">${voice}${btn('respond:own:' + r.id, 'arrow-up', tr("Отправить ответ"), 'send', 16)}</div>
 </section>`
}
function respondToQuestion(c, key, id) {
  const item = [c, ...workersOf(c)].find((v) => v?.permission?.id === id)
  if (!item?.permission?.question) return
  const q = item.permission.question
  const response = key === 'own' ? $('#provider-reply')?.value.trim() : q.choices[Number(key)]?.label
  if (!response) return $('#provider-reply')?.focus()
  return resolvePermission(c, id, true, response)
}
