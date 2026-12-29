// Poll only the foreground turn. Start with a low latency budget when text
// is arriving, then back off for thinking, tools or a quiet connection.
let streamTimer,
  streamBusy = false,
  streamQuiet = 0
function streamTarget() {
  if (!s.live || !windowActive || document.hidden || s.terminal) return
  if (s.assistant) {
    const p = assistantMac(),
      room = assistantHistory(p)
    if (
      p &&
      !p.offline &&
      room?.id &&
      room.status === 'working' &&
      !room.permission &&
      $('.assistant-feed')
    )
      return { p, room }
  } else {
    const c = current(),
      p = c && hostOf(c)
    if (p && !p.offline && c?.working && c.agentChat && (!c.local || c.lastSession) && !c.permission && $('.real-thread'))
      return { p, c }
  }
}
function scheduleStream() {
  if (edition !== 'native' || streamBusy || streamTimer || !streamTarget()) return
  streamQuiet = 0
  streamTimer = setTimeout(streamTick, 32)
}
async function streamTick() {
  streamTimer = null
  const target = streamTarget()
  if (!target || streamBusy) return
  streamBusy = true
  const { p, room, c } = target
  const begin = performance.now()
  try {
    const before = room ? room.rev : c.loaded
    if (room) await readAssistantStream(p, room)
    else await loadBody(c, true)
    const after = room ? assistantHistory(p)?.rev : current()?.loaded
    streamQuiet = after !== before ? 0 : Math.min(8, streamQuiet + 1)
  } catch {
    // A snapshot will recover a failed/disconnected foreground request.
    streamQuiet = 8
  } finally {
    streamBusy = false
    const base = desktop() ? (p.local ? 48 : 72) : 150
    const period = base + Math.max(0, streamQuiet - 2) * 32
    if (streamTarget())
      streamTimer = setTimeout(streamTick, Math.max(14, period - (performance.now() - begin)))
  }
}
// Never replace a newer snapshot with an older response or transfer a
// partially loaded history between rooms or Macs.
async function readAssistantStream(p, room) {
  const pending = assistantRoom(p)
  const old = pending?.stream?.id === room.id ? pending.stream : null
  const res = await rpc(p, { type: 'chat', id: room.id, cursor: old?.cursor, since: room.rev })
  if (
    res.same ||
    res.session?.id !== room.id ||
    !s.assistant ||
    assistantMac() !== p ||
    assistantRoom(p) !== pending
  )
    return
  const latest = assistantHistory(p)
  if (latest.id !== room.id || (latest.rev ?? -1) >= res.session.rev) return
  const all = messageDelta(old?.messages, old?.cursor, res)
  if (!all) {
    pending.stream = null
    return
  }
  pending.stream = { id: room.id, messages: all, cursor: res.cursor }
  const messages = transcriptRows(all)
    .map((m, i) => m && { ...m, index: (res.session.archived || 0) + i,
      through: m.through == null ? undefined : (res.session.archived || 0) + m.through })
    .filter((m) => m && ['assistant', 'user', 'notice'].includes(m.role))
    .slice(-24)
  const last = latest.messages?.at(-1)
  const tail = messages.at(-1),
    feed = $('.assistant-feed')
  const append =
    latest.status === 'working' &&
    res.session.status === 'working' &&
    !res.session.permission &&
    res.skip > 0 &&
    res.messages.length === 0 &&
    res.append &&
    tail?.role === 'assistant' &&
    last?.role === 'assistant' &&
    tail.text === last.text + res.append
  latest.messages = messages
  for (const key of ['rev', 'status', 'permission']) latest[key] = res.session[key]
  const block = feed?.querySelector('.hub-thread .agent-text:has(+ .hub-busy)')
  if (append && block) {
    const pos = savePosition(feed)
    paintTextDelta(block, last.text, tail.text, res.append, room.id + '-' + tail.index, null, tail.index)
    restorePosition(feed, pos)
  } else updateAssistant()
  if (latest.status !== 'working') pending.stream = null
}
function messageDelta(before, cursor, r) {
  if (!r.skip) return r.messages
  if (!before || r.skip !== before.length || r.skip !== cursor?.count) return null
  const kept = before.slice()
  if (r.append) {
    const last = kept.at(-1)
    kept[kept.length - 1] = { ...last, text: last.text + r.append }
  }
  return kept.concat(r.messages)
}
// A CSS highlight colors only new glyphs. The actual selectable text is
// complete immediately. No per-token wrappers, queue or layout animation.
const pulseNames = ['riff-in-1', 'riff-in-2', 'riff-in-3', 'riff-in-4']
let pulses = [],
  pulseFrame
function shadeDeltas(now) {
  pulseFrame = null
  const phases = pulseNames.map(() => [])
  pulses = pulses.filter(({ range, born }) => {
    const i = Math.max(0, Math.floor((now - born) / 23))
    if (i >= phases.length || !range.startContainer.isConnected || range.collapsed) return false
    phases[i].push(range)
    return true
  })
  for (const [i, name] of pulseNames.entries()) {
    if (phases[i].length) CSS.highlights.set(name, new Highlight(...phases[i]))
    else CSS.highlights.delete(name)
  }
  if (pulses.length) pulseFrame = requestAnimationFrame(shadeDeltas)
}
function highlightTail(block, delta) {
  if (
    !delta ||
    !globalThis.Highlight ||
    !globalThis.CSS?.highlights ||
    document.hidden ||
    matchMedia('(prefers-reduced-motion: reduce)').matches ||
    !window.getSelection()?.isCollapsed
  )
    return
  const node = block.lastElementChild?.lastChild
  if (node?.nodeType !== Node.TEXT_NODE || !node.data.endsWith(delta)) return
  const range = new Range()
  range.setStart(node, node.length - delta.length)
  range.setEnd(node, node.length)
  pulses.push({ range, born: performance.now() })
  if (!pulseFrame) pulseFrame = requestAnimationFrame(shadeDeltas)
}
function paintTextDelta(block, before, text, delta, key, c, index) {
  const paragraph = block.lastElementChild,
    node = paragraph?.lastChild
  // Plain prose is extremely common and cannot close a Markdown construct.
  // Punctuation with structural meaning, lists, links and code keep using the
  // same escaped Markdown renderer. Reconcile all formatting on turn end.
  if (
    delta &&
    before &&
    text === before + delta &&
    paragraph?.localName === 'p' &&
    node?.nodeType === Node.TEXT_NODE &&
    node.length >= 4 &&
    before.endsWith(node.data.slice(-32)) &&
    !/[:/@.]\S*$/.test(before.slice(-64)) &&
    /^[\p{Letter}\p{Number}\p{Mark} ,!?—–«»…]+$/u.test(delta)
  ) {
    node.appendData(delta)
    uiTree.dirty(block)
  } else uiTree.replace(block, assistantMessage(text, key, c, index))
  highlightTail(block, delta)
}
