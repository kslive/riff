// An assistant belongs to its primary Mac. A destination keeps its own history and agent.
const assistantState = { rooms: new Map(), example: new Map(), previous: '', listening: false }
const assistantMac = () =>
  s.live
    ? macs().find((p) => p.local && p.primary && p.snapshot?.assistant) ||
      macs().find((p) => p.primary && p.snapshot?.assistant && !p.offline) ||
      macs().find((p) => p.primary && p.snapshot?.assistant)
    : demoMacs[0]
const assistantProfiles = (p) =>
  orderedProfiles(p)
    .filter((v) => v.id !== 'shell' && driverFor(v))
    .flatMap((v) => {
      if (s.live || v.label !== 'Claude' || p !== demoMacs[0]) return [v]
      return [1, 2, 3].map((n) => ({
        ...v,
        id: v.id + '-' + n,
        label: 'Claude ' + n,
        tools: 'claude',
        account: n,
      }))
    })
const hubProfileKey = (p) => 'assistant-profile.' + p.host
function assistantProfile(p = assistantMac()) {
  const all = assistantProfiles(p)
  const saved = fromStore(hubProfileKey(p), {})
  return all.find((f) => f.id === saved.profile) || all[0]
}
function savedAssistantChoice(p, f) {
  const history = p.snapshot?.assistant?.rooms?.find((r) => r.profile === f?.id)
  if (history && sharesChoices(p)) return chatChoice(p, history)
  const recent = fromStore(hubProfileKey(p), {})
  const saved = recent.profile === f?.id ? recent : fromStore(hubProfileKey(p) + '.' + f?.id, {})
  if (f && saved.profile === f.id) return saved
  return f || {}
}
function assistantRoom(p = assistantMac()) {
  if (!p) return
  const f = assistantProfile(p)
  const saved = savedAssistantChoice(p, f)
  const key = p.host + '/' + (f?.id || '')
  if (!assistantState.rooms.has(key))
    assistantState.rooms.set(key, {
      key,
      text: '',
      profile: f?.id,
      model: saved.model || '',
      effort: saved.effort || '',
      serviceTier: saved.serviceTier || '',
      target: null,
    })
  const room = assistantState.rooms.get(key)
  if (saved.baseChoice) Object.assign(room, saved)
  return room
}
function assistantHistory(p = assistantMac(), room = assistantRoom(p)) {
  if (!room) return {}
  if (s.live) return p.snapshot?.assistant?.rooms?.find((r) => r.profile === room.profile) || {}
  if (!assistantState.example.has(room.key))
    assistantState.example.set(room.key, { messages: [], jobs: [] })
  return assistantState.example.get(room.key)
}
function assistantTargets(p = assistantMac()) {
  if (!p) return []
  if (s.live) return p.snapshot?.assistant?.sessions || []
  return demos
    .filter((c) => !c.parent && !c.sample)
    .map((c) => ({
      host: c.hostId,
      chat: c.id,
      mac: hostOf(c).name,
      title: c.title,
      provider: c.provider,
      status: ['waiting', 'working', 'review', 'done'][c.status],
      summary: c.note,
    }))
}
// At toolbar size, fewer hairlines keep the hollow centre legible on Retina.
const assistantRing = Array.from({ length: 19 }, (_, i) => {
  const z = (i * 2 * Math.PI) / 19
  return `<ellipse rx="23" ry="15" transform="rotate(${((i * 180) / 19).toFixed(2)}) translate(${(Math.sin(z) * 3.1).toFixed(2)} ${(2.4 * Math.cos(z)).toFixed(2)})"/>`
}).join('')
function assistantMark(n = 19) {
  const ink = 'hub-mesh-' + n
  return `<svg class="assistant-mark" width="${n}" height="${n}" viewBox="-28 -28 56 56" aria-hidden="true">
   <defs><linearGradient id="${ink}" gradientUnits="userSpaceOnUse" x1="20" y1="-23" x2="-19" y2="21">
   <stop stop-color="var(--aqua)"/><stop offset=".54" stop-color="var(--blue)"/><stop offset="1" stop-color="var(--violet)"/></linearGradient></defs>
   <g stroke="url(#${ink})" stroke-width="1.75" stroke-opacity=".75" fill="none">${assistantRing}</g></svg>`
}
function assistantShortcut() {
  const p = assistantMac()
  if (!p) return ''
  const todo = assistantHistory(p)?.jobs?.filter((j) =>
    ['proposal', 'waiting', 'error'].includes(j.status),
  ).length
  return `<div class="assistant-shortcut${s.assistant && !s.full ? ' active' : ''}">${act('hub-open', assistantMark() + `<span class="grow">${tr("Ассистент")}</span>` + (todo ? badge(todo, 'hub-news') : ''), 'hub-button', tr("Ассистент Riff"))}${btn('hub-listen', 'mic', tr("Продиктовать поручение"), '', 15)}</div>`
}
function openAssistant(text = '') {
  const p = assistantMac()
  if (!p) return toast(tr("Основной Mac недоступен"))
  if (!s.assistant) assistantState.previous = current()?.id || ''
  if (s.full || s.panel?.startsWith('ext.') || s.panel === 'myness' || small()) closePanel()
  s.popup = ''
  s.voice = false
  s.nav = false
  s.prefs = false
  s.terminal = null
  s.id = ''
  s.hostId = p.host
  s.assistant = true
  const room = assistantRoom(p)
  if (text) room.text = text
  draw()
  if (text) $('#assistant-note')?.focus()
  if (s.live) Promise.resolve(p.loading).then(() => s.assistant && refreshOne(p))
}
function leaveAssistant() {
  if (recording?.assistant && localSpeech()) endDictation(false)
  s.assistant = false
  assistantState.listening = false
  const to = chats().find((c) => c.id === assistantState.previous) || chats().find((c) => !c.parent)
  if (to) switchChat(to.id)
  else {
    s.id = ''
    s.hostId = assistantMac()?.host || ''
  }
  draw()
}
function hubIcon() {
  const orbits = Array.from({ length: 36 }, (_, i) => {
    const a = i / 36,
      z = a * Math.PI * 2
    return `<ellipse cx="70" cy="70" rx="${(49 + 4 * Math.cos(z * 2)).toFixed(2)}" ry="${(28 + 12 * Math.sin(z)).toFixed(2)}" transform="rotate(${i * 5} 70 70)"/>`
  }).join('')
  return `<svg class="assistant-orbit" width="128" height="128" viewBox="0 0 140 140" aria-hidden="true">
    <defs><linearGradient id="hub-light" x1="0" x2="1" y1="0" y2="1">
    <stop stop-color="var(--aqua)"/><stop offset=".54" stop-color="var(--blue)"/><stop offset="1" stop-color="var(--violet)"/>
    </linearGradient></defs>
    <g stroke="url(#hub-light)" fill="none" stroke-opacity=".62" stroke-width=".8">${orbits}</g>
  </svg>`
}
const targetStatus = {
  get waiting(){return tr("Ждёт ответа")},
  get working(){return tr("В работе")},
  get queued(){return tr("В очереди")},
  get offline(){return tr("Нет связи")},
  get error(){return tr("Ошибка")},
}
function hubSummary(p) {
  const list = assistantTargets(p)
  if (!list.length || assistantState.listening || p.offline || !assistantProfile(p)) return ''
  const waiting = list.filter((t) => t.pendingQuestion || t.status === 'waiting').length
  const working = list.filter((t) => t.status === 'working').length
  const counts =
    [
      waiting ? `<span class="hub-waiting">${tr("Ждут ответа")} · ${waiting}</span>` : '',
      working ? `<span>${tr("В работе")} · ${working}</span>` : '',
    ].join('') || `<span>${tr("Чаты")} · ${list.length}</span>`
  return act(
    'menu:hubTargets',
    counts + icon('chevron-down', 13),
    'hub-overview',
    tr("Выбрать чат для поручения"),
  )
}
function hubWelcome(p, room) {
  const live = assistantTargets(p)
    .filter((t) => t.status === 'waiting' || t.status === 'working')
    .sort((a, b) => Number(b.status === 'waiting') - Number(a.status === 'waiting'))
    .slice(0, 3)
  const active = room.target
    ? ''
    : live
        .map((t) => {
          const ref = encodeURIComponent(JSON.stringify([t.host, t.chat]))
          return act(
            'hub-address:' + ref,
            agentIcon(t.provider, 14) +
              `<span class="grow">${esc(t.title)}</span><small>${esc(t.mac)}</small><span class="hub-state ${t.status}">${targetStatus[t.status]}</span>`,
            'hub-live',
            tr("Выбрать чат «{0}» на {1}", t.title, t.mac),
          )
        })
        .join('')
  const prompt = room.target ? tr("Что передать в чат?") : tr("Что поручить?")
  return `<section class="assistant-empty">
    <h1>${act('hub-record', hubIcon() + '<b>' + prompt + '</b>' + `<span>${icon('mic', 14)}${tr("Нажми и говори")}</span>`, 'hub-record', tr("Начать диктовку"))}</h1>
    ${active ? `<div class="hub-now">${active}</div>` : ''}
  </section>`
}
function hubTargetButton(t, i, key = 'hub-target') {
  const p = macs().find((p) => p.host === t.host)
  return act(
    key + ':' + i,
    agentIcon(t.provider, 18) +
      `<span class="grow"><b>${esc(t.title)}</b><small>${esc(p?.name || t.mac)}${t.project ? ' · ' + esc(t.project) : ''}</small></span>` +
      (Object.hasOwn(targetStatus, t.status)
        ? `<span class="hub-state ${esc(t.status)}">${targetStatus[t.status]}</span>`
        : icon('chevron-right', 14)),
    'line hub-target',
  )
}
const sameTarget = (a, b) => a?.host === b?.host && a?.chat === b?.chat
function targetOptions(list, q) {
  if (!list.length) return `<p class="mode-note">${tr("На подключённых Маках пока нет чатов.")}</p>`
  const tokens = q.toLowerCase().trim().split(/\s+/)
  return (
    list
      .map((t, i) =>
        tokens.every((s) => [t.mac, t.title, t.provider, t.project].join(' ').toLowerCase().includes(s))
          ? hubTargetButton(t, i)
          : '',
      )
      .join('') || `<p class="mode-note">${tr("Нет совпадений")}</p>`
  )
}
function hubMenu(which) {
  const p = assistantMac()
  if (!p || !assistantProfile(p)) return ''
  if (which === 'hubTargets') {
    const targets = assistantTargets(p)
    s.routeList = targets
    return `<div class="find">${icon('search', 15)}<input id="hub-search" type="search" autocomplete="off" placeholder="${tr("Мак или чат")}" aria-label="${tr("Найти чат")}"></div><section class="hub-results">${targetOptions(targets, '')}</section>`
  }
  return agentPicker(p, 'assistant')
}
function setAssistantModel(p, selection) {
  const prev = assistantRoom(p)
  const { profile, model, effort, serviceTier } = selection
  remember(hubProfileKey(p), { profile, model, effort, serviceTier })
  remember(hubProfileKey(p) + '.' + profile, { profile, model, effort, serviceTier })
  const next = assistantRoom(p)
  Object.assign(next, { model, effort, serviceTier, modelChoice: model })
  const history = assistantHistory(p, next)
  if (history.id && sharesChoices(p)) stageChoice(p, history, next)
  if (next !== prev && !next.text && !next.target && !prev.pending) {
    next.text = prev.text
    next.target = prev.target
    prev.text = ''
    prev.target = null
  }
}
function assistantJob(j, index) {
  index = j.id || String(index)
  const label =
    {
      working: tr("Выполняется"),
      waiting: tr("Ждёт ответа"),
      proposal: tr("Отправить поручение?"),
      queued: tr("В очереди"),
      done: tr("Готово"),
      sent: tr("Отправлено"),
      offline: tr("Нет связи"),
      error: tr("Ошибка"),
      stopped: tr("Остановлено"),
      denied: tr("Отменено"),
    }[j.status] || tr("Выполняется")
  const symbol =
    {
      done: 'check',
      proposal: 'arrow-up-right',
      waiting: 'circle-help',
      offline: 'wifi-off',
      error: 'circle-alert',
      stopped: 'circle-stop',
      denied: 'x',
    }[j.status] || 'loader-circle'
  const target =
    agentIcon(j.provider, 18) + '<span class="grow">' + esc(j.title) + '</span>' + hint(j.mac)
  const room = chats().find((c) => c.hostId === j.host && localKey(c) === j.chat)
  const lead = room
    ? act(
        'hub-visit:' + index,
        target + icon('arrow-up-right', 14),
        'route-head',
        tr("Открыть исходный чат · ") + j.title,
      )
    : '<div class="route-head">' + target + '</div>'
  const actions =
    j.status === 'proposal'
      ? `<aside>${act('hub-decline:' + index, tr("Отменить"), 'cancel-agent')}${act('hub-approve:' + index, tr("Отправить"), 'save-agent')}</aside>`
      : ''
  const pending = j.status === 'waiting' && progressQuestions(room).length
  const note = pending ? tr("Вопросы · {0}", pending)
    : j.status === 'proposal' ? j.prompt : j.result || (j.status === "done" ? j.note : hostLabel(j.note))
  return `<article class="hub-job">${lead}<div class="route-state ${esc(j.status)}">${icon(symbol, 15)}<span>${label}</span></div>${note ? '<p>' + esc(note) + '</p>' : ''}${actions}</article>`
}
function assistantPermission() {
  if (!s.live || !s.assistant) return null
  const p = assistantMac(),
    h = assistantHistory(p),
    f = assistantProfile(p)
  return h?.permission
    ? {
        id: h.id,
        remote: h.id,
        provider: f?.label || tr("Ассистент"),
        live: true,
        hostId: p.host,
        hostLabel: p.name,
        permission: h.permission,
      }
    : null
}
function assistantTimeline(p, r, h) {
  reconcileOutgoing(r, h)
  const jobs = h.jobs || [],
    shown = new Set()
  let content = ''
  for (const m of h.messages || []) {
    if (!m.text) continue
    if (m.role === 'notice' && m.skill_offer) {
      content += skillOffer(p, m.skill_offer, esc(h.id + '-skill-' + h.messages.indexOf(m)))
      continue
    }
    if (m.role === 'notice' && m.profile_offer) {
      content += showProfileOffer(p, m, esc(h.id + '-offer-' + h.messages.indexOf(m)))
      continue
    }
    if (m.role === 'notice' && m.visual) {
      content += visualMarkup(p.host, h.id, m)
      continue
    }
    const key = h.id + '-' + (m.index ?? h.messages.indexOf(m))
    if (m.role === 'assistant') content += assistantMessage(answers.visibleAnswer(m.text), key, null, m.index)
    else if (m.role === 'user')
      content += `<div class="bubble" data-msg="${esc(key)}"${m.nonce ? ` data-keep="sending-${esc(m.nonce)}"` : ''}>${replyButton(m.index)}${messageQuote(m.replyTo)}${esc(m.text)}</div>`
    else content += `<div class="agent-text">${esc(m.text)}</div>`
    if (m.role === 'user' && m.nonce)
      jobs.forEach((v, i) => {
        if (v.nonce === m.nonce) {
          shown.add(i)
          content += assistantJob(v, i)
        }
      })
  }
  content += outgoingBubbles(r)
  jobs.forEach((j, i) => {
    if (!shown.has(i)) content += assistantJob(j, i)
  })
  if (r.ambiguous)
    content +=
      (s.live ? '<div class="bubble">' + messageQuote(r.ambiguous.replyTo) + esc(r.ambiguous.text) + '</div>' : '') +
      `<section class="hub-choices"><header><b>${tr("Какой чат выбрать?")}</b>${btn('hub-dismiss', 'x', tr("Отменить поручение"), '', 16)}</header>${r.ambiguous.matches.map((t, i) => hubTargetButton(t, i, 'hub-pick')).join('')}</section>`
  const sending = h.status !== 'working' && delivering(r)
  if (h.permission) content += permissionCard(assistantPermission())
  else if (h.status === 'working' || sending || r.pending)
    content += '<div class="working-note hub-busy" data-keep="hub-status" role="status">' + assistantMark(17) + `${sending ? deliveryLabel(sending) : tr("Работаю")}</div>`
  if (!content) return hubWelcome(p, r)
  return '<div class="thread hub-thread">' + content + '</div>'
}
function assistantButton(r, h) {
  if (h.status === 'working' && !r.text.trim())
    return btn('hub-stop', 'square', tr("Остановить ответ ассистента"), 'send', 16)
  return btn('hub-send', 'arrow-up', tr("Отправить"), 'send', 18)
}
function updateHubButton(el) {
  if (!el) return
  const p = assistantMac(),
    r = assistantRoom(p)
  if (!r) return
  const btn = el.closest('.composer')?.querySelector('[data-a="hub-send"],[data-a="hub-stop"]')
  if (!btn) return
  const h = assistantHistory(p, r)
  const stop = h.status === 'working' && !el.value.trim()
  if (stop !== (btn.dataset.a === 'hub-stop')) btn.outerHTML = assistantButton(r, h)
  const send = el.closest('.composer')?.querySelector('[data-a="hub-send"]')
  if (send) send.disabled = !el.value.trim() || !!r.pending
}
function assistantScreen(layout) {
  const p = assistantMac()
  if (!p) return updateSlot + '<div class="welcome">' + line('hub-back', 'arrow-left', tr("К диалогам")) + '</div>'
  const f = assistantProfile(p),
    room = assistantRoom(p),
    h = assistantHistory(p, room)
  const left =
    layout.left || layout.rail
      ? btn('hub-back', 'arrow-left', tr("К диалогу"))
      : btn('left', 'panel-left', tr("Маки"))
  const title = `<header class="topbar hub-top">${left}<div class="chat-info"><b class="title">${tr("Ассистент")}</b><span class="host-caption">${esc(p.name)}</span></div><div class="spacer"></div><div class="hub-summary">${hubSummary(p)}</div>${btn('hub-settings', 'settings', tr("Настройки голоса"), '', 17)}</header>${updateSlot}`
  if (!f)
    return title + '<div class="welcome">' + line('hub-agents', 'plus', tr("Добавить агента")) + '</div>'
  if (p.offline) return title + '<div class="welcome">' + esc(p.name) + ` ${tr("недоступен")}</div>`
  if (assistantState.listening)
    return title + voiceStage(true, room.target ? [room.target.mac, room.target.title].join(' · ') : '')
  const agent =
    (room.model && room.model !== f.label ? displayModel(room.model, f) : f.label) +
    (f.account ? ' · ' + f.account : '')
  const caption = room.target
    ? act(
        'hub-untarget',
        agentIcon(room.target.provider, 14) +
          esc(room.target.mac) +
          ' · ' +
          esc(room.target.title) +
          icon('x', 13),
        'delegate-chip route-chip',
        tr("Убрать адресата"),
      )
    : ''
  const input = `<textarea id="assistant-note" rows="1" autocomplete="off" placeholder="${room.target ? tr("Поручение для чата…") : tr("Спроси или дай поручение…")}" aria-label="${tr("Поручение")}">${textareaText(room.text)}</textarea>
 <div class="compose-tools">${btn('menu:hubTargets', 'at-sign', tr("Выбрать чат"), '', 18)}<div class="spacer"></div>${act('menu:hubProfiles', agentIcon(profileLogo(f), 16) + accountMark(p, f) + '<span>' + esc(agent) + '</span>' + icon('chevron-down', 13), 'model-choice', tr("Агент ассистента · ") + accountLabel(p, f))}
 ${btn('hub-listen', 'audio-lines', tr("Продиктовать поручение"), 'hub-mic', 18)}${assistantButton(room, h)}</div>`
  return (
    title +
    `<div class="transcript assistant-feed">${assistantTimeline(p, room, h)}</div><div class="compose-wrap assistant-entry">${jumpButton()}<div class="composer">${replyBanner(room)}${caption}${input}</div></div>`
  )
}
function updateAssistant() {
  if (!s.assistant) return
  const el = $('.assistant-feed')
  if (!el) return
  const p = assistantMac()
  if (!p || p.offline) return draw()
  const r = assistantRoom(p),
    h = assistantHistory(p, r)
  const saved = savePosition(el)
  const html = assistantTimeline(p, r, h)
  if (
    document.activeElement?.id === 'provider-reply' &&
    h.permission?.id === document.activeElement.dataset.request
  )
    return
  uiTree.patch(el, html)
  uiTree.patch($('.hub-summary'), hubSummary(p))
  syncVisuals()
  updateHubButton($('#assistant-note'))
  restorePosition(el, saved)
  if (s.popup === 'hubTargets' && $('#hub-search')) {
    const list = assistantTargets(p)
    if (JSON.stringify(s.routeList) !== JSON.stringify(list)) {
      s.routeList = list
      const options = $('#hub-search').parentElement.nextElementSibling
      if (options) options.innerHTML = targetOptions(list, $('#hub-search').value)
    }
  }
}
function sampleAssignments(r, text, target, nonce) {
  const p = assistantMac(),
    h = assistantHistory(p, r),
    list = assistantTargets(p)
  const say = (msg) => h.messages.push({ role: 'assistant', text: msg })
  h.messages.push({ role: 'user', text, nonce })
  const q = text.toLowerCase()
  if (!target && /где нужен|жд[еуё]т|статус|что происходит|\b(?:needs? (?:my |an? )?(?:input|reply|answer)|waiting|status|what.s happening)\b/.test(q)) {
    const pending = list.filter((t) => t.status === 'waiting')
    if (!pending.length) return say(tr("Открытых вопросов нет."))
    for (const t of pending)
      h.jobs.push({
        ...t,
        id: randomId(),
        nonce,
        status: 'waiting',
        note: demos.find((m) => m.id === t.chat)?.question,
      })
    return
  }
  const names = list.filter((t) => q.includes(t.mac.toLowerCase()))
  const subset = names.length ? names : list
  const explicit = subset.filter((t) => q.includes(t.title.toLowerCase()))
  const tokens = q.split(/[^\p{L}\d]+/u).filter((w) => w.length >= 4)
  const hits = subset.filter((t) => tokens.some((w) => t.title.toLowerCase().includes(w.slice(0, 5))))
  const matches = target ? [target] : explicit.length ? explicit : hits
  if (!matches.length) return say(tr("Не нашёл чат. Уточни название или выбери его через @."))
  if (matches.length > 1) {
    r.ambiguous = { matches, text }
    return
  }
  const t = matches[0]
  if (
    /^(?:покажи|найди|где|открой|что (?:с|в)|show|find|where|open|what.s (?:in|on))(?:\s|$)/iu.test(q) &&
    !/проверь|запусти|сделай|передай|напиши|отправь|\b(?:check|run|make|ask|write|send)\b/.test(q)
  ) {
    h.jobs.push({ ...t, id: randomId(), nonce, note: t.summary })
    return
  }
  const j = { ...t, id: randomId(), nonce, status: 'working' }
  h.jobs.push(j)
  const c = demos.find((m) => m.id === t.chat)
  if (c) c.messages.push(text)
  setTimeout(() => {
    j.status = 'done'
    j.result = /тест|test/i.test(text) ? tr("Все 18 тестов прошли.") : tr("Проверка завершена. ") + t.summary
    if (!s.live && assistantRoom() === r) updateAssistant()
  }, 3200)
}
async function sendAssistant() {
  const p = assistantMac(),
    r = assistantRoom(p)
  if (!r || !r.text.trim() || r.pending) return
  const model = { ...r, pickerProfile: assistantProfile(p) }
  if (!readyToSend(model)) return
  const draft = r.text,
    text = draft.trim(),
    target = r.target
  const replyTo = r.replyTo
  if (replyTo && !supportsReplies(p)) return
  r.pending = true
  r.ambiguous = null
  const settings = turnSettings(model)
  const key = JSON.stringify([text, r.profile, r.model, settings, target?.host, target?.chat, replyTo?.index])
  const nonce = key === r.retry?.key ? r.retry.nonce : randomId()
  r.retry = { key, nonce }
  const item = s.live && startOutgoing(r, nonce, text)
  r.text = ''
  r.target = null
  try {
    if (s.live) {
      const input = $('#assistant-note')
      if (input) {
        input.value = ''
        growDraft(input)
        if (!small()) input.focus({ preventScroll: true })
      }
      if (target || replyTo) draw()
      else updateAssistant()
      restorePosition($('.assistant-feed'), null)
      presentOutgoing(item)
      const response = await sendWithChoice(p, assistantHistory(p, r), model, {
        type: 'assistant_turn',
        text,
        replyTo: replyReference(assistantHistory(p, r).id, replyTo),
        profile: r.profile,
        model: r.model || undefined,
        ...settings,
        nonce,
        target: target ? { host: target.host, chat: target.chat } : undefined,
      })
      r.retry = null
      if (response?.choose?.length) {
        r.outgoing = r.outgoing.filter((v) => v !== item)
        r.ambiguous = { text, replyTo, matches: response.choose }
      } else item.accepted = true
      void refreshAfterWrite(p)
    } else {
      sampleAssignments(r, text, target, nonce)
      r.retry = null
    }
  } catch (e) {
    if (item?.seen) r.retry = null
    else {
      if (item && r.retry) failOutgoing(r, item, { draft, target })
      toast(e.message)
    }
  } finally {
    r.pending = false
    if (s.assistant && r === assistantRoom()) {
      draw()
      if (!s.live) restorePosition($('.assistant-feed'), null)
    }
  }
}
function receiveAssignment(t) {
  if (!s.assistant) openAssistant()
  const room = assistantRoom()
  if (!room) return
  room.text = [room.text, t.trim()].filter(Boolean).join(' ')
  assistantState.listening = false
  draw()
  $('#assistant-note')?.focus()
}
async function hubAction(k, v, anchor) {
  const p = assistantMac(),
    r = assistantRoom(p)
  if (k === 'hub-back') return leaveAssistant()
  if (!p || !r) return
  const i = Number(v)
  if (k === 'hub-open') {
    openAssistant()
    return
  }
  if (k === 'hub-listen' || k === 'hub-record') {
    if (!s.assistant || s.nav) openAssistant()
    if (edition === 'native') return nativeVoice()
    assistantState.listening = true
    draw()
    return
  }
  if (k === 'hub-settings' || k === 'hub-agents') {
    action('menu:settings')
    return action(k === 'hub-settings' ? 'prefs:voice' : 'prefs:agents')
  }
  if (edition === 'native' && (k === 'hub-cancel' || k === 'hub-transcript'))
    return endDictation(k === 'hub-cancel', 'edit')
  if (k === 'hub-transcript') return receiveAssignment(tr("Где нужен мой ответ?"))
  if (k === 'hub-cancel') {
    assistantState.listening = false
    draw()
    return
  }
  if (k === 'hub-stop') {
    const history = assistantHistory(p, r)
    if (s.live && history.status === 'working') {
      try {
        await rpc(p, { type: 'stop', id: history.id })
        await refreshOne(p)
      } catch (e) {
        toast(e.message)
      }
    }
    return
  }
  if (k === 'hub-send') return sendAssistant()
  if (k === 'hub-sample') {
    const sample = assistantTargets(p).find((t) => t.status === 'done')
    r.text = i
      ? sample
        ? tr("На {0} найди чат «{1}» и проверь тесты", sample.mac, sample.title)
        : tr("Найди последний активный чат")
      : tr("Где нужен мой ответ?")
    if (!i) return sendAssistant()
    draw()
    $('#assistant-note')?.focus()
    return
  }
  if (k === 'hub-address') {
    const [host, chat] = JSON.parse(decodeURIComponent(v))
    const target = assistantTargets(p).find((t) => sameTarget(t, { host, chat }))
    if (!target) return toast(tr("Этот чат больше недоступен"))
    r.target = target
    r.ambiguous = null
  }
  if (k === 'hub-target') {
    r.target = s.routeList?.[i]
    r.ambiguous = null
  }
  if (k === 'hub-untarget') r.target = null
  if (k === 'hub-dismiss') {
    r.ambiguous = null
    draw()
    return
  }
  if (k === 'hub-pick') {
    const target = r.ambiguous?.matches[i]
    if (!target) return
    if (r.text.trim() || r.replyTo) {
      r.target = target
      r.ambiguous = null
      draw()
      $('#assistant-note')?.focus()
      return
    }
    const text = r.ambiguous.text
    r.replyTo = r.ambiguous.replyTo
    r.ambiguous = null
    const h = assistantHistory()
    if (!s.live) h.messages.pop()
    r.text = text
    r.target = target
    return sendAssistant()
  }
  const job = assistantHistory(p, r).jobs?.find((j, n) => (j.id || String(n)) === v)
  if (k === 'hub-visit' && job) {
    const c = chats().find((c) => c.hostId === job.host && localKey(c) === job.chat)
    if (c) {
      switchChat(c.id)
      draw()
    }
    return
  }
  if (['hub-approve', 'hub-decline'].includes(k) && job && s.live) {
    try {
      await rpc(p, { type: 'assistant_decide', job: job.id, approve: k === 'hub-approve' })
      await refreshOne(p)
    } catch (e) {
      toast(e.message)
    }
    return
  }
  s.popup = ''
  draw()
  if (k === 'hub-target' || k === 'hub-address') $('#assistant-note')?.focus({ preventScroll: true })
}
