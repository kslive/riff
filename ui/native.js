// Privileged surface. The UI never sees host access tokens or account credentials.
const linkState = {
  serial: 0,
  pending: new Map(),
  peers: [],
  runs: [],
  nearby: [],
  sessions: new Map(),
  devices: [],
  current: null,
}
const ls = linkState
const peer = () => macs().find((m) => m.host === s.deviceHost) || hostOf(current())
const nativeTicket = $('meta[name="cove-native"]')?.content
$('meta[name="cove-native"]')?.remove()
const android = () => !!window.CoveAndroid && !!nativeTicket
const desktop = () => !!window.webkit?.messageHandlers?.cove
function bridge(cmd) {
  return new Promise((ok, fail) => {
    const id = ++ls.serial
    const timeout = setTimeout(() => {
      ls.pending.delete(id)
      fail(new Error('Нет ответа от хоста'))
    }, 22000)
    ls.pending.set(id, { ok, fail, timeout })
    const message = JSON.stringify(cmd)
    if (android()) window.CoveAndroid.send(nativeTicket, id, message)
    else if (desktop()) window.webkit.messageHandlers.cove.postMessage({ id, message })
    else {
      clearTimeout(timeout)
      ls.pending.delete(id)
      fail(new Error('Требуется приложение Cove'))
    }
  })
}
window.coveReply = (id, raw) => {
  const cb = ls.pending.get(id)
  if (!cb) return
  clearTimeout(cb.timeout)
  ls.pending.delete(id)
  try {
    const r = JSON.parse(raw)
    if (r.error) cb.fail(new Error(r.error))
    else cb.ok(r.data)
  } catch (e) {
    cb.fail(e)
  }
}
function initNative() {
  document.body.classList.toggle('android-mode', android())
  setInterval(() => {
    if (!document.hidden && s.live && ls.peers.length) refreshAll()
  }, 3000)
  if (edition === 'native') {
    discover()
    setInterval(() => {
      if (
        !document.hidden &&
        s.live &&
        (!ls.peers.length || s.popup === 'pair' || s.popup === 'connections')
      )
        discover()
    }, 3200)
  }
}
function enterNative() {
  s.live = true
  s.nav = false
  s.terminal = null
  s.id = ls.runs[0]?.id || ''
  s.hostId = ls.peers[0]?.host || ''
  closePanel()
  draw()
}
function nativeGo(page) {
  if (page === 'pair') action('pair')
}
function toggleDemo() {
  if (s.live) {
    variant('studio')
    draw()
  } else enterNative()
}
function nativeVoice() {
  if (android()) window.CoveAndroid.voice(nativeTicket)
  else toast('Используй системную диктовку macOS в поле ввода')
}
window.coveVoice = (t) => {
  const key = t
    .toLowerCase()
    .trim()
    .replace(/[.!?]+$/, '')
  const p = macs().find((m) => key.includes(m.name.toLowerCase()))
  if (p) {
    s.hostId = p.host
    s.terminal = null
    s.id = chats().find((c) => c.hostId === p.host)?.id || ''
  }
  if (/^(открой |покажи )?(лимиты|баланс|остаток)/.test(key)) return action('usage')
  if (/^(открой |покажи )?(задачи|таски|доску)/.test(key)) return action('toggle:tasks')
  if (/^(открой |покажи )?(прогресс|вопросы)/.test(key)) return action('toggle:progress')
  if (/^(открой |покажи )?(симулятор|экран|майнес|myness)/.test(key)) return action('toggle:myness')
  if (/^(открой |покажи )?(все )?маки/.test(key)) return action('menu:connections')
  if (/^((открой |покажи )?терминал|запусти агента)/.test(key)) return action('create')
  const c = current()
  if (c && !s.terminal && (!c.live || c.agentChat || c.status === 0)) {
    closePanel()
    c.draft += (c.draft ? ' ' : '') + t
    draw()
    $('#draft')?.focus()
    return
  }
  toast('Скажи «покажи задачи», «открой терминал» или «покажи симуляторы»')
}
function nearbyList() {
  if (!s.live || !ls.nearby.length) return ''
  return (
    '<p>Рядом в сети</p>' +
    ls.nearby.map((v, i) => line('nearby:' + i, 'monitor', v.name, icon('qr-code', 16))).join('')
  )
}
async function discover() {
  if (edition !== 'native') return
  try {
    const found = await bridge({ op: 'peers' })
    if (Array.isArray(found)) {
      ls.nearby = found
      if ($('#nearby')) $('#nearby').innerHTML = nearbyList()
    }
  } catch {}
}
function describeMac(n) {
  const name = ls.nearby[n]?.name
  action('pair')
  toast('Покажи QR-код на ' + name + ' и подтверди привязку')
}
function noMac() {
  return `<div class="blank">${icon('monitor', 28)}<b>Нет подключённых Маков</b>${line('pair', 'qr-code', 'Подключить Mac')}</div>`
}
function welcome() {
  const p = hostOf()
  if (p)
    return `<div class="welcome"><div class="connect-card">${macGlyph(p, 54)}<h2>${esc(p.name)}</h2><p>${p.offline ? 'Потеряна связь. Проверь Mac и сеть.' : p.profiles.length ? 'Запусти агента или открой терминал.' : 'Когда агент начнёт работу, здесь появятся его задачи.'}</p>
 ${p.profiles.length ? act('create', 'Новая сессия' + icon('plus', 17), 'cta primary') : ''}
 ${act('toggle:tasks', toolMark('tasks') + 'Задачи', 'cta flat')}
 ${act('toggle:myness', toolMark('myness') + 'Myness', 'cta flat')}</div></div>`
  return `<div class="welcome"><section class="connect-card"><span class="logo"></span><h2>Подключить Mac</h2>
 <p>Открой Cove на Маке. Устройства должны быть в одной сети Wi-Fi или в Tailscale.</p>
 ${desktop() ? act('host', icon('qr-code') + 'Показать QR этого Мака', 'cta primary') : act('pair', icon('qr-code') + 'Подключиться по QR', 'cta primary')}
 ${act('pair', icon('link-2') + 'Ввести код приглашения', 'cta flat')}
 <div id="nearby">${nearbyList()}</div>
 ${act('demo', 'Посмотреть пример' + icon('arrow-up-right', 14), 'try-demo')}</section></div>`
}
function pairing() {
  if (edition !== 'native')
    return '<p>На телефоне здесь открывается камера. В браузере доступен пример без подключения.</p>'
  return `<section class="pair">
 <p>Создай приглашение на другом Маке и отсканируй QR или введи одноразовый код.</p>
 ${android() ? act('scan', icon('qr-code', 20) + 'Сканировать QR', 'cta primary') : ''}
 ${desktop() ? act('host', icon('monitor', 19) + 'Показать QR этого Мака', 'cta primary') : ''}
 <label for="join-code">Код приглашения</label><input id="join-code" type="password" placeholder="cove1/…" aria-label="Код приглашения" autocomplete="off" spellcheck="false">
 ${act('join', 'Подключиться' + icon('arrow-right', 16), 'cta flat')}
 <p id="join-help" role="status">Код действует 3 минуты. Соединения хранятся до выхода из процесса.</p>
 <div id="nearby">${nearbyList()}</div></section>`
}
window.coveScan = (code) => {
  if (!$('#join-code')) return
  $('#join-code').value = code
  $('#join-help').textContent = 'QR распознан. Подключайся только к своему Маку.'
}
async function pairHost() {
  const b = $('[data-a="join"]'),
    code = $('#join-code')?.value.trim()
  if (!code?.startsWith('cove1/')) return toast('Вставь код приглашения Cove')
  b.disabled = true
  b.textContent = 'Подключаюсь…'
  try {
    const entry = await bridge({ op: 'join', code })
    if (!Array.isArray(entry.profiles) || !entry.host || typeof entry.name !== 'string')
      throw new Error('Несовместимый хост')
    ls.peers = ls.peers.filter((x) => x.host !== entry.host)
    ls.peers.push(entry)
    s.live = true
    s.terminal = null
    s.id = ''
    s.hostId = entry.host
    s.nav = false
    closePanel()
    await refreshOne(entry)
    const first = ls.runs.find((a) => a.hostId === entry.host)
    if (first) {
      switchChat(first.id)
      if (!compact()) openPanel('progress')
    }
    draw()
  } catch (e) {
    b.disabled = false
    b.textContent = 'Ещё раз'
    toast('Проверь код и сеть · ' + e.message)
  }
}
async function disconnect(p) {
  if (ls.forget?.id !== p.host || Date.now() - ls.forget.at > 4500) {
    ls.forget = { id: p.host, at: Date.now() }
    return toast('Завершатся все процессы подключения. Нажми ещё раз, чтобы отключить.')
  }
  ls.forget = null
  try {
    await rpc(p, { type: 'forget' })
    await bridge({ op: 'forget', host: p.host })
    ls.peers = ls.peers.filter((m) => m !== p)
    for (const [k, t] of ls.sessions)
      if (t.p === p) {
        t.closed = true
        t.view?.dispose()
        ls.sessions.delete(k)
      }
    rebuildRuns()
    enterNative()
  } catch {
    toast('Нет подтверждения. Для отзыва останови хост.')
  }
}
function rebuildRuns() {
  const old = new Map(ls.runs.map((r) => [r.id, r]))
  const rows = ls.peers.flatMap((p) => liveChats(p, old))
  const drafts = ls.runs.filter(
    (r) => r.local && ls.peers.some((p) => r.hostId === p.host) && !rows.some((a) => a.id === r.id),
  )
  ls.runs = drafts.concat(rows)
}
async function refreshOne(p) {
  if (p.loading) return p.loading
  const update = async () => {
    let changed = false
    try {
      const fresh = await rpc(p, { type: 'snapshot' })
      changed = JSON.stringify(fresh) !== JSON.stringify(p.snapshot) || p.offline
      p.snapshot = fresh
      p.offline = false
    } catch {
      changed = !p.offline
      p.offline = true
    }
    if (!changed || !ls.peers.includes(p)) {
      if (s.live) loadBody(current())
      return
    }
    rebuildRuns()
    if (!s.live) return
    if (!s.terminal && !current() && !s.popup)
      s.id = ls.runs.find((r) => r.hostId === s.hostId)?.id || ls.runs[0]?.id || ''
    if (
      (!s.popup || s.popup === 'usage') &&
      !s.preview &&
      document.activeElement?.id !== 'draft' &&
      !s.terminal
    )
      draw()
    else {
      if ($('.real-thread') && current()?.agentChat)
        $('.real-thread').innerHTML = typedMessages(current())
      loadBody(current())
      sendState()
      if ($('#tree')) $('#tree').innerHTML = macs().map(macList).join('')
    }
  }
  p.loading = update().finally(() => {
    p.loading = null
  })
  return p.loading
}
function refreshAll() {
  return Promise.all(ls.peers.map(refreshOne))
}
function liveResult(c) {
  return `<p>${esc(c.title)}</p>${c.status === 0 ? act('question', icon('circle-help', 16) + esc(c.question) + icon('chevron-right', 16), 'question-link') : ''}
 ${c.answer ? `<div class="bubble">${esc(c.answer)}</div>` : ''}
 ${c.view === 'myness' ? line('toggle:myness', 'smartphone', 'Открыть Myness') : ''}
 ${line('toggle:progress', 'gauge', 'Прогресс', hint(c.step + ' / ' + c.total))}`
}
async function liveAnswer(c, answer) {
  const p = ls.peers.find((m) => m.host === c.hostId)
  if (!p || p.offline) throw Error('Мак не в сети')
  await rpc(p, { type: 'answer', id: c.remote, rev: c.rev, answer })
  if (p.loading) await p.loading
  await refreshOne(p)
  if (c.id === s.id && $('#draft')) draw()
  toast('Ответ сохранён на ' + p.name)
}
function syncMyness() {
  const p = peer()
  if (!p) return
  if (s.preview) return frame()
  const root = $('#devices')
  if (!root) return
  ls.devices = []
  if (!p.devices) {
    root.innerHTML = '<small>На этом Маке доступ к устройствам отключён.</small>'
    return
  }
  rpc(p, { type: 'devices' })
    .then((list) => {
      if (!root.isConnected || p !== peer()) return
      ls.devices = list
      root.innerHTML =
        list
          .map((d, i) => deviceRow(d.name, d.control ? 'Управление' : 'Просмотр', 'smartphone', i))
          .join('') || '<small>Нет активных устройств</small>'
    })
    .catch(() => {
      if (root.isConnected) root.textContent = 'Не удалось получить устройства с этого Мака.'
    })
}
async function frame(tap) {
  const img = $('#frame'),
    p = peer(),
    d = ls.activeDevice,
    loading = $('#loading')
  if (!img || img.dataset.busy) return
  img.dataset.busy = '1'
  try {
    if (tap) {
      await rpc(p, { type: 'tap', device: d.id, ...tap })
      await new Promise((r) => setTimeout(r, 190))
    }
    const picture = await rpc(p, { type: 'frame', device: d.id })
    if (!img.isConnected) return
    const { w, h, png } = picture
    img.src = 'data:image/png;base64,' + png
    img.hidden = false
    loading.hidden = true
    if (d.control)
      img.onclick = (e) => {
        const rect = img.getBoundingClientRect()
        const x = Math.floor(((e.clientX - rect.left) * w) / rect.width),
          y = Math.floor(((e.clientY - rect.top) * h) / rect.height)
        if (x >= 0 && y >= 0 && x < w && y < h) frame({ x, y, w, h })
      }
  } catch (e) {
    toast(e.message)
    loading.textContent = 'Обнови экран'
    img.hidden = true
    loading.hidden = false
  } finally {
    delete img.dataset.busy
  }
}
function rpc(p, request) {
  return bridge({ op: 'call', host: p.host, request })
}
function randomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
}
function startAgent(p, profile) {
  const remote = 'chat-' + randomId()
  const draft = {
    id: p.host + '.' + remote,
    remote,
    hostId: p.host,
    hostLabel: p.name,
    profile: profile.id,
    title: 'Новый чат',
    provider: profile.label,
    model: profile.model,
    agentChat: true,
    live: true,
    local: true,
    project: p.project || '',
    status: 3,
    rev: 0,
    turnRev: 0,
    account: 0,
    updated: Date.now(),
    began: Date.now(),
    options: [],
    draft: '',
    messages: [],
  }
  ls.runs.unshift(draft)
  switchChat(draft.id)
  closePanel()
  draw()
  $('#draft')?.focus()
}
function liveChats(p, previous) {
  const reports = new Map((p.snapshot?.runs || []).map((r) => [r.id, r]))
  const threads = p.snapshot?.chats || []
  const rows = threads.concat([...reports.values()].filter((r) => !threads.some((q) => q.id === r.id)))
  return rows.map((t) => {
    const r = reports.get(t.id),
      id = p.host + '.' + t.id,
      old = previous.get(id),
      time = Date.now(),
      hasProfile = !!t.profile
    const changed = old?.rev !== (r?.rev || 0)
    const askedAt = r?.asked || r?.updated || (changed ? time : old?.asked || time)
    return {
      id,
      remote: t.id,
      hostId: p.host,
      hostLabel: p.name,
      live: true,
      title: t.title,
      project: t.project || '',
      branch: t.branch || '',
      provider: t.agent || 'Cove',
      account: 0,
      model: t.model || '',
      agentChat: hasProfile,
      profile: t.profile,
      parent: t.parent,
      queued: t.queued || 0,
      turnRev: hasProfile ? t.rev : 0,
      loaded: old?.loaded,
      hasProgress: !!r,
      rev: r?.rev || 0,
      progressTitle: r?.title,
      progressStatus: r?.status === 'done' ? 3 : r?.status === 'waiting' ? 0 : 1,
      qid: 'Q' + (r?.qid || 1),
      status: r?.status === 'waiting' ? 0 : t.status === 'done' ? 3 : t.status === 'error' ? 2 : 1,
      note: r?.note || '',
      began: t.started || r?.started || old?.began || time,
      updated: Math.max(t.updated || 0, r?.updated || 0) || (changed ? time : old?.updated || time),
      asked: askedAt,
      question: r?.question,
      options: r?.options || [],
      answer: r?.answer,
      view: r?.view,
      total: r?.total,
      step: r?.step,
      events: r?.events,
      draft: hasProfile || !changed ? old?.draft || '' : '',
      messages: old?.messages || [],
    }
  })
}
function typedMessages(c) {
  if (c.local)
    return `<div class="new-agent">${agentIcon(c.provider, 36)}<h2>${esc(c.provider)}</h2><p>${esc(c.hostLabel)}${c.project ? ' · ' + esc(c.project) : ''}</p></div>`
  const content = c.messages
    .map((m) => {
      if (m.role === 'user') return `<div class="bubble">${esc(m.text)}</div>`
      if (m.role === 'assistant')
        return `<div class="agent-byline">${agentIcon(c.provider)}<b>${esc(c.provider)}</b></div><div class="agent-text">${esc(m.text)}</div>`
      return `<div class="action-note">${icon(m.role === 'tool' ? 'terminal' : 'info', 15)}${esc(m.text)}</div>`
    })
    .join('')
  return (
    content +
    (c.status === 0
      ? act(
          'question',
          icon('circle-help', 15) + esc(c.question) + icon('chevron-right', 15),
          'question-link',
        )
      : c.status === 1
        ? `<div class="working-note">${mark(1)} В работе ${c.queued ? hint('В очереди ' + c.queued) : ''}<div class="spacer"></div>${btn('agent-stop', 'circle-stop', 'Остановить', '', 18)}</div>`
        : '')
  )
}
function realConversation(c) {
  return `<div class="transcript"><div class="thread real-thread">${typedMessages(c)}</div></div>${composer(c)}`
}
async function loadBody(c) {
  if (!s.live || !c?.agentChat || c.local || c.loaded === c.turnRev) return
  const p = ls.peers.find((p) => p.host === c.hostId)
  if (!p || p.pendingBody === c.id || p.offline) return
  p.pendingBody = c.id
  try {
    const r = await rpc(p, { type: 'chat', id: c.remote })
    const active = ls.runs.find((a) => a.id === c.id)
    if (!active) return
    if (r.session.rev < active.turnRev) return
    active.messages = r.messages
    active.loaded = active.turnRev = r.session.rev
    if (active.progressStatus !== 0)
      active.status = r.session.status === 'done' ? 3 : r.session.status === 'error' ? 2 : 1
    active.queued = r.session.queued || 0
    if (current() === active && $('.real-thread')) {
      const view = $('.transcript'),
        stick = view.scrollHeight <= view.offsetHeight + view.scrollTop + 100 || !c.loaded
      $('.real-thread').innerHTML = typedMessages(active)
      if (stick) view.scrollTop = view.scrollHeight
    }
  } catch {
    if (current()?.id === c.id) toast('Не удалось получить историю с Мака')
  } finally {
    if (p.pendingBody === c.id) p.pendingBody = null
  }
}
async function sendTurn(c) {
  const p = ls.peers.find((p) => p.host === c.hostId)
  if (!p || p.offline) return toast('Мак не в сети')
  if (c.submitting) return
  const text = c.draft.trim()
  const nonce = c.retry?.text === text ? c.retry.nonce : randomId()
  c.submitting = true
  c.retry = { text, nonce }
  try {
    await rpc(p, { type: 'turn', id: c.remote, profile: c.profile, nonce, text })
    const active = ls.runs.find((a) => a.id === c.id)
    if (active?.draft.trim() === text) {
      active.draft = ''
      if (s.id === c.id && $('#draft')) $('#draft').value = ''
    }
    if (p.loading) await p.loading
    await refreshOne(p)
    if (s.id === c.id) {
      draw()
      $('#draft')?.focus()
      await loadBody(current())
      if ($('.transcript')) $('.transcript').scrollTop = 1e7
    }
  } catch (e) {
    toast('Ход не подтверждён · ' + e.message)
  } finally {
    c.submitting = false
  }
}
async function stopAgent(c) {
  if (!c?.agentChat) return
  try {
    await rpc(hostOf(c), { type: 'stop', id: c.remote })
    await refreshOne(hostOf(c))
    toast('Запрошена остановка')
  } catch (e) {
    toast(e.message)
  }
}
