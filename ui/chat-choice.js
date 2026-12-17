// The Mac owns the next model, effort and service tier for a conversation.
// Keep drafts, permissions, plan mode and unsubmitted account switches local.
// Persist only unacknowledged edits so quitting or losing a route is safe.
const pendingChoices = (() => {
  const rows = fromStore('pending-choices', [])
  return new Map(
    Array.isArray(rows) ? rows.filter((entry) => Array.isArray(entry) && entry.length === 2) : [],
  )
})()
const choiceWrites = new Map()
const choiceKey = (p, t) => p.host + '.' + t.id
const choiceBase = (t) =>
  // Older clients saved this four-field fingerprint before chat choices existed.
  JSON.stringify(t.choice ? [t.profile, t.choice.rev] : [t.profile, t.model, t.effort, t.serviceTier])
const choiceRows = (snapshot) => [...(snapshot?.chats || []), ...(snapshot?.assistant?.rooms || [])]
const choiceRow = (p, id) => choiceRows(p.snapshot).find((row) => row.id === id)
const sharesChoices = (p) =>
  p.snapshot?.choiceSync && (!p.via || ls.peers.find((m) => m.host === p.via)?.snapshot?.choiceSync)

// A poll started before a write may arrive after its acknowledgement.
function mergeChoices(previous, fresh) {
  if (!previous || !fresh.choiceSync) return
  const prior = new Map(choiceRows(previous).map((t) => [t.id, t]))
  for (const t of choiceRows(fresh)) {
    const old = prior.get(t.id)
    if (old?.profile === t.profile && old?.choice?.rev > (t.choice?.rev || 0)) t.choice = old.choice
  }
}
function rememberChoice(key, value) {
  pendingChoices.delete(key)
  if (value) pendingChoices.set(key, value)
  if (pendingChoices.size > 96) pendingChoices.delete(pendingChoices.keys().next().value)
  remember('pending-choices', [...pendingChoices])
}
function chatChoice(p, t) {
  const key = choiceKey(p, t)
  const baseChoice = choiceBase(t)
  const shared = t.choice || t
  let edit = pendingChoices.get(key)
  if (edit && edit.base !== baseChoice && !choiceWrites.get(key)?.sending) {
    // A disconnected device must never replay its choice over a newer one.
    rememberChoice(key, null)
    edit = null
  }
  if (edit) scheduleChoice(p, t)
  return {
    baseChoice,
    choiceRev: t.choice?.rev || 0,
    modelChoice: edit?.model,
    model: edit?.model ?? shared.model ?? '',
    effort: edit?.effort ?? shared.effort ?? '',
    serviceTier: edit?.serviceTier ?? shared.serviceTier ?? '',
  }
}
function savePendingChoice(c) {
  if (!c?.live || c.local || !c.profile || c.nextProfile || c.parent) return
  const p = ls.peers.find((m) => m.host === c.hostId)
  const t = p && choiceRow(p, c.remote)
  if (t?.profile === c.profile) stageChoice(p, t, c)
}
function stageChoice(p, t, c) {
  const key = choiceKey(p, t)
  rememberChoice(key, {
    base: c.baseChoice ?? choiceBase(t),
    model: c.modelChoice ?? c.model ?? '',
    effort: c.effort || '',
    serviceTier: c.serviceTier || '',
  })
  scheduleChoice(p, t, true)
}
function scheduleChoice(p, t, edited = false) {
  if (p.offline || !sharesChoices(p)) return
  const key = choiceKey(p, t)
  const write = choiceWrites.get(key) || { failures: 0 }
  if (write.sending || (write.timer && !edited)) return
  clearTimeout(write.timer)
  if (edited) write.failures = 0
  // Coalesce a slider gesture. Sending a message flushes it immediately.
  const delay = write.failures ? Math.min(30000, 1000 * 2 ** write.failures) : 140
  write.start = () => {
    clearTimeout(write.timer)
    write.timer = null
    if (!ls.peers.includes(p)) return choiceWrites.delete(key)
    flushChoice(p, t.id).catch((e) => {
      if (write.failures <= 1) toast(e.message)
    })
  }
  write.timer = setTimeout(write.start, delay)
  choiceWrites.set(key, write)
}
// A mobile WebView may suspend timers as soon as the user switches apps.
document.addEventListener('visibilitychange', () => {
  if (document.hidden)
    for (const write of choiceWrites.values()) if (write.timer && !write.failures) write.start()
})
function flushChoice(p, id) {
  const key = p.host + '.' + id
  const write = choiceWrites.get(key) || { failures: 0 }
  if (write.sending) return write.sending
  clearTimeout(write.timer)
  write.timer = null
  choiceWrites.set(key, write)
  write.sending = publishChoice(p, id, key)
    .catch((e) => {
      write.failures++
      throw e
    })
    .finally(() => {
      write.sending = null
      const t = choiceRow(p, id)
      if (t && pendingChoices.has(key) && ls.peers.includes(p) && !p.offline && sharesChoices(p))
        scheduleChoice(p, t)
      else choiceWrites.delete(key)
    })
  return write.sending
}
function rejectChoice(p, key) {
  rememberChoice(key, null)
  rebuildRuns()
  refreshChoiceControls(p)
  throw Error(tr('Настройки модели изменились на другом устройстве. Проверь их перед отправкой'))
}
async function publishChoice(p, id, key) {
  while (pendingChoices.has(key) && ls.peers.includes(p) && sharesChoices(p) && !p.offline) {
    const t = choiceRow(p, id)
    const edit = pendingChoices.get(key)
    if (!t || edit.base !== choiceBase(t)) rejectChoice(p, key)
    const result = await rpc(p, {
      type: 'chat_choice',
      id,
      profile: t.profile,
      choiceRev: t.choice?.rev || 0,
      model: edit.model ?? t.model ?? '',
      effort: edit.effort,
      serviceTier: edit.serviceTier,
    })
    const row = choiceRow(p, id)
    if (!row || row.profile !== t.profile || !ls.peers.includes(p)) return
    const newer = (row.choice?.rev || 0) > (result.choice?.rev || 0)
    if (!newer) row.choice = result.choice
    const next = pendingChoices.get(key)
    if (result.conflict || newer) rejectChoice(p, key)
    rememberChoice(key, next && next !== edit ? { ...next, base: choiceBase(row) } : null)
    const c = ls.runs.find((r) => r.id === key)
    if (c && !c.nextProfile && c.profile === row.profile) Object.assign(c, chatChoice(p, row))
  }
}
async function sendWithChoice(p, t, selection, request) {
  if (!t?.id || !sharesChoices(p)) return rpc(p, request)
  const key = choiceKey(p, t)
  const intent = pendingChoices.get(key)
  if (!intent) return rpc(p, { ...request, choiceRev: selection.choiceRev })
  await flushChoice(p, t.id)
  const latest = choiceRow(p, t.id)
  if (!latest || latest.profile !== t.profile || pendingChoices.has(key) || !latest.choice)
    throw Error(tr('Не удалось сохранить настройки модели'))
  // A second selection during a slow write must not send the old draft
  // with the revision of the new settings.
  if (
    (intent.model && intent.model !== latest.choice.model) ||
    intent.effort !== latest.choice.effort ||
    intent.serviceTier !== latest.choice.serviceTier
  )
    throw Error(tr('Настройки модели изменились на другом устройстве. Проверь их перед отправкой'))
  return rpc(p, { ...request, choiceRev: latest.choice.rev })
}
function refreshChoiceControls(p) {
  if (!s.live || ls.restoring) return
  if (s.assistant && p === assistantMac()) {
    const r = assistantRoom(p)
    const f = assistantProfile(p)
    const label = $('[data-a="menu:hubProfiles"] span')
    if (label && f) label.textContent = r.model ? displayModel(r.model, f) : f.label
  } else if (current()?.hostId === p.host && current().agentChat) {
    const c = current()
    const label = $('[data-a="menu:models"] span')
    if (label) label.textContent = displayModel(c.model || c.provider, profileOf(c))
  }
  if (catalogUI?.host === p.host || (s.popup === 'models' && hostOf(current()) === p)) overlay()
}
