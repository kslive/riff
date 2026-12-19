// Count authenticated, distinct live snapshots. Discovery, saved pairings,
// demo Macs, reconnecting links and duplicate routes do not count.
function powerMacs() {
  if (!s.live) return []
  const live = macs().filter(
    (p) => p.host && p.snapshot?.revision && !p.offline && !p.retrying && !p.disconnecting,
  )
  const direct = new Set(live.filter((p) => !p.via).map((p) => p.host))
  return [...new Map(live.filter((p) => !p.via || direct.has(p.via)).map((p) => [p.host, p])).values()]
}

function powerVisible(p = activeMac()) {
  const connected = powerMacs()
  return connected.length > 1 && connected.includes(p) && connected.some((m) => m.snapshot.power === 1)
}

// Native snapshots can take the incremental path while a draft, terminal
// or placement picker is active. Reconcile the shell on this transition too.
let renderedPower = false
function powerVisibilityChanged() {
  return (
    renderedPower !== powerVisible() ||
    (s.popup === 'placement' && s.editingPlugin === 'power' && !powerVisible(popupMac()))
  )
}
function syncPowerVisibility() {
  renderedPower = powerVisible()
  if (s.panel === 'power' && !renderedPower) closePanel()
  if (s.popup === 'placement' && s.editingPlugin === 'power' && !powerVisible(popupMac())) {
    s.editingPlugin = ''
    s.popup = 'plugins'
  }
}
