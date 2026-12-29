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
const peer = () => macs().find((p) => p.host === (current()?.hostId || s.terminal?.p.host || s.hostId))
const nativeTicket = $('meta[name="cove-native"]')?.content
$('meta[name="cove-native"]')?.remove()
const android = () => !!window.CoveAndroid && !!nativeTicket
const desktop = () => !!window.webkit?.messageHandlers?.host
const appleClient = () => !!window.webkit?.messageHandlers?.cove
function bridge(cmd) {
  return new Promise((ok, fail) => {
    const id = ++ls.serial
    const timeout = setTimeout(
      () => {
        ls.pending.delete(id)
        fail(new Error(tr("Нет ответа от хоста")))
      },
      cmd.op?.startsWith('ota_') ? 360000 : cmd.op === 'voice_start' ? 200000 : 22000,
    )
    ls.pending.set(id, { ok, fail, timeout })
    const message = JSON.stringify(cmd)
    if (android()) window.CoveAndroid.send(nativeTicket, id, message)
    else if (appleClient()) window.webkit.messageHandlers.cove.postMessage({ id, message })
    else {
      clearTimeout(timeout)
      ls.pending.delete(id)
      fail(new Error(tr("Требуется приложение Riff")))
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
    if (r.error) cb.fail(new Error(hostLabel(r.error), { cause: r.error }))
    else cb.ok(r.data)
  } catch (e) {
    cb.fail(e)
  }
}
let windowActive = true
function initNative() {
  document.body.classList.toggle('android-mode', android())
  document.body.classList.toggle('mac-mode', desktop())
  // Keep the Android shell at device width, including after a resize on a foldable.
  if (android()) $('meta[name="viewport"]').content += ', minimum-scale=1, maximum-scale=1'
  if (desktop() || edition === 'design') {
    s.leftSize = fromStore('left', 224)
    s.rightSize = fromStore('right', 312)
  }
  if (desktop()) {
    document.addEventListener('mousedown', (e) => {
      if (
        !e.isTrusted ||
        e.button !== 0 ||
        e.clientY > 44 ||
        e.target.closest('button,input,textarea,select,a,[data-a],[data-drag],.menu,.work-tabs')
      )
        return
      if (
        e.target.closest(
          '.sidebar-top,.topbar,.panel-top,.intro,.restoring,.preferences,.assistant-top',
        )
      ) {
        e.preventDefault()
        window.webkit?.messageHandlers?.chrome?.postMessage(e.detail === 2 ? 'zoom' : 'drag')
      }
    })
  }
  const refreshVisible = () => {
    if (!document.hidden && s.live && ls.peers.length) refreshAll()
  }
  window.addEventListener('online', refreshVisible)
  // Snapshots keep all hosts in sync. The foreground stream follows the
  // visible turn separately, so a background window needs neither fast loop.
  let poll
  const queuePoll = () => {
    clearTimeout(poll)
    if (!document.hidden)
      poll = setTimeout(() => {
        refreshVisible()
        queuePoll()
      }, windowActive ? 950 : 6000)
  }
  document.addEventListener('visibilitychange', queuePoll)
  document.addEventListener('visibilitychange', scheduleResultRead)
  queuePoll()
  if (desktop()) {
    let rest
    const motion = () => {
      clearTimeout(rest)
      const quiet = !windowActive || document.hidden
      document.documentElement.classList.toggle('riff-background', quiet)
      document.documentElement.classList.toggle('riff-rest', quiet)
      if (!quiet) rest = setTimeout(() => document.documentElement.classList.add('riff-rest'), 10000)
    }
    window.riffKeyWindow = (active) => {
      if (windowActive === active) return
      windowActive = active
      motion()
      queuePoll()
      if (active) {
        scheduleResultRead()
        refreshVisible()
        scheduleStream()
      }
    }
    for (const event of ['pointerdown', 'keydown', 'visibilitychange'])
      document.addEventListener(event, motion)
    motion()
  }
  if (edition === 'native') {
    ls.starting = true
    watchUpdates()
    discover()
    if (!desktop()) restoreMacs()
    const checkNearby = () => {
      if (s.live && (!ls.peers.length || s.popup === 'pair' || s.popup === 'connections')) discover()
    }
    // Bonjour replies arrive after the initial, non-blocking bridge call.
    if (desktop() || android()) {
      setTimeout(checkNearby, 240)
      setTimeout(checkNearby, 960)
    }
    setInterval(() => {
      if (!document.hidden) checkNearby()
    }, 3200)
  }
}
function enterNative() {
  s.assistant = false
  s.live = true
  s.nav = false
  s.terminal = null
  const recent = fromStore('recent', {})
  const chat =
    ls.runs.find((c) => c.id === recent.chat && c.hostId === recent.host) ||
    ls.runs.find((c) => !c.parent)
  s.id = chat?.id || ''
  s.enterChat = s.id
  s.hostId =
    chat?.hostId || ls.peers.find((p) => p.host === recent.host)?.host || ls.peers[0]?.host || ''
  closePanel()
  draw()
}
function nativeGo(page) {
  if (page === 'pair') action('pair')
}
const localSpeech = () => desktop() || android()
let recording = null
function endDictation(cancel, mode = 'draft') {
  if (!recording) return
  if (cancel) recording.discard = true
  if (recording.ending && !cancel) {
    if (mode !== 'send') recording.ending = 'draft'
    return
  }
  recording.ending = mode
  if (localSpeech()) bridge({ op: cancel ? 'voice_cancel' : 'voice_finish' }).catch(() => {})
}
// Only send to the room for which the mic was opened. Permission and question
// inputs always keep their explicit submit action.
function voiceDestination() {
  const c = current()
  if (s.assistant) {
    const room = assistantRoom()
    if (!room || room.pending) return null
    return JSON.stringify([room.key, room.target?.host, room.target?.chat, room.replyTo?.index, room.text || ''])
  }
  if (!c || (c.live && !c.agentChat) || c.submitting || readingFiles(c) || c.permission?.question)
    return null
  return JSON.stringify([c.hostId, c.id, c.replyTo?.index, c.draft || '', (c.files || []).map((f) => f.name)])
}
async function nativeVoice(request = null) {
  if (localSpeech() && recording) return
  const source = {
    request,
    chat: current()?.id,
    room: s.assistant ? assistantRoom()?.key : '',
    assistant: s.assistant,
    destination: !request && voiceAutoSend() ? voiceDestination() : null,
    draft: (s.assistant ? assistantRoom()?.text : current()?.draft) || '',
  }
  recording = source
  if (!localSpeech()) {
    recording = null
    return
  }
  if (!request) {
    if (s.assistant) assistantState.listening = true
    else s.voice = true
  }
  draw()
  try {
    const result = bridge({ op: 'voice_start', lang: voiceLanguage() })
    source.id = ls.serial
    const t = await result
    if (recording === source) window.coveVoice(t || '')
  } catch (e) {
    if (recording === source) {
      window.coveVoice('')
      toast(e.message)
    }
  }
}
window.coveVoice = (t) => {
  let auto = false
  if (recording) {
    const from = recording
    recording = null
    auto = from.ending === 'send' && from.destination && from.destination === voiceDestination() &&
      windowActive && !document.hidden && !s.prefs && !s.nav &&
      (from.assistant ? assistantState.listening : s.voice) && !!$('[data-voice]')?.getClientRects().length
    if (localSpeech()) {
      s.voice = false
      assistantState.listening = false
      draw()
    }
    if (!t.trim() || from.discard) return
    if (from.request) {
      const input = $('#provider-reply')
      if (input?.dataset.request === from.request) {
        input.value = [input.value, t.trim()].filter(Boolean).join(' ')
        providerDrafts.set(from.request, input.value)
        input.focus()
      } else toast(tr("Вопрос уже закрыт или открыт другой чат"))
      return
    }
    if (
      !!from.assistant !== !!s.assistant ||
      (from.assistant ? from.room !== assistantRoom()?.key : from.chat !== current()?.id)
    ) {
      const old = from.assistant
        ? assistantState.rooms.get(from.room)
        : chats().find((m) => m.id === from.chat)
      if (old) {
        const field = from.assistant ? 'text' : 'draft'
        old[field] = [old[field], t].filter(Boolean).join(' ')
        toast(tr("Диктовка осталась в исходном черновике"))
      }
      return
    }
    if ((from.ending && !auto) || document.hidden || !windowActive) {
      return from.assistant ? receiveAssignment(t) : dictate(t)
    }
  }
  const key = t
    .toLowerCase()
    .trim()
    .replace(/[.!?]+$/, '')
  if (s.assistant) {
    receiveAssignment(t)
    if (auto) return sendAssistant()
    return
  }
  const message = () => {
    if (dictate(t, auto) && auto) return action('send')
  }
  if (!voiceMode()) return message()
  const call = /^\s*(?:рифф?|riff|ков|cove|ассистент|assistant)[\s,]+/iu.exec(t)
  if (call && assistantMac()) return receiveAssignment(t.slice(call[0].length))
  // Voice actions require a complete command. A Mac name inside a sentence is just text.
  const target = macs().filter((m) => [' на ', ' on '].some((join) => key.endsWith(join + m.name.toLowerCase())))
  const match = target.length === 1 ? key.slice(0, -(4 + target[0].name.length)) : key
  const request = match.replace(/^(открой|покажи|open|show) /, '')
  const destination = {
    лимиты: 'usage',
    баланс: 'usage',
    остаток: 'usage',
    задачи: 'tasks',
    таски: 'tasks',
    доску: 'tasks',
    прогресс: 'progress',
    вопросы: 'progress',
    симулятор: 'myness',
    симуляторы: 'myness',
    майнес: 'myness',
    myness: 'myness',
    экран: 'myness',
    'все маки': 'macs',
    маки: 'macs',
    терминал: 'terminal',
    usage: 'usage',
    limits: 'usage',
    balance: 'usage',
    tasks: 'tasks',
    board: 'tasks',
    progress: 'progress',
    questions: 'progress',
    simulator: 'myness',
    simulators: 'myness',
    screen: 'myness',
    'all macs': 'macs',
    macs: 'macs',
    terminal: 'terminal',
    'start an agent': 'create',
    'запусти агента': 'create',
  }
  if (Object.hasOwn(destination, request)) {
    const command = destination[request]
    if (target.length === 1 && command !== 'tasks' && command !== 'macs') visitMac(target[0])
    if (command === 'macs') return action('menu:connections')
    if (command === 'terminal' && s.terminal) return
    if (command === 'usage' || command === 'terminal' || command === 'create') return action(command)
    if (s.panel === command) {
      draw()
      return
    }
    return action('toggle:' + command)
  }
  return message()
}
function dictate(t, auto = false) {
  const c = current()
  if (c && (!s.terminal || s.terminal.chatId) && (!c.live || c.agentChat)) {
    const field = $('#draft')
    const value = c.draft || ''
    const insert = t.trim()
    if (!insert) return
    const focused = field && document.activeElement === field
    const start = focused ? field.selectionStart : value.length
    const end = focused ? field.selectionEnd : start
    const left = value.slice(0, start)
    const right = value.slice(end)
    const prefix = left + (/\S$/.test(left) ? ' ' : '') + insert
    c.draft = prefix + (/^[\p{L}\p{N}]/u.test(right) ? ' ' : '') + right
    if (field) {
      field.value = c.draft
      field.setSelectionRange(prefix.length, prefix.length)
      growDraft(field)
      commandMenu(field, true)
      if (!auto && !small() && !s.popup && !s.full) field.focus({ preventScroll: true })
    }
    return true
  }
  toast(tr("Скажи «покажи задачи», «открой терминал» или «покажи симуляторы»"))
}
function nearbyList() {
  if (!s.live || !ls.nearby.length) return ''
  const rows = ls.nearby
    .map((v, i) => {
      if (v.host && (v.host === window.coveOwner || ls.peers.some((p) => p.host === v.host))) return ''
      if (desktop() && v.server && v.host) {
        return act(
          'join-server:' + v.host,
          icon('monitor', 15) +
            '<span class="grow">' +
            esc(v.name) +
            '</span>' +
            hint(tr("По SSH")) +
            icon('chevron-right', 12),
          'line ssh-peer',
          tr("Подключить ") + v.name + tr(" по SSH · ") + v.address,
        )
      }
      return line('nearby:' + i, 'monitor', v.name, icon('qr-code', 16))
    })
    .join('')
  return rows ? `<p>${tr("Рядом в сети")}</p>` + rows : ''
}
async function discover() {
  if (edition !== 'native' || ls.pairing || ls.discovering) return
  ls.discovering = true
  try {
    const found = await bridge({ op: 'peers' })
    if (Array.isArray(found) && !ls.pairing) {
      ls.nearby = found
      for (const node of $$('[data-nearby]')) uiTree.patch(node, nearbyList())
      const hint = $('[data-pair-hint]')
      if (hint) hint.textContent = pairHint()
    }
  } catch {
  } finally {
    ls.discovering = false
  }
}
function describeMac(n) {
  const name = ls.nearby[n]?.name
  if (!name) return discover()
  if (android()) return action('scan')
  action('pair')
  toast(tr("Покажи QR-код на ") + name + tr(" и подтверди привязку"))
}
function noMac() {
  return `<div class="blank">${icon('monitor', 28)}<b>${tr("Нет подключённых Маков")}</b>${line('pair', 'qr-code', tr("Подключить Mac"))}</div>`
}
function welcome() {
  const p = hostOf()
  if (p)
    return `<div class="welcome"><div class="connect-card">${macGlyph(p, 54)}<h2>${esc(p.name)}</h2><p>${p.offline ? tr("Потеряна связь. Проверь Mac и сеть.") : p.profiles.length ? tr("Запусти агента или открой терминал.") : tr("Когда агент начнёт работу, здесь появятся его задачи.")}</p>
 ${p.profiles.length ? act('create', tr("Новая сессия") + icon('plus', 17), 'cta primary') : ''}
 ${act('toggle:tasks', toolMark('tasks') + tr("Задачи"), 'cta flat')}
 ${act('toggle:myness', toolMark('myness') + 'Myness', 'cta flat')}</div></div>`
  return welcomeStart()
}
// New installations have one decision to make. Keep empty navigation and
// workspace tools out of the way until a host has been selected.
function welcomeStart(notice = '') {
  const local = desktop() || (edition !== 'native' && (s.device === 'mac' || width() >= 1080)),
    scan = android() || edition !== 'native'
  const symbol = `<div class="welcome-art" aria-hidden="true"><div class="waves"></div><span class="logo"></span></div>`
  if (ls.starting && !ls.peers.length)
    return `<div class="welcome restoring" aria-label="${tr("Подключение")}">${symbol}</div>`
  const details = local
    ? tr("Выбери рабочую папку, чтобы начать на этом Маке и подключить другие устройства.")
    : `${tr("На основном Маке открой Riff и нажми")} <kbd>⌘I</kbd>${tr(". Один QR подключит все твои Маки.")}`
  return `<div class="welcome intro"><nav>${btn('dark', s.dark ? 'sun' : 'moon', tr("Сменить тему")) + btn('menu:settings', 'settings', tr("Настройки"))}</nav>
  ${notice}<section class="connect-card">${symbol}<h1>${local ? tr("Начать в Riff") : tr("Подключить Mac")}</h1>
  <p>${details}</p>
  ${local ? act('host', icon('monitor') + tr("Настроить этот Mac"), 'cta primary') : act(scan ? 'scan' : 'pair', icon('qr-code') + tr("Сканировать QR"), 'cta primary')}
  ${act('pair', icon('link-2') + (local ? tr("Подключить другой Mac") : tr("Ввести код приглашения")), 'cta flat')}
  <div data-nearby>${nearbyList()}</div>
  </section></div>`
}
const inviteShellCommand = '"$HOME/Library/Application Support/Riff Server/bin/riff-host" invite'
function pairHint() {
  if (!desktop())
    return tr("Покажи QR на основном Маке. Оба устройства должны быть в одной сети или в Tailscale.")
  const available = ls.nearby.some(
    (v) => v.server && v.host !== window.coveOwner && !ls.peers.some((p) => p.host === v.host),
  )
  return available
    ? tr("Выбери сервер внизу для подключения по SSH или введи одноразовый код.")
    : tr("Введи одноразовый код другого Мака.")
}
function pairing() {
  if (edition !== 'native')
    return `<p>${tr("На телефоне здесь открывается камера. В браузере доступен пример без подключения.")}</p>`
  return `<section class="pair">
 <p data-pair-hint>${pairHint()}</p>
 ${android() ? act('scan', icon('qr-code', 20) + tr("Сканировать QR"), 'cta primary') : ''}
 ${desktop() ? act('host', icon('monitor', 19) + tr("Показать QR этого Мака"), 'cta primary') : ''}
 <label for="join-code">${tr("Код приглашения")}</label><input id="join-code" type="password" placeholder="${tr("Вставь код приглашения")}" aria-label="${tr("Код приглашения")}" autocomplete="off" spellcheck="false">
 ${act('join', tr("Подключиться") + icon('arrow-right', 16), 'cta flat')}
 <p id="join-help" role="status">${tr("Код действует 3 минуты. Одно подключение для чатов, плагинов и Myness.")}</p>
 <div data-nearby>${nearbyList()}</div></section>`
}
window.coveScan = (code) => {
  if (!$('#join-code') || !code?.startsWith('cove1/')) return
  $('#join-code').value = code
  $('#join-help').textContent = tr("Подключаюсь к Маку из QR…")
  pairHost()
}
async function pairHost(server = null, button = null) {
  const b = button || $('[data-a="join"]'),
    code = $('#join-code')?.value.trim()
  const mac = server && ls.nearby.find((v) => v.server && v.host === server)
  if (server && (!mac || !desktop())) return toast(tr("Мак не в сети"))
  if (!server && !code?.startsWith('cove1/')) return toast(tr("Вставь код приглашения Riff"))
  if (ls.pairing || !b) return
  ls.pairing = true
  b.disabled = true
  b.textContent = tr("Подключаюсь…")
  try {
    const entry = await bridge(
      mac ? { op: 'join_server', host: mac.host, address: mac.address } : { op: 'join', code },
    )
    if (!Array.isArray(entry.profiles) || !entry.host || typeof entry.name !== 'string')
      throw new Error(tr("Несовместимый хост"))
    const old = ls.peers.find((x) => x.host === entry.host)
    if (old) dropPeer(old)
    entry.local = entry.host === window.coveOwner
    s.popup = ''
    s.prefs = false
    ls.peers.push(entry)
    if (android() && entry.primary) window.CoveAndroid.alerts?.(nativeTicket, "ready")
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
    if (mac) {
      action('pair')
      const msg = $('#join-help')
      if (msg) {
        msg.textContent =
          tr("Не удалось подключиться по SSH. Проверь доступ к ") +
          mac.name +
          tr(" или запусти на нём команду для получения кода.")
        msg.insertAdjacentHTML(
          'beforeend',
          act(
            'copy-invite-command',
            icon('copy', 14) + tr("Скопировать команду"),
            'invite-command',
            inviteShellCommand,
          ),
        )
      }
      return
    }
    b.textContent = tr("Ещё раз")
    const message = tr("Не удалось подключиться. Проверь сеть и срок действия кода.")
    if ($('#join-help')) $('#join-help').textContent = message
    else toast(message)
  } finally {
    ls.pairing = false
  }
}
async function disconnect(p) {
  if (!p || p.via || p.disconnecting) return
  p.disconnecting = true
  if (powerVisibilityChanged()) draw()
  let revoked = false
  try {
    try {
      await rpc(p, { type: 'forget' })
      revoked = true
    } catch {}
    await bridge({ op: 'forget', host: p.host })
    if (android() && p.primary) window.CoveAndroid.alerts?.(nativeTicket, "forget")
    for (const m of ls.peers) if (m === p || m.via === p.host) pruneFolds(m, new Set())
    forgetEveryone(p)
    rebuildRuns()
    if (!current() || s.hostId === p.host || s.terminal?.p === p) enterNative()
    else {
      s.popup = ''
      s.prefs = false
      draw()
    }
    if (!revoked) toast(tr("Удалено с устройства. Для отзыва доступа выбери «Остановить хост» на Маке."))
  } catch {
    toast(tr("Не удалось удалить подключение"))
  } finally {
    p.disconnecting = false
    if (powerVisibilityChanged()) draw()
  }
}
function rebuildRuns() {
  const old = new Map(ls.runs.map((r) => [r.id, r]))
  const rows = ls.peers.flatMap((p) => liveChats(p, old))
  const drafts = ls.runs.filter(
    (r) => r.local && ls.peers.some((p) => r.hostId === p.host) && !rows.some((a) => a.id === r.id),
  )
  ls.runs = drafts.concat(rows)
  pruneDecisionDrafts()
  for (const c of rows) acceptPresentations(c)
}
// Large live indexes travel in bounded snapshot parts. Never mix revisions,
// or replace the last complete screen if a chat changed during the transfer.
async function completeRunIndex(p, fresh, epoch, field = 'runs') {
  const name = field + 'Part'
  let part = fresh[name]
  const { size, revision } = part
  if (!Number.isSafeInteger(size) || size <= 0 || size > 40 * 1024 * 1024 ||
      revision !== fresh[field + 'Revision']) throw Error('Invalid snapshot index')
  const data = new Uint8Array(size)
  let offset = 0
  for (;;) {
    if (part.revision !== revision || part.size !== size || part.offset !== offset)
      throw Error('Invalid progress part')
    const bytes = baseBytes(part.body)
    if (!bytes.length || offset + bytes.length > size) throw Error('Invalid progress length')
    data.set(bytes, offset)
    offset += bytes.length
    if (offset === size) break
    part = await rpc(p, { type: 'snapshot', [name]: { revision, offset } })
    if (part.changed || !ls.peers.includes(p) || p.chatEpoch !== epoch) return false
  }
  fresh[field] = JSON.parse(new TextDecoder().decode(data))
  if (!Array.isArray(fresh[field])) throw Error('Invalid snapshot rows')
  delete fresh[name]
  return true
}
async function completeChats(p, fresh, epoch) {
  if (!fresh.pastRevision) return true
  if (fresh.pastPart && !(await completeRunIndex(p, fresh, epoch, 'past'))) return false
  if (fresh.pastSame) {
    if (p.snapshot?.pastRevision !== fresh.pastRevision) throw Error('Missing chat revision')
    fresh.past = p.snapshot.past
  }
  if (!Array.isArray(fresh.past) || !Array.isArray(fresh.chats)) throw Error('Missing chat index')
  fresh.chats = fresh.chats.concat(fresh.past).sort((a, b) => b.updated - a.updated)
  return true
}
async function refreshOne(p, scan = false) {
  if (p.loading) return p.loading
  const update = async () => {
    let changed = false
    const began = Date.now()
    const chatEpoch = p.chatEpoch
    try {
      const surfaces = !localSimulatorsOnly(p) && s.panel === 'myness' && peer() === p && !s.preview
      let fresh = await rpc(p, {
        type: 'snapshot',
        progressPaging: true,
        chatPaging: true,
        pastRevision: scan || p.retrying || p.offline ? null : p.snapshot?.pastRevision,
        assistant: s.assistant && !!p.primary,
        surfaces,
        simulators: scan === true || (s.panel === 'myness' && peer() === p && !s.preview),
        desktopVersion: p.desktop?.version,
        scan: scan === true,
        since: scan ? null : p.since,
        runsRevision: scan || p.retrying || p.offline ? null : p.snapshot?.runsRevision,
      })
      if (!ls.peers.includes(p) || p.chatEpoch !== chatEpoch) return
      if (fresh.same && p.snapshot) fresh = p.snapshot
      else {
        if (!(await completeChats(p, fresh, chatEpoch)) || !ls.peers.includes(p) || p.chatEpoch !== chatEpoch) return
        if (fresh.runsPart && !(await completeRunIndex(p, fresh, chatEpoch))) return
        if (fresh.runsSame) {
          if (!p.snapshot?.runs || fresh.runsRevision !== p.snapshot.runsRevision)
            throw Error(tr("Состояние изменилось"))
          fresh.runs = p.snapshot.runs
        }
        // An assistant delta can return while an older Mac snapshot is in flight.
        if (s.assistant && p.primary)
          for (const room of fresh.assistant?.rooms || []) {
            const prior = p.snapshot?.assistant?.rooms?.find((r) => r.id === room.id)
            if (prior?.rev > room.rev)
              for (const key of ['rev', 'status', 'permission', 'messages']) room[key] = prior[key]
          }
        mergeChoices(p.snapshot, fresh)
        p.since = fresh.revision
        syncPeers(p, fresh.remotes)
      }
      if (!surfaces || fresh.desktop?.unavailable) p.desktop = null
      else if (fresh.desktop === null || fresh.desktop?.apps) p.desktop = fresh.desktop
      changed = !p.snapshot || p.snapshot.revision !== fresh.revision || p.offline || p.retrying
      p.snapshot = fresh
      if (fresh.organization) applyOrg(p, fresh.organization)
      if (Array.isArray(fresh.profiles)) p.profiles = fresh.profiles
      p.offline = p.retrying = false
      if (!changed) flushResultReads(p)
      if (s.live && pendingFolds.size) for (const f of org(p).folders) flushFolder(p, f)
      p.misses = 0
    } catch (error) {
      // A missed poll or an invalid delta does not invalidate a pairing.
      // Keep the last complete view and refresh only the affected Mac.
      if (!ls.peers.includes(p)) return
      p.since = null
      const denied = ['revoked session', 'not paired'].includes(error?.cause)
      const misses = p.lastContact >= began ? 0 : (p.misses || 0) + 1
      const offline = denied || misses >= 2
      changed = p.offline !== offline || p.retrying !== !offline
      p.misses = misses
      p.retrying = !offline
      p.offline = offline
      if (misses === 1 && !denied)
        setTimeout(() => {
          if (p.retrying && ls.peers.includes(p) && s.live && !document.hidden) refreshOne(p)
        }, 300)
    }
    if (!changed || !ls.peers.includes(p)) {
      if (s.live) loadBody(current())
      return
    }
    const prior = ls.runs.filter((c) => c.hostId === p.host && !c.local)
    rebuildRuns()
    if (!s.live || ls.restoring) return
    const remaining = new Set(ls.runs.map((c) => c.id))
    if (releaseChats(prior.filter((c) => !remaining.has(c.id))) || powerVisibilityChanged()) {
      draw()
      return
    }
    if (!s.assistant && !s.terminal && !current() && !s.popup)
      s.id = ls.runs.find((r) => r.hostId === s.hostId && !r.parent)?.id || ls.runs.find((r) => !r.parent)?.id || ''
    if (
      (!s.popup ||
        (['usage', 'plugins', 'settings'].includes(s.popup) &&
          !['edit', 'mac', 'skills'].includes(s.prefPage))) &&
      !s.preview &&
      !(peer() && myState(peer()).opening) &&
      !s.assistant &&
      document.activeElement?.id !== 'app-filter' &&
      document.activeElement?.id !== 'provider-reply' &&
      !editingDraft() &&
      !s.terminal
    )
      draw()
    else {
      if (s.assistant) updateAssistant()
      if (s.popup === 'usage' && p === usageHost()) overlay()
      refreshChoiceControls(p)
      if (!s.assistant && !s.terminal && activeMac() === p) refreshProgressControls()
      if ($('.real-thread') && current()?.agentChat && $('#shell').dataset.current === s.id)
        liveMessages(current())
      loadBody(current())
      refreshWorkers(current())
      sendState()
      uiTree.patch($('#tree'), macs().map(macList).join(''))
      uiTree.patch($('.nav-tools'), leftShortcuts())
      if (s.popup === 'updates' || $('.cli-badge')) refreshCliMenu()
      if ($('.usage-entry')) uiTree.replace($('.usage-entry'), usageSidebar())
      if ($('.context-meter') && current()) uiTree.replace($('.context-meter'), contextMeter(current()))
      if (s.panel === 'myness' && !s.preview && p === peer()) syncMyness()
    }
  }
  p.loading = update().finally(() => {
    p.loading = null
    scheduleStream()
  })
  return p.loading
}
function refreshAll() {
  return Promise.all(ls.peers.map((p) => refreshOne(p)))
}
// A snapshot already on the wire may predate the write. Coalesce follow-up
// reads per Mac, without making the composer or Progress wait for either poll.
async function refreshAfterWrite(p) {
  if (p.loading) await p.loading
  if (ls.peers.includes(p)) await refreshOne(p)
}
function liveResult(c) {
  return `${c.view === 'myness' ? line('toggle:myness', 'smartphone', tr("Открыть Myness")) : ''}
 ${s.panel === 'progress' ? '' : line('toggle:progress', 'gauge', tr("Прогресс"), hint(c.step + ' / ' + c.total))}`
}
async function liveAnswer(c, answer, rev, question) {
  const p = ls.peers.find((m) => m.host === c.hostId)
  if (!p || p.offline) throw Error(tr("Мак не в сети"))
  const pending = (p.answering ??= new Set())
  const key = JSON.stringify([c.remote, question.id, question.asked])
  if (pending.has(key)) throw Error(tr("Отправляю…"))
  pending.add(key)
  let receipt
  try {
    receipt = await rpc(p, {
      type: 'answer', id: c.remote, rev, answer,
      questionId: question.id, askedAt: question.asked,
    })
  } finally {
    pending.delete(key)
  }
  if (!ls.peers.includes(p)) return
  const event = receipt?.events?.findLast((e) => e.type === 'question.answer' && e.id === question.id)
  const confirmed = event?.words ?? question.options[event?.choice?.charCodeAt(0) - 65]
  if (receipt?.id === c.remote && receipt.rev > rev && confirmed === answer.trim()) {
    // A newer receipt includes decisions committed by other clients too.
    // Keep only the decision projection, never unfiltered host activity.
    const saved = (p.answers ??= new Map())
    if (!(saved.get(c.remote)?.rev >= receipt.rev)) {
      const { rev, started, updated, qid, asked, questionRev, pendingQuestions, options } = receipt
      saved.set(c.remote, {
        started,
        rev,
        fields: { rev, updated, qid, asked, questionRev, pendingQuestions, options,
          question: receipt.question, answer: receipt.answer },
        events: receipt.events.filter((e) =>
          ['question.ask', 'question.answer', 'question.remove'].includes(e.type)),
      })
    }
    rebuildRuns()
    sendState()
    if (s.live && (s.id === c.id || s.id === c.parent)) draw()
    void refreshAfterWrite(p)
  } else {
    // Older servers can acknowledge a write without returning a journal row.
    await refreshAfterWrite(p)
  }
}
function syncMyness() {
  const p = peer()
  if (!p) return
  if (s.preview) return frame()
  const root = $('#devices')
  if (!root) return
  ls.devices = []
  if (!p.devices) {
    uiTree.patch(root, `<small>${tr("На этом Маке доступ к устройствам отключён.")}</small>`)
    return
  }
  if (p.offline) {
    uiTree.patch(root, `<small>${tr("Мак не в сети")}</small>`)
    return
  }
  const list = p.snapshot?.simulators
  if (!Array.isArray(list)) return
  ls.devices = list.map((d) => ({ ...d, host: p.host }))
  const count = $('.my-sims .my-count')
  if (count) count.textContent = String(ls.devices.length)
  uiTree.patch(
    root,
    ls.devices
      .map((d, i) =>
        deviceRow(
          d.name,
          (d.detail ? d.detail + ' · ' : '') + (d.control ? tr("Управление") : tr("Просмотр")),
          /tablet|ipad/i.test(d.name) ? 'tablet' : 'smartphone',
          i,
        ),
      )
      .join('') || `<small>${tr("Запущенные симуляторы появятся здесь")}</small>`,
  )
}
// Track one selected host and display. A delayed response may never retarget a gesture.
function bindGesture(img, device) {
  if (!device.control) return
  img.draggable = false
  img.oncontextmenu = (e) => e.preventDefault()
  const point = (e) => {
    const rect = img.getBoundingClientRect(),
      { w, h } = img.geometry
    const x = Math.floor(((e.clientX - rect.left) * w) / rect.width),
      y = Math.floor(((e.clientY - rect.top) * h) / rect.height)
    return x >= 0 && y >= 0 && x < w && y < h ? { x, y } : null
  }
  img.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0 || !img.geometry) return
    const at = point(e)
    if (!at) return
    e.preventDefault()
    img.setPointerCapture(e.pointerId)
    img.gesture = { ...at, t: performance.now(), id: e.pointerId, original: img.geometry }
  }
  img.onpointercancel = () => {
    img.gesture = null
  }
  img.onpointerup = (e) => {
    const a = img.gesture
    if (!a || e.pointerId !== a.id) return
    img.gesture = null
    if (!img.isConnected || a.original !== img.geometry || device !== ls.activeDevice) return
    const end = point(e)
    if (!end) return
    const ms = Math.min(2000, Math.max(40, Math.round(performance.now() - a.t)))
    const { w, h, screen } = a.original
    const moved =
      Math.hypot(((a.x - end.x) * img.clientWidth) / w, ((a.y - end.y) * img.clientHeight) / h) > 6
    const target = { w, h, screen, x: a.x, y: a.y }
    const input =
      moved || ms > 480
        ? { type: 'swipe', ...target, endX: end.x, endY: end.y, ms }
        : { type: 'tap', ...target }
    if (img.inputs.length >= 4) return toast(tr("Дождись ответа устройства"))
    img.inputs.push(input)
    frame()
  }
}
async function frame() {
  clearTimeout(ls.nextFrame)
  const img = $('#frame'),
    p = peer(),
    d = ls.activeDevice,
    loading = $('#loading')
  const valid = () =>
    img?.isConnected &&
    s.preview &&
    s.panel === 'myness' &&
    s.live &&
    p &&
    d &&
    d.host === p.host &&
    p === peer() &&
    d === ls.activeDevice &&
    !document.hidden
  if (!valid()) return
  const queue = (ms) => {
    if (valid()) {
      clearTimeout(ls.nextFrame)
      ls.nextFrame = setTimeout(frame, ms)
    }
  }
  if (ls.capturing || img.gesture) return queue(85)
  ls.capturing = true
  let next = 380
  if (!img.inputs) {
    img.inputs = []
    bindGesture(img, d)
  }
  try {
    const action = img.inputs.shift()
    if (action) {
      await rpc(p, { ...action, device: d.id })
      if (!valid()) return
    }
    const box = img.parentElement
    const edge = Math.round(
      Math.max(box.clientWidth, box.clientHeight) * Math.min(2, window.devicePixelRatio || 1),
    )
    const result = await rpc(p, {
      type: d.desktop ? 'surface_frame' : 'frame',
      device: d.id,
      edge: Math.min(edge, img.cap || 1728),
      stamp: img.stamp,
    })
    if (!valid() || img.gesture) return
    if (result.unchanged) {
      next = 720
      return
    }
    const fresh = new Image()
    fresh.src = result.jpeg
      ? 'data:image/jpeg;base64,' + result.jpeg
      : 'data:image/png;base64,' + result.png
    await fresh.decode()
    if (!valid() || img.gesture) return
    img.geometry = { w: result.w, h: result.h, screen: result.screen }
    img.stamp = result.stamp
    img.src = fresh.src
    img.hidden = false
    loading.hidden = true
    next = 170
  } catch (err) {
    if (!valid()) return
    img.inputs.length = 0
    img.stamp = null
    if (/display changed/.test(err.cause || err.message)) {
      toast(tr("Экран изменился, повтори жест"))
      return
    }
    if (/reduce preview/.test(err.cause || err.message)) {
      img.cap = 960
      return
    }
    img.hidden = true
    loading.hidden = false
    loading.textContent = d.desktop
      ? /permission/i.test(err.cause || err.message)
        ? screenAccessHint(p, d.accessSource)
        : tr("Окно недоступно. Выбери источник заново.")
      : tr("Устройство недоступно. Обнови экран.")
    next = 0
  } finally {
    ls.capturing = false
    if (next) queue(img.inputs.length ? 0 : next)
  }
}
const interactiveCalls = new Set(['turn', 'assistant_turn', 'answer', 'decision', 'stop', 'queue', 'chat_choice'])
async function rpc(p, request) {
  const result = await bridge({
    op: 'call',
    // Keep this Android dispatch hint outside the direct or routed wire request.
    ...(android() && interactiveCalls.has(request.type) ? { interactive: true } : {}),
    host: p.via || p.host,
    request: p.via ? { type: 'route', host: p.host, request } : request,
  })
  if (request.type !== 'snapshot') p.lastContact = Date.now()
  return result
}
function randomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
}
function startAgent(p, profile, selection = {}) {
  const remote = 'chat-' + randomId()
  const draft = {
    id: p.host + '.' + remote,
    remote,
    hostId: p.host,
    hostLabel: p.name,
    profile: profile.id,
    permissionMode: newChatMode(profile),
    title: tr("Новый чат"),
    provider: profile.label,
    group: selection.group,
    model: selection.model ?? profile.model,
    effort: selection.effort ?? profile.effort ?? '',
    serviceTier: selection.serviceTier ?? profile.serviceTier ?? '',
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
  if (s.newFolder)
    storeOrg(p, { type: 'file_chat', chat: draft.remote, folder: s.newFolder }).catch(() =>
      toast(tr("Не удалось сохранить папку")),
    )
  s.newFolder = ''
  switchChat(draft.id)
  closePanel()
  draw()
  $('#draft')?.focus()
}
// A chat can end a turn without settling every step. Keep the plan available
// for the next turn while stopping its clocks on every connected client.
function progressLane(report, session, waiting) {
  if (report?.status === 'done') return 3
  if (waiting) return 0
  if (report?.status === 'paused' ||
      (report && session.profile && (session.status === 'done' || session.status === 'error'))) return 2
  return 1
}
function progressClockEnd(lastWorkAt, session) {
  const end = session.progressStoppedAt
  return lastWorkAt && end && lastWorkAt <= end ? end : undefined
}
function liveChats(p, previous) {
  const reports = new Map((p.snapshot?.runs || []).map((r) => [r.id, r]))
  // Keep the snapshot and its revision intact for paging and runsSame. A
  // delayed poll must not reopen an answered question or hide its successor.
  for (const [id, saved] of p.answers || []) {
    const r = reports.get(id)
    if (!r || r.rev >= saved.rev) {
      p.answers.delete(id)
    } else if (saved.started === r.started) {
      // Preserve the host archive offset and the snapshot's other fields.
      // An acknowledgement can overtake an earlier reply or an old poll.
      const existing = new Set((r.events || []).filter((e) => e.type?.startsWith('question.'))
        .map((e) => e.type + ':' + e.id))
      reports.set(id, {
        ...r,
        ...saved.fields,
        status: saved.fields.questionRev ? 'waiting' : r.status === 'waiting' ? 'working' : r.status,
        events: [...(r.events || []), ...saved.events.filter((e) => !existing.has(e.type + ':' + e.id))],
      })
    }
  }
  const threads = p.snapshot?.chats || []
  const known = new Set(threads.map((t) => t.id))
  if (p.snapshot?.chats) syncSeenResults(p, threads, known)
  const rows = threads.concat([...reports.values()].filter((r) => !known.has(r.id)))
  const folders = new Map(Object.entries(p.snapshot?.chatGit || {}))
  return rows.map((t) => {
    const r = reports.get(t.id),
      id = p.host + '.' + t.id,
      old = previous.get(id),
      listedRev = t.rev,
      time = Date.now(),
      hasProfile = !!t.profile
    const choice = hasProfile ? chatChoice(p, t) : {}
    if (hasProfile && old?.loaded > t.rev) t = { ...t, ...old.lastSession, completedTurn: null }
    const git = t.cwd ? folders.get(t.cwd) ?? t.git : null
    // Keep a pending account switch until the new profile is visible. An
    // older poll may arrive after the turn has already been accepted.
    const preferences = old?.profile === t.profile ? old : null
    const changed = old?.rev !== (r?.rev || 0)
    const askedAt = r?.asked || r?.updated || (changed ? time : old?.asked || time)
    const questionPending = !!r?.questionRev || r?.status === 'waiting'
    const waiting = questionPending && t.status !== 'working' && t.status !== 'error'
    return {
      id,
      remote: t.id,
      hostId: p.host,
      hostLabel: p.name,
      live: true,
      baseTitle: t.title,
      title: org(p).aliases?.[t.id] || t.title,
      project: t.project || '',
      cwd: t.cwd || '',
      git,
      branch: t.cwd ? git?.current || t.branch || '' : p.snapshot?.git?.current || t.branch || '',
      provider: t.agent || 'Riff',
      account: 0,
      group: t.group,
      nextProfile: preferences?.nextProfile,
      ...choice,
      modelSettings: preferences?.modelSettings,
      model: preferences?.nextProfile ? preferences.model : choice.model,
      sessionModel: t.model || '',
      modelChoice: preferences?.nextProfile ? preferences.modelChoice : choice.modelChoice,
      overrides: preferences?.overrides,
      permissionMode: preferences?.overrides?.permissionMode ?? t.permissionMode,
      context: t.context,
      permission: t.permission,
      agentChat: hasProfile,
      offer: t.terminal,
      working: t.status === 'working',
      profile: t.profile,
      parent: t.parent ? p.host + '.' + t.parent : null,
      plan: preferences?.overrides?.plan ?? t.plan,
      effort: preferences?.nextProfile ? preferences.effort : choice.effort,
      serviceTier: preferences?.nextProfile ? preferences.serviceTier : choice.serviceTier,
      contextPct: t.contextPct,
      fromChat: t.fork ? p.host + '.' + t.fork : null,
      branchType: t.branchType,
      lastPublic: t.lastPublic,
      completedTurn: !r || r.status === 'done' ? t.completedTurn : null,
      resultSeen: t.resultSeen,
      resumeWaiting: !!t.resumeWaiting,
      nativeWorkers: t.nativeWorkers || [],
      recentWorkers: t.recentWorkers || [],
      activeCommands: t.activeCommands || [],
      delegate: !t.parent && old?.delegate,
      submitting: old?.submitting,
      retry: old?.retry,
      replyTo: old?.replyTo,
      outgoing: old?.outgoing,
      queued: t.queued || 0,
      delivery: old?.delivery,
      queueItems: old?.queueItems,
      queueEdit: old?.queueEdit,
      queueExpanded: old?.queueExpanded,
      queuePending: old?.queuePending,
      turnRev: hasProfile ? t.rev : 0,
      listedRev,
      loaded: old?.loaded,
      lastSession: old?.lastSession,
      hasProgress: !!r,
      rev: r?.rev || 0,
      progressTitle: r?.title,
      questionPending,
      questionRev: r?.questionRev,
      pendingQuestions: r?.pendingQuestions,
      progressStatus: progressLane(r, t, waiting),
      lastWorkAt: r?.lastWorkAt,
      progressClockEnd: progressClockEnd(r?.lastWorkAt, t),
      afterStop: r?.status === 'paused' && r.updated > t.updated
        ? r.events?.findLast((e) => e.type === 'activity.add' && e.host !== true && e.at > t.updated)?.text
        : undefined,
      qid: 'Q' + (r?.qid || 1),
      failed: t.status === 'error',
      limitPause: t.limitPause,
      status: waiting ? 0 : t.status === 'done' ? 3 : t.status === 'error' ? 2 : 1,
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
      hostProgress: r?.hostProgress,
      skills: t.skills,
      thinkingSince: t.thinkingSince,
      thinkingPreview: t.status === 'working' ? old?.thinkingPreview : undefined,
      files: old?.files || [],
      draft: hasProfile || !changed ? old?.draft || '' : '',
      messages: old?.messages || [],
      cursor: old?.cursor,
      older: old?.older || [],
      historyError: !p.offline && old?.historyError,
      bodyRetryAt: !p.offline && old?.turnRev === t.rev ? old?.bodyRetryAt : null,
      firstPage: old?.firstPage,
      page: old?.page,
      archived: old?.archived || 0,
    }
  })
}
function typedMessages(c, groups, viewport) {
  const outgoing = outgoingBubbles(c)
  if (c.local && !c.lastSession)
    return c.fromChat
      ? branchNote(c) + '<div class="agent-text">' + esc(c.inherited) + '</div>' + outgoing
      : outgoing || `<div class="new-agent">${agentIcon(c.provider, 36)}<h2>${esc(c.provider)}</h2><p>${esc(c.hostLabel)}${c.project ? ' · ' + esc(c.project) : ''}</p></div>`
  const opening = !outgoing && c.loaded == null && !c.messages.length && !c.older?.length && !hasHistoryGap(c)
  const messages = opening ? openingHistory(c) : messageHistory(c, groups, viewport)
  const content = (viewport?.range?.before ? '' : historyNotice(c)) + messages
  if (viewport?.range?.after) return content
  if (!outgoing && !content && c.status === 3 && !c.fromChat && !c.permission && c.view !== 'myness')
    return `<div class="history-status" role="status">${tr("В чате пока нет сообщений")}</div>`
  return (
    content +
    branchNote(c) +
    outgoing +
    (c.view === 'myness'
      ? panelLink(c, { panel: { key: 'myness' }, text: 'Myness' }, 'legacy', 'legacy')
      : '') +
    (c.status === 1 && c.thinkingPreview
      ? thinkingNote(c.thinkingPreview, esc(c.id) + '-' + ((c.archived || 0) + c.messages.length))
      : '') +
    (!c.permission && c.status === 1
          ? `<div class="working-note">${mark(1)} ${c.resumeWaiting ? tr("Чат Codex занят в другом окне. Жду освобождения…") : c.thinkingSince ? tr("Думает…") : tr("В работе")}<div class="spacer"></div>${btn('agent-stop', 'circle-stop', tr("Остановить"), '', 18)}</div>`
          : '')
  )
}
function realConversation(c) {
  // A scrolling layer may still be moving after its rows are replaced.
  // Scope it to the Mac and chat, while retaining it for same-chat updates.
  return `<div class="transcript" data-keep="chat-view-${esc(c.id)}"><div class="thread real-thread" data-independent></div></div>${composer(c)}`
}
async function loadBody(c, watch = false) {
  if (!s.live || !c?.agentChat || (c.local && !watch)) return
  if (c.loaded != null && !watch && c.loaded === c.turnRev) return loadHistory(c)
  if (c.bodyRetryAt > Date.now()) return
  const p = ls.peers.find((p) => p.host === c.hostId)
  if (!p || p.offline) return
  const pending = (p.pendingBodies ??= new Map())
  if (pending.has(c.id)) return pending.get(c.id)
  const read = readBody(p, c, watch)
  pending.set(c.id, read)
  try {
    await read
  } finally {
    pending.delete(c.id)
    if (current()?.id === c.id) loadHistory(current())
  }
}
async function readBody(p, c, watch) {
  const epoch = p.chatEpoch
  try {
    const before = c.messages,
      cursor = c.cursor
    let r = await rpc(p, {
      type: 'chat',
      id: c.remote,
      cursor,
      since: c.loaded,
      // Open on the recent window without waiting for archive I/O. Once
      // visible, loadHistory fetches older pages and keeps the scroll anchor.
      // Keep including rotations with deltas for an already open chat.
      history: c.loaded != null,
      afterPage: c.lastSession?.pages,
      queueRev: c.delivery?.revision,
    })
    if (r.same && c.loaded != null) return
    if (r.skip > 0 && (!before || r.skip !== before.length || r.skip !== cursor?.count))
      r = await rpc(p, { type: 'chat', id: c.remote })
    if (!ls.peers.includes(p) || epoch !== p.chatEpoch) return
    if (r.session?.id !== c.remote || !Array.isArray(r.messages)) throw Error('Invalid chat reply')
    if (!(await bridgeRotation(p, c, r, epoch))) return
    const active = ls.runs.find((a) => a.id === c.id)
    if (!active || epoch !== p.chatEpoch || !ls.peers.includes(p) || r.session.rev <= (active.loaded ?? -1)) return
    const messages = messageDelta(before, cursor, r)
    if (!messages) return
    advanceArchive(active, r.session, r.firstPage, r.history)
    active.messages = messages
    active.cursor = r.cursor
    const wasWaiting = active.permission?.id
    const streaming =
      active.status === 1 &&
      active.working &&
      !wasWaiting &&
      (active.queued || 0) === (r.session.queued || 0)
    active.bodyRetryAt = null
    active.loaded = r.session.rev
    active.lastSession = r.session
    if (active.loaded > active.turnRev) active.completedTurn = null
    active.turnRev = Math.max(active.turnRev || 0, active.loaded)
    active.working = r.session.status === 'working'
    active.permission = r.session.permission
    // The Mac list may already have newer command state than this body delta.
    if (r.session.rev === active.turnRev) active.activeCommands = r.session.activeCommands || []
    active.resumeWaiting = !!r.session.resumeWaiting
    const wasThinking = active.thinkingSince
    const wasPreview = active.thinkingPreview
    active.thinkingPreview = active.working ? r.thinkingPreview : undefined
    const hadNativeWorkers = active.nativeWorkers?.length
    if (r.session.rev === active.turnRev) {
      active.sessionModel = r.session.model || ''
      active.nativeWorkers = r.session.nativeWorkers || []
      active.recentWorkers = r.session.recentWorkers || []
      active.thinkingSince = r.session.thinkingSince
      active.skills = r.session.skills
    }
    active.context = r.session.context
    active.contextPct = r.session.contextPct
    active.failed = r.session.status === 'error'
    if (r.session.rev === active.turnRev) active.limitPause = r.session.limitPause
    active.status = active.failed ? 2 : active.working ? 1 : active.questionPending ? 0 : 3
    if (active.hasProgress && active.progressStatus !== 3 && r.session.rev === active.turnRev) {
      active.progressStatus = active.status === 0 ? 0 : active.working ? 1 : 2
      active.progressClockEnd = progressClockEnd(active.lastWorkAt, r.session)
      if (!active.working) active.updated = Math.max(active.updated || 0, r.session.updated || 0)
    }
    active.queued = r.session.queued || 0
    active.delivery = r.delivery
    active.queueItems = r.queue ?? (active.queued ? active.queueItems : [])
    reconcileOutgoing(active)
    if (current() === active && $('#shell').dataset.current === active.id && $('.real-thread')) {
      const appendOnly =
        streaming &&
        wasThinking === active.thinkingSince &&
        !wasPreview && !active.thinkingPreview &&
        active.working &&
        active.status === 1 &&
        !active.permission &&
        r.skip > 0 &&
        !!r.append &&
        !r.messages.length
      liveMessages(active, appendOnly, r.append, () => {
        if (wasWaiting !== active.permission?.id || hadNativeWorkers || active.nativeWorkers.length || active.recentWorkers?.length) refreshWorkers(active)
        updateJobs(active)
        if (!appendOnly || r.queue) syncQueue(active)
      })
      acceptPanel(active)
    }
  } catch {
    const active = current()
    if (!ls.peers.includes(p) || active?.id !== c.id) return
    if (active.loaded == null && !active.messages.length) {
      // The regular snapshot poll retries, or the reader can retry now.
      active.bodyRetryAt = Date.now() + 5000
      liveMessages(active)
    } else if (!watch) toast(tr("Не удалось получить историю с Мака"))
  }
}
// Read the affected chat as soon as the Mac accepts a turn. In particular a
// stale stream read cannot satisfy this request, even on a busy connection.
async function readAcceptedTurn(p, id, item) {
  const pending = p.pendingBodies?.get(id)
  if (pending) await pending
  const active = current()
  if (ls.peers.includes(p) && active?.id === id && !s.assistant && !item.seen) {
    active.bodyRetryAt = null
    await loadBody(active, true)
    scheduleStream()
  }
}
async function sendTurn(c, immediate = {}) {
  const p = ls.peers.find((p) => p.host === c.hostId)
  if (!p || p.offline) return toast(tr("Мак не в сети"))
  if (c.submitting || readingFiles(c) || !readyToSend(c)) return
  const draft = c.draft
  const text = draft.trim()
  const files = [...(c.files || [])]
  const retry = c.retry
  const replyTo = c.replyTo
  if (replyTo && !supportsReplies(p)) return
  const same =
    retry?.text === text &&
    retry.replyTo?.index === replyTo?.index &&
    retry.files.length === files.length &&
    files.every((file, i) => file === retry.files[i])
  const nonce = same ? retry.nonce : randomId()
  const { working, overrides, modelChoice, turnRev } = c
  // An accepted new chat can still be waiting for its first list and body.
  // Only the first turn may include a fork source.
  const creating = c.local && !c.lastSession && !c.outgoing?.some((item) => item.accepted)
  c.submitting = true
  c.retry = { text, files, nonce, replyTo }
  rememberPanelIntent(c, nonce, text)
  let item
  try {
    const request = {
      type: 'turn',
      ...immediate,
      id: c.remote,
      cwd: cwdOf(c),
      profile: c.nextProfile || c.profile,
      group: c.group?.id,
      fromProfile: c.group && !creating ? c.profile : undefined,
      nonce,
      text,
      replyTo: replyReference(c.remote, replyTo),
      model: c.modelChoice ?? (c.model || undefined),
      permissionMode: activeMode(c),
      explicitAcpMode: true,
      ...workerOptions(c),
      plan: !!c.plan,
      ...turnSettings(c),
      ...(creating && c.fromChat
        ? {
            fork: chats().find((m) => m.id === c.fromChat)?.remote,
            branchType: c.branchType,
            cutRev: c.cutRev,
          }
        : {}),
    }
    item = startOutgoing(c, nonce, text, files, working && !immediate.now)
    c.files = []
    editDraft(c, '', !s.popup && !s.assistant)
    if (current() === c && !s.assistant) {
      if (files.length || replyTo) draw()
      else liveMessages(c)
      // liveMessages already follows a pinned tail. Do not discard a
      // reading position in the archive when steering a running turn.
      if (!item.queued && !immediate.now) restorePosition($('.transcript'), null, c)
    }
    await sendDraftFiles(p, c, files, request)
    item.accepted = true
    const active = ls.runs.find((a) => a.id === c.id)
    if (active) {
      active.delegate = false
      active.retry = null
    }
    if (active && current() === active && !s.assistant) {
      if (files.length) draw()
      else if (!item.seen && !item.queued) liveMessages(active)
    }
    void readAcceptedTurn(p, c.id, item)
    void refreshAfterWrite(p).then(() => {
      const updated = ls.runs.find((a) => a.id === c.id)
      if (!updated || updated.overrides !== overrides || updated.modelChoice !== modelChoice) return
      if (!sharesChoices(p)) rememberChoice(updated.id, null)
      if (!working && !p.retrying && !p.offline && updated.turnRev > turnRev) {
        updated.overrides = null
        updated.modelChoice = undefined
      }
    })
  } catch (e) {
    const active = ls.runs.find((a) => a.id === c.id)
    if (item?.accepted || item?.seen) {
      if (active) active.retry = null
      return refreshOne(p)
    }
    if (active && item) {
      const restored = failOutgoing(active, item, { draft, files })
      if (current() === active && !s.assistant) draw()
      if (e.name === 'AbortError')
        return toast(restored ? tr('Отправка отменена. Вложения остались в черновике') : tr('Отправка отменена'))
    }
    toast(tr("Ход не подтверждён · ") + e.message)
    refreshOne(p)
  } finally {
    c.submitting = false
    const latest = ls.runs.find((a) => a.id === c.id)
    if (latest) latest.submitting = false
    if (s.id === c.id && $('#draft')) growDraft($('#draft'))
  }
}
async function stopAgent(c) {
  if (!c?.agentChat) return
  try {
    await rpc(hostOf(c), { type: 'stop', id: c.remote })
    await refreshOne(hostOf(c))
    toast(tr("Запрошена остановка"))
  } catch (e) {
    toast(e.message)
  }
}
window.coveWindowChanged = () => {
  if (!android()) return
  geometry()
  app.style.transform = 'translateZ(0)'
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      app.style.removeProperty('transform')
      geometry()
    }),
  )
}
async function restoreMacs() {
  try {
    const hosts = await bridge({ op: 'hosts' })
    if (!Array.isArray(hosts) || !hosts.length) return
    for (const entry of hosts) {
      entry.local = entry.host === window.coveOwner
      if (entry.host && Array.isArray(entry.profiles) && !ls.peers.some((p) => p.host === entry.host))
        ls.peers.push(entry)
    }
    if (!s.live) return
    const saved = fromStore('recent', {})
    const canRestore = !s.assistant && !current() && !s.terminal && !s.popup
    if (canRestore) {
      ls.restoring = true
      s.hostId = saved.host || ls.peers[0].host
      s.id = ''
    }
    // A sleeping secondary must not hold up the last active chat on another Mac.
    const all = Promise.allSettled(ls.peers.map((p) => refreshOne(p)))
    const first = ls.peers.find((p) => p.host === saved.host) || ls.peers.find((p) => p.primary) || ls.peers[0]
    const deadline = new Promise((ok) => setTimeout(ok, 2200))
    await Promise.race([first.loading, deadline])
    const routed = ls.peers.find((p) => p.host === saved.host && p.via)
    if (routed?.loading) await Promise.race([routed.loading, deadline])
    if (!ls.runs.length && !saved.host) await Promise.race([all, deadline])
    if (!s.live || !canRestore || s.assistant || s.popup || s.terminal || current()) return
    const savedMac = ls.peers.find((p) => p.host === saved.host)
    s.hostId = savedMac?.host || ls.peers[0]?.host || ''
    const next =
      ls.runs.find((c) => c.id === saved.chat && c.hostId === s.hostId) ||
      ls.runs.find((c) => !c.parent && c.hostId === s.hostId) ||
      ls.runs.find((c) => !c.parent)
    if (next) switchChat(next.id)
  } catch {
  } finally {
    if (ls.restoring || ls.starting) {
      ls.starting = false
      ls.restoring = false
      if (s.live && !s.popup && !s.assistant) draw()
    }
    if (android() && mobilePrimary()) {
      window.CoveAndroid.alerts?.(nativeTicket, 'ready')
      window.riffOpenAlert()
    }
    if (desktop() && ls.macDestination) await window.riffMacOpenAlert(ls.macDestination)
  }
}

function alertsEnabled() {
  if (desktop()) return !!ls.macAlerts?.enabled
  return android() && window.CoveAndroid.alertsEnabled?.(nativeTicket)
}
function reportAlertFocus() {
  if (!desktop() || !s.live || !ls.macAlerts) return
  let visible = {}
  if (!s.full && !s.popup && !s.terminal && !s.preview) {
    const c = current()
    if (s.assistant) {
      const owner = assistantMac()
      if (owner) visible = { host: owner.host, chat: assistantHistory(owner).id }
    } else if (c?.remote && !workspaceFor(c).active) {
      visible = { host: c.hostId, chat: c.remote }
    }
  }
  const key = JSON.stringify(visible)
  if (ls.alertFocus === key) return
  ls.alertFocus = key
  window.webkit?.messageHandlers?.chrome?.postMessage({ alertFocus: visible })
}
window.riffMacAlerts = (state) => {
  if (!desktop()) return
  ls.macAlerts = state
  reportAlertFocus()
  if (s.popup === 'settings' && (!s.prefPage || s.prefPage === 'alerts')) overlay()
}
window.riffAlertsChanged = () => {
  if (s.popup === 'settings' && s.prefPage === 'alerts') overlay()
}
// Notifications can launch a client before the workspace has been restored.
// Only navigate to the exact host and chat. Never answer or approve.
window.riffMacOpenAlert = async (target) => {
  if (!desktop()) return
  if (!s.live || ls.starting || ls.restoring) {
    ls.macDestination = target
    return
  }
  ls.macDestination = null
  await openAgentAlert(target)
}
window.riffOpenAlert = async () => {
  if (!android() || ls.starting || ls.restoring || !mobilePrimary()) return
  const raw = window.CoveAndroid.takeAlert?.(nativeTicket)
  if (!raw) return
  try {
    await openAgentAlert(JSON.parse(raw), mobilePrimary())
  } catch {
    toast(tr("Не удалось открыть чат. Проверь подключение к Mac."))
  }
}
async function openAgentAlert({ host, chat, profile, settings }, primary) {
  const intent = (ls.alertIntent = {})
  try {
    if (settings === true || (desktop() && settings === 'true')) {
      if (s.popup !== 'settings') await action('menu:settings')
      return action('prefs:alerts')
    }
    if (!host || !chat) throw Error()
    let p = ls.peers.find((m) => m.host === host)
    if (!p) {
      const owner = primary || ls.peers.find((m) => m.primary && !m.via)
      if (!owner) throw Error()
      await refreshOne(owner)
      p = ls.peers.find((m) => m.host === host)
    }
    if (!p || (primary && p !== primary && p.via !== primary.host)) throw Error()
    await refreshOne(p)
    if (ls.alertIntent !== intent || !ls.peers.includes(p)) return
    if (profile) {
      const f = assistantProfiles(p).find((f) => f.id === profile)
      if ((primary && p !== primary) || assistantMac() !== p || !f) throw Error()
      const { model, effort, serviceTier } = savedAssistantChoice(p, f)
      remember(hubProfileKey(p), { profile, model, effort, serviceTier })
      return openAssistant()
    }
    const c = ls.runs.find((r) => r.hostId === host && r.remote === chat)
    if (!c) throw Error()
    s.prefs = false
    document.activeElement?.blur?.()
    getSelection()?.removeAllRanges()
    switchChat(c.id)
    returnToThread()
    closePanel()
    if ((c.questionPending || c.status === 0) && !c.parent && !c.permission) {
      openPanel('progress')
      s.ask = true
      frameKind = ''
    }
    draw()
    loadBody(current())
  } catch {
    if (ls.alertIntent === intent) toast(tr("Не удалось открыть чат. Проверь подключение к Mac."))
  }
}
