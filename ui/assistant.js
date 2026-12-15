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
function assistantRoom(p = assistantMac()) {
  if (!p) return
  const f = assistantProfile(p)
  const saved = fromStore(hubProfileKey(p), {})
  const key = p.host + '/' + (f?.id || '')
  if (!assistantState.rooms.has(key))
    assistantState.rooms.set(key, {
      key,
      text: '',
      profile: f?.id,
      model: saved.profile === f?.id ? saved.model || '' : f?.model || '',
      target: null,
    })
  return assistantState.rooms.get(key)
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
function assistantMark(n = 19) {
  return `<svg class="icon assistant-mark" width="${n}" height="${n}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 10v4M7.5 6v12M12 3v18M16.5 7v10M21 10v4"/></svg>`
}
function assistantShortcut() {
  const p = assistantMac()
  if (!p) return ''
  const todo = assistantHistory(p)?.jobs?.filter((j) =>
    ['proposal', 'waiting', 'error'].includes(j.status),
  ).length
  return `<div class="assistant-shortcut${s.assistant && !s.full ? ' active' : ''}">${act('hub-open', assistantMark() + '<span class="grow">Ассистент</span>' + (todo ? badge(todo, 'hub-news') : ''), 'hub-button', 'Ассистент Cove')}${btn('hub-listen', 'mic', 'Продиктовать поручение', '', 15)}</div>`
}
function openAssistant(text = '') {
  const p = assistantMac()
  if (!p) return toast('Основной Mac недоступен')
  if (!s.assistant) {
    assistantState.previous = current()?.id || ''
    rememberThread(current())
  }
  closePanel()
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
  const orbits = Array.from({ length: 34 }, (_, i) => {
    const a = i / 33,
      z = a * Math.PI * 2
    return `<ellipse cx="70" cy="70" rx="${46 + 7 * Math.cos(z * 2)}" ry="${26 + 10 * Math.sin(z)}" stroke="currentColor" stroke-width="1.2" stroke-opacity="${0.25 + 0.64 * (1 - a)}" fill="none" transform="rotate(${240 * a} 70 70)"/>`
  }).join('')
  return `<svg class="assistant-orbit" width="112" height="112" viewBox="0 0 140 140" aria-hidden="true">${orbits}</svg>`
}
function hubTargetButton(t, i, key = 'hub-target') {
  const p = macs().find((p) => p.host === t.host)
  return act(
    key + ':' + i,
    agentIcon(t.provider, 18) +
      `<span class="grow"><b>${esc(t.title)}</b><small>${esc(p?.name || t.mac)}${t.project ? ' · ' + esc(t.project) : ''}</small></span>` +
      icon('chevron-right', 14),
    'line hub-target',
  )
}
const sameTarget = (a, b) => a?.host === b?.host && a?.chat === b?.chat
function targetOptions(list, q) {
  const tokens = q.toLowerCase().trim().split(/\s+/)
  return (
    list
      .map((t, i) =>
        tokens.every((s) => [t.mac, t.title, t.provider].join(' ').toLowerCase().includes(s))
          ? hubTargetButton(t, i)
          : '',
      )
      .join('') || '<p class="mode-note">Нет совпадений</p>'
  )
}
function hubMenu(which) {
  const p = assistantMac(),
    f = assistantProfile(p),
    r = assistantRoom(p)
  if (!p || !f) return ''
  if (which === 'hubTargets') {
    const targets = assistantTargets(p)
    s.routeList = targets
    return `<div class="find">${icon('search', 15)}<input id="hub-search" type="search" autocomplete="off" placeholder="Мак или чат" aria-label="Найти чат"></div><section class="hub-results">${targetOptions(targets, '')}</section>`
  }
  const list = assistantProfiles(p)
  if (which === 'hubModels') {
    const profile = list.find((v) => v.id === s.hubAgent) || f
    const choices = s.live ? profile.models : demoFamilies[profile.account ? 'Claude' : profile.label]
    s.hubModels = [...new Set([profile.model || '', ...(choices || [])])]
    return (
      `<header>${btn('menu:hubProfiles', 'chevron-left', 'Все агенты', '', 15)}<b class="grow">${esc(profile.label)}</b></header>` +
      s.hubModels
        .map((m, i) =>
          act(
            'hub-model:' + i,
            '<span class="grow">' +
              esc(m || 'По умолчанию') +
              '</span>' +
              (r.profile === profile.id && r.model === m ? icon('check', 16) : ''),
            'line',
          ),
        )
        .join('')
    )
  }
  return (
    `<header><b class="grow">Агент ассистента</b>${hint(p.name)}</header>` +
    list
      .map((v, i) =>
        act(
          'hub-profile:' + i,
          agentIcon(v.label, 17) +
            '<span class="grow">' +
            esc(v.label) +
            '</span>' +
            (v.id === f.id ? icon('check', 15) : '') +
            icon('chevron-right', 14),
          'line',
        ),
      )
      .join('')
  )
}
function assistantJob(j, index) {
  index = j.id || String(index)
  const label =
    {
      working: 'Выполняется',
      waiting: 'Ждёт ответа',
      proposal: 'Отправить поручение?',
      queued: 'В очереди',
      done: 'Готово',
      sent: 'Отправлено',
      offline: 'Нет связи',
      error: 'Ошибка',
      stopped: 'Остановлено',
      denied: 'Отменено',
    }[j.status] || 'Выполняется'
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
  const canOpen = chats().some((c) => c.hostId === j.host && localKey(c) === j.chat)
  const lead = canOpen
    ? act(
        'hub-visit:' + index,
        target + icon('arrow-up-right', 14),
        'route-head',
        'Открыть исходный чат · ' + j.title,
      )
    : '<div class="route-head">' + target + '</div>'
  const actions =
    j.status === 'proposal'
      ? `<aside>${act('hub-decline:' + index, 'Отменить', 'cancel-agent')}${act('hub-approve:' + index, 'Отправить', 'save-agent')}</aside>`
      : ''
  const note = j.status === 'proposal' ? j.prompt : j.result || j.note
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
        provider: f?.label || 'Ассистент',
        live: true,
        hostId: p.host,
        hostLabel: p.name,
        permission: h.permission,
      }
    : null
}
function assistantTimeline(p, r, h) {
  const jobs = h.jobs || [],
    shown = new Set()
  let content = ''
  for (const m of h.messages || []) {
    if (!m.text) continue
    content +=
      m.role === 'assistant'
        ? agentText(m.text)
        : `<div class="${m.role === 'user' ? 'bubble' : 'agent-text'}">${esc(m.text)}</div>`
    if (m.role === 'user' && m.nonce)
      jobs.forEach((v, i) => {
        if (v.nonce === m.nonce) {
          shown.add(i)
          content += assistantJob(v, i)
        }
      })
  }
  jobs.forEach((j, i) => {
    if (!shown.has(i)) content += assistantJob(j, i)
  })
  if (r.ambiguous)
    content +=
      (s.live ? '<div class="bubble">' + esc(r.ambiguous.text) + '</div>' : '') +
      `<section class="hub-choices"><header><b>Какой чат выбрать?</b>${btn('hub-dismiss', 'x', 'Отменить поручение', '', 16)}</header>${r.ambiguous.matches.map((t, i) => hubTargetButton(t, i, 'hub-pick')).join('')}</section>`
  if (h.permission) content += permissionCard(assistantPermission())
  else if (h.status === 'working' || r.pending)
    content += '<div class="working-note">' + mark(1) + 'Работаю</div>'
  if (!content) {
    const target = assistantTargets(p).find((t) => t.status === 'done')
    const ex = target
      ? 'На ' + target.mac + ' найди чат «' + target.title + '» и проверь тесты'
      : 'Найди последний активный чат'
    r.example = ex
    return `<div class="assistant-empty">${hubIcon()}<h1>Что поручить?</h1><div>${act('hub-sample:0', icon('circle-help', 15) + 'Где нужен мой ответ?', 'hub-sample')}${act('hub-sample:1', icon('arrow-up-right', 15) + esc(ex), 'hub-sample')}</div></div>`
  }
  return '<div class="thread hub-thread">' + content + '</div>'
}
function assistantButton(r, h) {
  if (h.status === 'working' && !r.text.trim())
    return btn('hub-stop', 'square', 'Остановить ответ ассистента', 'send', 16)
  return btn('hub-send', 'arrow-up', 'Отправить', 'send', 18)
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
  if (!p) return '<div class="welcome">' + line('hub-back', 'arrow-left', 'К диалогам') + '</div>'
  const f = assistantProfile(p),
    room = assistantRoom(p),
    h = assistantHistory(p, room)
  const left =
    layout.left || layout.rail
      ? btn('hub-back', 'arrow-left', 'К диалогу')
      : btn('left', 'panel-left', 'Маки')
  const title = `<header class="topbar hub-top">${left}<div class="chat-info"><b class="title">Ассистент</b><span class="host-caption">${esc(p.name)}</span></div><div class="spacer"></div>${btn('hub-settings', 'settings', 'Настройки голоса', '', 17)}</header>`
  if (!f)
    return title + '<div class="welcome">' + line('hub-agents', 'plus', 'Добавить агента') + '</div>'
  if (p.offline) return title + '<div class="welcome">' + esc(p.name) + ' недоступен</div>'
  const agent =
    (room.model && room.model !== f.label ? room.model : f.label) + (f.account ? ' · ' + f.account : '')
  const caption = room.target
    ? act(
        'hub-untarget',
        agentIcon(room.target.provider, 14) +
          esc(room.target.mac) +
          ' · ' +
          esc(room.target.title) +
          icon('x', 13),
        'delegate-chip route-chip',
        'Убрать адресата',
      )
    : ''
  const input = assistantState.listening
    ? `<div class="listen">${btn('hub-cancel', 'x', 'Отменить диктовку')}${wave(54, true)}${btn('hub-transcript', 'check', edition === 'native' ? 'Завершить диктовку' : 'Вставить пример', 'send')}</div>`
    : `<textarea id="assistant-note" rows="1" autocomplete="off" placeholder="Поручение для ассистента…" aria-label="Поручение">${esc(room.text)}</textarea>
 <div class="compose-tools">${btn('menu:hubTargets', 'at-sign', 'Выбрать чат', '', 18)}<div class="spacer"></div>${act('menu:hubProfiles', agentIcon(f.label, 16) + '<span>' + esc(agent) + '</span>' + icon('chevron-down', 13), 'model-choice', 'Агент ассистента · ' + f.label)}
 ${btn('hub-listen', 'mic', 'Продиктовать поручение', '', 18)}${assistantButton(room, h)}</div>`
  return (
    title +
    `<div class="transcript assistant-feed">${assistantTimeline(p, room, h)}</div><div class="compose-wrap assistant-entry"><div class="composer">${caption}${input}</div></div>`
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
  const stick = el.scrollHeight - el.scrollTop - el.clientHeight < 70
  const html = assistantTimeline(p, r, h)
  if (
    document.activeElement?.id === 'provider-reply' &&
    h.permission?.id === document.activeElement.dataset.request
  )
    return
  if (el.lastTimeline !== html) {
    el.innerHTML = html
    el.lastTimeline = html
  }
  updateHubButton($('#assistant-note'))
  if (stick) el.scrollTop = el.scrollHeight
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
  if (!target && /где нужен|жд[еуё]т|статус|что происходит/.test(q)) {
    const pending = list.filter((t) => t.status === 'waiting')
    if (!pending.length) return say('Открытых вопросов нет.')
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
  if (!matches.length) return say('Не нашёл чат. Уточни название или выбери его через @.')
  if (matches.length > 1) {
    r.ambiguous = { matches, text }
    return
  }
  const t = matches[0]
  if (
    /^(?:покажи|найди|где|открой|что (?:с|в))(?:\s|$)/iu.test(q) &&
    !/проверь|запусти|сделай|передай|напиши|отправь/.test(q)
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
    j.result = /тест/i.test(text) ? 'Все 18 тестов прошли.' : 'Проверка завершена. ' + t.summary
    if (!s.live && assistantRoom() === r) updateAssistant()
  }, 3200)
}
async function sendAssistant() {
  const p = assistantMac(),
    r = assistantRoom(p)
  if (!r || !r.text.trim() || r.pending) return
  const text = r.text.trim(),
    target = r.target
  r.pending = true
  r.ambiguous = null
  const key = JSON.stringify([text, r.model, target?.host, target?.chat])
  const nonce = key === r.retry?.key ? r.retry.nonce : randomId()
  r.retry = { key, nonce }
  try {
    if (s.live) {
      updateAssistant()
      const response = await rpc(p, {
        type: 'assistant_turn',
        text,
        profile: r.profile,
        model: r.model || undefined,
        nonce,
        target: target ? { host: target.host, chat: target.chat } : undefined,
      })
      if (response?.choose?.length) r.ambiguous = { text, matches: response.choose }
      if (p.loading) await p.loading
      await refreshOne(p)
    } else sampleAssignments(r, text, target, nonce)
    if (r.text.trim() === text) {
      r.text = ''
      r.target = null
    }
    r.retry = null
  } catch (e) {
    toast(e.message)
  } finally {
    r.pending = false
    if (s.assistant && r === assistantRoom()) {
      draw()
      const el = $('.assistant-feed')
      if (el) el.scrollTop = el.scrollHeight
      if (!small()) $('#assistant-note')?.focus({ preventScroll: true })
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
  if (k === 'hub-listen') {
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
    return endDictation(k === 'hub-cancel')
  if (k === 'hub-transcript') return receiveAssignment(r.example || 'Где нужен мой ответ?')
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
    r.text = i ? r.example : 'Где нужен мой ответ?'
    if (!i) return sendAssistant()
    draw()
    $('#assistant-note')?.focus()
    return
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
    if (r.text.trim()) {
      r.target = target
      r.ambiguous = null
      draw()
      $('#assistant-note')?.focus()
      return
    }
    const text = r.ambiguous.text
    r.ambiguous = null
    const h = assistantHistory()
    if (!s.live) h.messages.pop()
    r.text = text
    r.target = target
    return sendAssistant()
  }
  if (k === 'hub-profile') {
    const f = assistantProfiles(p)[i]
    if (!f) return
    s.hubAgent = f.id
    s.popup = 'hubModels'
    overlay()
    return
  }
  if (k === 'hub-model') {
    const f = assistantProfiles(p).find((v) => v.id === s.hubAgent)
    if (!f) return
    const model = s.hubModels?.[i] || ''
    remember(hubProfileKey(p), { profile: f.id, model })
    const next = assistantRoom(p)
    next.model = model
    if (next !== r && r.text && !next.text) {
      next.text = r.text
      next.target = r.target
      r.text = ''
      r.target = null
    }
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
  if (k === 'hub-target') $('#assistant-note')?.focus()
}
