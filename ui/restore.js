// A paired workspace is not empty while its direct grant or indexes are loading.
// Store only the existing recent IDs. Never persist aliases or chat text here.
function registerPeer(p) {
  p.local = p.host === window.coveOwner
  p.awaitingIndex = true
  p.defaultName = p.name
  // Other views (e.g. the new chat picker) may open before the sidebar.
  p.name = p.local ? tr('Этот Mac') : p.primary ? tr('Основной Mac') : tr('Другой Mac')
  ls.peers.push(p)
}
function openingPeer(p) {
  return s.live && !!p?.awaitingIndex && !p.offline
}
function openingWorkspace() {
  return `<div class="restoring" role="status" aria-label="${tr('Открываю чаты…')}">${restoreMark}<div class="restore-label">${tr('Открываю чаты…')}</div></div>`
}
function restoreProblem() {
  return `<div class="welcome restore-problem"><div class="connect-card"><span class="logo"></span>
    <h2 role="status">${tr('Не удалось открыть список Маков')}</h2>
    ${act('retry-hosts', icon('refresh-cw', 15) + tr('Повторить'), 'cta primary')}
    ${act('pair', icon('link-2', 15) + tr('Подключить другой Mac'), 'cta flat')}
  </div></div>`
}
async function savedHosts(saved, attempt) {
  // A locked Keystore can become available shortly after process recreation.
  // Read only the pairings again. Never repeat a join, write or user turn.
  for (const delay of [0, 160, 440]) {
    if (delay) await new Promise((ok) => setTimeout(ok, delay))
    if (ls.restoreAttempt !== attempt) return
    const began = Date.now()
    try {
      const hosts = await bridge({ op: 'hosts' })
      if (Array.isArray(hosts) && (hosts.length || !saved.host || delay === 440)) return hosts
    } catch (error) {
      if (Date.now() - began > 2000) throw error
    }
  }
  throw Error('Unreadable pairings')
}

// Never let a late response replace an explicit choice, or save the first
// available chat over a slow, routed destination.
function resumeWorkspace() {
  const saved = ls.restoreTarget
  if (!saved) return false
  if (s.assistant || s.terminal || current()) {
    ls.restoreTarget = null
    return false
  }
  // A drawer or a dialog is not a request to change chats. Keep it open.
  if (s.popup || s.nav || s.panel) return true
  const owner = ls.peers.find((p) => p.host === saved.host)
  if (saved.host && (owner?.awaitingIndex || (!owner && ls.peers.some((p) => p.primary && p.awaitingIndex))))
    return true
  const host = owner?.host || ls.peers[0]?.host || ''
  const next =
    ls.runs.find((c) => c.id === saved.chat && c.hostId === host) ||
    ls.runs.find((c) => !c.parent && c.hostId === host) ||
    ls.runs.find((c) => !c.parent)
  if (!next && ls.peers.some(openingPeer)) return true
  ls.restoreTarget = null
  s.hostId = host
  if (next) {
    switchChat(next.id)
    // An automatic restore is not a tap on the text field.
    if (!desktop()) s.enterChat = ''
  }
  return true
}
async function restoreMacs() {
  const attempt = (ls.restoreAttempt = {})
  const saved = fromStore('recent', {}) || {}
  let timer
  try {
    const hosts = await savedHosts(saved, attempt)
    if (ls.restoreAttempt !== attempt) return
    ls.restoreFailed = false
    if (!hosts.length) return
    for (const entry of hosts) {
      if (!entry?.host || !Array.isArray(entry.profiles) || ls.peers.some((p) => p.host === entry.host))
        continue
      registerPeer(entry)
    }
    if (!ls.peers.length) throw Error('Invalid pairings')
    if (!s.live) return
    const canRestore = !s.assistant && !current() && !s.terminal && !s.popup
    if (canRestore) {
      ls.restoring = true
      ls.restoreTarget = saved
      s.hostId = saved.host || ls.peers[0].host
      s.id = ''
    }
    const all = Promise.allSettled(ls.peers.map((p) => refreshOne(p)))
    const first =
      ls.peers.find((p) => p.host === saved.host) || ls.peers.find((p) => p.primary) || ls.peers[0]
    const deadline = new Promise((ok) => {
      timer = setTimeout(ok, 2200)
    })
    await Promise.race([first.loading, deadline])
    const routed = ls.peers.find((p) => p.host === saved.host && p.via)
    // Give fast peers a single frame of content with the primary. A slow
    // route should leave the ready Macs usable, even if it is our target.
    if (routed?.loading)
      await Promise.race([routed.loading, deadline, new Promise((ok) => setTimeout(ok, 140))])
    if (!ls.runs.length && !saved.host) await Promise.race([all, deadline])
    if (ls.restoreAttempt !== attempt || !s.live || !canRestore) return
    resumeWorkspace()
    // Start the recent body while the shell is still stable. A fast read
    // needs just one reveal. A slow Mac must not hold up the workspace.
    const chat = current()
    if (ls.starting && chat?.agentChat && chat.loaded == null) {
      const reads = [loadBody(chat)]
      for (const p of ls.peers) if (openingPeer(p) && p.loading) reads.push(p.loading)
      await Promise.race([Promise.allSettled(reads), deadline, new Promise((ok) => setTimeout(ok, 110))])
    }
  } catch {
    if (ls.restoreAttempt === attempt && !ls.peers.length) ls.restoreFailed = true
  } finally {
    clearTimeout(timer)
    if (ls.restoreAttempt !== attempt) return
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
