// Interim text stays on screen. Only a final native result can enter the send path.
function voiceClock(seconds) {
  return [Math.floor(seconds / 60), Math.floor(seconds) % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
}
function voiceStage(hub = false, target = '') {
  const phase = recording?.phase || (edition === 'native' ? 'waiting' : 'listening')
  const title = voiceStatus(recording, phase)
  const label = edition === 'native' ? tr("Оставить в черновике") : tr("Вставить пример")
  const words = recording?.words || ''
  const cancel = btn(hub ? 'hub-cancel' : 'voicecancel', 'x', tr("Отменить диктовку"), 'voice-discard', 20)
  const done = btn(hub ? 'hub-transcript' : 'voiceok', 'pencil', label, 'send voice-done', 20)
  const timer = `<time data-voice-time>${voiceClock(recording?.seconds || 0)}</time>`
  const source = android() ? tr("TinyASR · На устройстве") : desktop() ? tr("TinyASR · На этом Маке") : tr("Диктовка")
  const caption = `<div data-voice-words data-source="${esc(tr("Говори, текст появится здесь"))}" dir="auto" aria-live="polite">${esc(words)}</div>`
  const status = `<span data-voice-phase role="status">${title}</span>`
  const bars = `<canvas width="248" height="44" data-voice-level aria-hidden="true"></canvas>`
  if (!hub)
    return `<div class="dictation-strip" data-independent data-voice>
      ${recording?.draft ? `<div class="dictation-draft" dir="auto">${esc(recording.draft)}</div>` : ''}
      ${caption}
      <div>${cancel}${status}${timer}${done}</div>
    </div>`
  return `<section class="voice-stage" data-independent data-voice>
    <div class="voice-focus">
      <canvas width="420" height="420" data-voice-orb aria-hidden="true"></canvas>
      <div class="voice-status">${status}<span>·</span>${timer}</div>
      ${caption}
    </div>
    <div class="voice-tray">
      ${target ? `<span class="voice-route">${icon('at-sign', 14)}${esc(target)}</span>` : ''}
      <div class="voice-transport">${cancel}${bars}${done}</div>
      <span class="voice-source">${esc(source)}</span>
    </div></section>`
}
function voicePhase(phase) {
  return (
    { waiting: tr("Подключаю микрофон"), listening: tr("Слушаю"), finishing: tr("Завершаю запись") }[phase] || ''
  )
}
function voiceStatus(src, phase) {
  if (src?.ending === 'send') return tr("Отправляю…")
  if (phase !== 'listening' || !src?.destination) return voicePhase(phase)
  if (src.quiet >= 0.4) return tr("Отправка через {0} с", 1)
  return tr("Отправлю после паузы")
}
// TinyASR commits at a phrase boundary, including pauses between sentences.
// Require consecutive quiet audio *after* that boundary. A JS timer would
// also fire on a stalled microphone, slow decoder or suspended web view.
function trackSpeechEnd(src, phase, words, seconds, settled) {
  const delta = seconds - src.seconds
  const gap = !(delta > 0 && delta <= 0.35)
  const noise = Math.max(0.047, Math.min(0.18, (src.floor || 0) * 1.65))
  if (phase !== 'listening' || !src.destination || src.ending || !settled ||
      !words.trim() || words !== src.words || gap || document.hidden || !windowActive) {
    src.quiet = 0
    src.floor = undefined
    return
  }
  src.floor = Math.min(src.floor ?? src.level, src.level)
  src.quiet = src.level > noise ? 0 : (src.quiet || 0) + delta
}
window.coveVoiceUpdate = (id, phase, words, level, seconds, settled = false) => {
  const src = recording
  if (!src || src.id !== id || src.discard) return
  src.level = Math.max(0, Math.min(1, level || 0))
  trackSpeechEnd(src, phase, words, seconds, settled)
  Object.assign(src, { words, phase, seconds })
  const view = $('[data-voice]')
  if (!view) return
  const update = (selector, value) => {
    const node = view.querySelector(selector)
    if (node && node.textContent !== value) {
      node.textContent = value
      if (selector === '[data-voice-words]') node.scrollTop = node.scrollHeight
    }
  }
  update('[data-voice-time]', voiceClock(seconds))
  update('[data-voice-words]', words)
  if (src.quiet >= 1.4 && !src.ending && view.getClientRects().length && !s.nav && !s.prefs) {
    endDictation(false, src.destination === voiceDestination() ? 'send' : 'draft')
  }
  update('[data-voice-phase]', voiceStatus(src, phase))
  view.classList.toggle('voice-ready', src.quiet >= 0.4)
  const done = view.querySelector('.voice-done')
  if (done) done.disabled = phase !== 'listening' || !!src.ending
  renderMicLevels(view, src)
}
function renderMicLevels(view, src) {
  const canvas = view.querySelector('[data-voice-level]')
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  const samples = (src.samples ||= new Array(31).fill(0))
  samples.shift()
  samples.push(src.level)
  ctx.clearRect(0, 0, 248, 44)
  ctx.fillStyle = getComputedStyle(view).color
  samples.forEach((value, i) => {
    const height = 4 + value * 38
    ctx.globalAlpha = 0.23 + 0.69 * Math.min(1, value * 3)
    ctx.beginPath()
    ctx.roundRect(i * 8 + 2, 22 - height * 0.5, 4, height, 2)
    ctx.fill()
  })
}
// A small wire surface that expands with the actual audio, only while visible.
// One canvas protects the chat from layout churn and avoids dozens of animated layers.
function animateVoice() {
  const view = $('[data-voice]')
  if (!view || view.animating) return
  view.animating = true
  renderMicLevels(view, recording || { level: 0 })
  const canvas = view.querySelector('[data-voice-orb]')
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
  let energy = 0,
    prev = -100
  function frame(ms) {
    if (!canvas.isConnected) return
    if (!reduce) requestAnimationFrame(frame)
    if (ms - prev < 40 || document.hidden) return
    prev = ms
    const t = reduce ? 0 : ms * 0.00065
    energy += ((recording?.level || 0) - energy) * 0.28
    const radius = 144 + (reduce ? 0 : energy * 26)
    ctx.clearRect(0, 0, 420, 420)
    ctx.save()
    ctx.translate(210, 210)
    const gradient = ctx.createLinearGradient(-135, -155, 160, 130)
    gradient.addColorStop(0, s.dark ? '#92edff' : '#0aa6bb')
    gradient.addColorStop(0.52, s.dark ? '#7aa7ff' : '#1758e9')
    gradient.addColorStop(1, s.dark ? '#bea1ff' : '#7a54df')
    ctx.strokeStyle = gradient
    ctx.lineWidth = 1.6
    for (let i = 0; i < 56; i++) {
      const a = (i / 56) * Math.PI * 2
      ctx.globalAlpha = 0.38 + 0.25 * Math.sin(a + t)
      ctx.beginPath()
      ctx.ellipse(
        Math.cos(a * 2 + t) * 10,
        Math.sin(a - t) * 13,
        radius * (1 + 0.07 * Math.cos(a * 2 + t)),
        radius * (0.54 + 0.23 * Math.sin(a + t * 0.8)),
        a * 0.5 + 0.7 * Math.sin(a + t * 0.6) + t * 0.16,
        0,
        Math.PI * 2,
      )
      ctx.stroke()
    }
    ctx.restore()
  }
  frame(0)
}
