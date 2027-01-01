// Only native direct pairings are stored. Routed Macs inherit the primary
// connection for RPC and have no address, access key or join token on the phone.
function mobilePrimary() {
  return s.live && !desktop() && ls.peers.find((p) => p.primary && !p.via)
}
function dropPeer(p) {
  if (ls.restoreTarget?.host === p.host) ls.restoreTarget = null
  releaseDocuments(p.host)
  mynessStates.delete(p.host)
  for (const [key, t] of ls.sessions)
    if (t.p === p) {
      clearTimeout(t.timer)
      t.closed = true
      t.view?.dispose()
      t.node?.remove()
      ls.sessions.delete(key)
      if (s.terminal === t) s.terminal = null
    }
  if (ls.activeDevice?.host === p.host) {
    ls.activeDevice = null
    s.preview = false
  }
  if (s.hostId === p.host) {
    s.hostId = p.via || ''
    s.id = ''
    s.popup = ''
    s.prefs = false
  }
  ls.peers = ls.peers.filter((x) => x !== p)
}
function syncPeers(p, remotes) {
  if (p.via || !p.primary || !ls.peers.includes(p) || !Array.isArray(remotes)) return
  const seen = new Set()
  for (const m of remotes.slice(0, 64)) {
    if (
      !m ||
      typeof m.name !== 'string' ||
      !Array.isArray(m.profiles) ||
      !/^[-_a-zA-Z0-9]{43}$/.test(m.host) ||
      m.host === p.host
    )
      continue
    seen.add(m.host)
    const previous = ls.peers.find((q) => q.host === m.host)
    if (previous) continue
    const target = {
      host: m.host,
      name: m.name,
      profiles: m.profiles,
      devices: !!m.devices,
      project: m.project,
      via: p.host,
      local: false,
    }
    registerPeer(target)
    queueMicrotask(() => refreshOne(target))
  }
  for (const old of ls.peers.filter((m) => m.via === p.host && !seen.has(m.host))) dropPeer(old)
}
function peerRole(m) {
  if (m.offline) return tr("Нет связи")
  if (m.retrying) return tr("Восстанавливаю связь…")
  if (m.via) return tr("Через ") + (ls.peers.find((p) => p.host === m.via)?.name || tr("основной Mac"))
  if (m.primary || (!s.live && m === demoMacs[0])) return tr("Основной")
  return m.local ? tr("Этот Mac") : tr("В сети")
}
function forgetEveryone(p) {
  for (const old of ls.peers.filter((q) => q.via === p.host)) dropPeer(old)
  dropPeer(p)
}
// Local owner responses contain only public metadata. The self-grant stays in Swift and Rust.
window.coveHostStarted = async () => {
  if (!s.live) enterNative()
  if (window.coveOwner && s.popup === 'pair') {
    s.popup = ''
    s.prefs = false
  }
  for (const p of ls.peers) p.local = p.host === window.coveOwner
  await restoreMacs()
  if (current()) draw()
}
window.coveHostStopped = (host) => {
  const local = ls.peers.find((p) => p.host === host)
  if (local) forgetEveryone(local)
  if (s.assistant) s.assistant = false
  rebuildRuns()
  if (!current()) s.id = ls.runs[0]?.id || ''
  s.hostId = current()?.hostId || ls.peers[0]?.host || ''
  closePanel()
  draw()
}
