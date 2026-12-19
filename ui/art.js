function macGlyph(p, n = 25) {
  const f = p.identity,
    label = p.defaultName || p.name,
    type =
      f?.kind && f.kind !== 'auto'
        ? f.kind
        : /book|air|pro/i.test(label)
          ? 'notebook'
          : /mini/i.test(label)
            ? 'mini'
            : 'studio'
  const color = swatches.includes(f?.color) ? f.color : swatches[0]
  const tint = f && color !== swatches[0] ? ' tinted' : ''
  const content =
    type === 'photo' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(f?.photo)
      ? '<img alt="" src="' + f.photo + '">'
      : type === 'emoji'
        ? '<span>' + esc(f?.emoji) + '</span>'
        : '<i></i><b></b>'
  return `<span class="hardware ${esc(type)}${tint}" style="--hardware:${n}px;--mac-color:${color}" aria-hidden="true">${content}<em class="${p.offline ? 'away' : p.retrying ? 'reconnecting' : ''}"></em></span>`
}
function agentIcon(provider, n = 18) {
  const k = provider?.toLowerCase() || 'shell'
  let mark = ''
  if (k.includes('claude'))
    mark = `<g fill="#da7755">${Array.from({ length: 12 }, (_, i) => `<path d="M10.8 12 10.7 ${1 + (i % 3) * 0.45} 13 ${i % 2 ? 0.5 : 1.6} 13.2 12Z" transform="rotate(${i * 30} 12 12)"/>`).join('')}</g>`
  else if (k.includes('codex') || k.includes('gpt'))
    mark = `<g fill="none" stroke="currentColor" stroke-width="1.58" stroke-linecap="round" stroke-linejoin="round">${Array.from({ length: 6 }, (_, i) => `<path d="M12 16.4 8.2 14.2V6.8a5.5 5.5 0 0 1 10.3-2.25" transform="rotate(${i * 60} 12 12)"/>`).join('')}</g>`
  else if (k.includes('kimi'))
    mark =
      '<path d="M3 4h4v8l8-8h5l-8 8 8 9h-5l-8-8v8H3Z" fill="currentColor"/><circle cx="20" cy="3" r="2" fill="#4389ff"/>'
  else if (k.includes('deepseek'))
    mark =
      '<path d="M1 7q6-3 11 3c3 3 6 3 7 0-3-1-3-4-3-6q4 0 5 3l2-1c0 3-1 5-3 6q0 8-9 8C5 20 1 15 1 7Z" fill="#467dfa"/><circle cx="6" cy="11" r="1.2" fill="white"/>'
  else if (k.includes('glm'))
    mark = '<path d="M2 5h20L9 18H2L12 8H2Zm13 13 7-7v7Z" fill="currentColor"/>'
  else if (k.includes('omp'))
    mark =
      '<path d="m3 6 9-5 9 5v12l-9 5-9-5z M7 9v6l5 3 5-3V9l-5-3Z" fill-rule="evenodd" fill="currentColor"/>'
  else return icon('square-terminal', n)
  return `<svg class="provider" aria-label="${esc(provider)}" viewBox="0 0 24 24" width="${n}" height="${n}">${mark}</svg>`
}
function toolMark(name, n = 18, p = activeMac()) {
  const svg = (tone, body) =>
    `<svg class="icon live-glyph ${tone}" width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
  if (name === 'power') return powerArt.logo.replace('width="20" height="20"', `width="${n}" height="${n}"`)
  if (name === 'progress') return runGlyph(svg, p)
  if (name === 'tasks') return boardGlyph(svg)
  if (name === 'myness')
    return svg(
      'live-myness ' +
        (s.preview && s.panel === 'myness'
          ? 'watching'
          : simulatorSignal(p).amount
            ? 'has-sim'
            : 'idle'),
      '<path d="M2 19Q3.4 19 6.1 7T11 12T16 10T20 10T22 19" stroke="#9978f2" stroke-width="3"/><path d="m7 6 4.1 12 4-9 3.2 8" stroke-width="2"/><circle cx="12" cy="17" r="1.8" fill="#b5a2ff" stroke="none"/>',
    )
  const f = customPlugin(name, p)
  const motion = ['pulse', 'float', 'spin', 'rock'].includes(f?.motion) ? f.motion : 'none'
  const color = /^#[0-9a-f]{6}$/i.test(f?.color) ? f.color : 'currentColor'
  const k = /^[a-z0-9-]{1,48}$/.test(f?.icon) && $('#i-' + f.icon) ? f.icon : 'blocks'
  const path =
    typeof f?.glyph === 'string' && /^[MLHVCSQTAZmlhvcsqtaz0-9 ,.+-]{1,640}$/.test(f.glyph)
      ? f.glyph
      : null
  return `<span class="custom-glyph motion-${motion}" style="color:${color}">${path ? svg('custom', '<path d="' + esc(path) + '"/>') : icon(k, n)}</span>`
}
function wave(n = 44, animated = false) {
  return `<span class="audio-bars ${animated ? 'wave-on' : ''}">${Array.from({ length: n }, (_, i) => `<i style="height:${Math.floor(16 + 76 * Math.abs(Math.sin(0.46 * i + 0.31) * Math.cos(0.13 * i + 0.3)))}%;animation-delay:-${(i % 9) * 0.081}s"></i>`).join('')}</span>`
}
const music = [
  ['Afterglow', 'Solstice', '01'],
  ['Ultraviolet', 'Blue Hour', '02'],
  ['Daybreak', 'Low Tide', '03'],
]
function recordArt(full = false) {
  const [track, album, no] = music[s.player]
  return `<div class="record cover${s.player} ${full ? 'large' : ''}" aria-label="${tr("Демонстрация плеера")}"><canvas class="silk" aria-hidden="true"></canvas>
 <div class="record-top"><b>${icon('audio-lines', 18)} aurora</b><span>${s.playing ? `<i></i>${tr("Эфир")}` : 'FM / ' + no}</span></div>
 <div class="track"><strong>${track}</strong><span>${album} &nbsp;·&nbsp; Ambient</span></div>
 <div class="transport">${btn('previous', 'skip-back', tr("Предыдущий эфир"), '', 17)}${btn('play', s.playing ? 'pause' : 'play', s.playing ? tr("Пауза") : tr("Включить"), 'play', 19)}${btn('next', 'skip-forward', tr("Следующий эфир"), '', 17)}${wave(full ? 72 : 54, s.playing)}${btn('louder', s.muted ? 'volume-x' : 'volume-2', tr("Звук"), '', 17)}</div></div>`
}
// Light projected through two pleated ribbons. Each layer has a warm edge
// and a violet reflection. Render once for the card, animate the active player.
function paintCover(canvas, phase = 0) {
  const ctx = canvas.getContext('2d')
  const ratio = canvas.clientWidth / Math.max(1, canvas.clientHeight)
  if (!ratio) return
  const w = 1120,
    h = Math.min(1800, Math.round(w / ratio))
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  ctx.setTransform(w, 0, 0, h, 0, 0)
  ctx.globalCompositeOperation = 'source-over'
  ctx.fillStyle = '#07060f'
  ctx.fillRect(0, 0, 1, 1)
  function glow(x, y, r, centre, end) {
    const f = ctx.createRadialGradient(x, y, 0, x, y, r)
    f.addColorStop(0, centre)
    f.addColorStop(1, end)
    ctx.fillStyle = f
    ctx.fillRect(0, 0, 1, 1)
  }
  glow(0.7, 0.47, 0.68, '#382675', '#1b0e3c00')
  glow(0.99, 0.1, 0.39, '#9b414b99', '#7d1b3200')
  ctx.globalCompositeOperation = 'lighter'
  for (let layer = 0; layer < 3; layer++) {
    const g = ctx.createLinearGradient(0, 0.1, 1, 0.28)
    const palette =
      layer === 1
        ? ['#060513', '#121244', '#4732de', '#7a40fb', '#967af2', '#ff604b', '#ffb754']
        : layer === 0
          ? ['#07041a', '#100948', '#3412bc', '#6084ff', '#ff875b', '#ff454b', '#f962ff']
          : ['#000000', '#140943', '#6948e4', '#4eabfb', '#aa8dff', '#ffe2d0', '#fa5332']
    const stops = [0, 0.23, 0.47, 0.59, 0.72, 0.86, 1]
    palette.forEach((v, i) => g.addColorStop(stops[i], v))
    ctx.strokeStyle = g
    for (let i = 0; i < 122; i++) {
      const t = i / 121,
        p = i % 4 === 0
      ctx.lineWidth = (p ? 1.18 : 0.64) / w
      ctx.globalAlpha =
        (0.11 + 0.17 * Number(p) + 0.41 * Math.exp(-((t - 0.38) ** 2) / 0.003) + 0.31 * t ** 6) *
        (layer === 2 ? 0.54 : 1)
      ctx.beginPath()
      const push = (x, y) => [x, (y - 0.44) * (ratio < 1 ? 0.73 : 1) + 0.44]
      const sin = Math.sin(phase + t * 2.7) * 0.036
      if (layer === 0) {
        ctx.moveTo(...push(-0.1, 0.64 + t * 0.28))
        ctx.bezierCurveTo(
          ...push(0.36, 0.88 - t * 0.68),
          ...push(0.38, -0.2 + t * 1.35 + sin),
          ...push(0.6, 0.44 + t * 0.07 + sin),
        )
        ctx.bezierCurveTo(
          ...push(0.79, 1.01 - 0.99 * t),
          ...push(0.69, 0.26 - 0.63 * t + sin),
          ...push(1.09, -0.26 + t * 0.71),
        )
      } else if (layer === 1) {
        ctx.moveTo(...push(-0.1, 0.08 + 0.58 * t))
        ctx.bezierCurveTo(
          ...push(0.15, 0.16 + t * 0.78),
          ...push(0.31, 1.22 - t * 0.19),
          ...push(0.58, 0.42 + 0.3 * t + sin),
        )
        ctx.bezierCurveTo(
          ...push(0.89, -0.47 + t * 1.45),
          ...push(0.82, 0.83 - 0.94 * t + sin),
          ...push(1.08, 0.8 - 0.6 * t),
        )
      } else {
        ctx.moveTo(...push(0.12, 1.1))
        ctx.bezierCurveTo(
          ...push(0.4, 1.11 - t * 0.67),
          ...push(0.5, 0.2 + t * 0.64 + sin),
          ...push(0.7, 0.48 - 0.18 * t),
        )
        ctx.bezierCurveTo(
          ...push(0.82, 0.36 - 0.26 * t),
          ...push(0.94, 0.05 + 0.99 * t + sin),
          ...push(1.09, 0.32 + 0.44 * t),
        )
      }
      ctx.stroke()
    }
  }
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
}
let ambient = null,
  animateCover = 0
function animateArt() {
  cancelAnimationFrame(animateCover)
  const node = $('.silk')
  if (!node) return
  let last = 0
  const tick = (time) => {
    if (!node.isConnected) return
    if (!last || time - last > 85) {
      paintCover(node, time * 0.001)
      last = time
    }
    if (s.playing && !matchMedia('(prefers-reduced-motion: reduce)').matches && !document.hidden)
      animateCover = requestAnimationFrame(tick)
  }
  tick(s.playing ? performance.now() : 0)
}
function sound() {
  if (ambient) {
    ambient.close().catch(() => {})
    ambient = null
  }
  if (s.muted || !s.playing) return
  try {
    ambient = new AudioContext()
    const master = ambient.createGain()
    master.gain.setValueAtTime(0, ambient.currentTime)
    master.gain.linearRampToValueAtTime(0.017, ambient.currentTime + 1)
    master.connect(ambient.destination)
    for (const [i, n] of [1, 1.5, 2, 2.5, 3].entries()) {
      const osc = ambient.createOscillator(),
        gain = ambient.createGain(),
        lfo = ambient.createOscillator(),
        amount = ambient.createGain()
      osc.frequency.value = [146.83, 110, 130.81][s.player] * n
      gain.gain.value = 0.5
      lfo.frequency.value = 0.11 + i * 0.046
      amount.gain.value = 0.41
      lfo.connect(amount).connect(gain.gain)
      osc.connect(gain).connect(master)
      osc.start()
      lfo.start()
    }
  } catch {
    toast(tr("Аудиовыход недоступен"))
  }
}
