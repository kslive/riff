// Motion is decorative. Never let a WebView animation interrupt a write,
// delay a tap, change a scroll anchor, or play again on an acknowledgement.
function motionAllowed() {
  return (
    !document.hidden &&
    windowActive &&
    iconMotion() !== 'none' &&
    !matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}
function arrive(el, from, duration = 175) {
  if (!el?.animate || !motionAllowed()) return
  try {
    el.animate([from, {}], { duration, easing: 'cubic-bezier(.2,.72,.24,1)' })
  } catch {
    // Older WebViews can reject individual keyframe properties.
  }
}
function presentOutgoing(item) {
  if (item.queued) return
  // Only fresh sends reach this path. Scrolling through saved messages or
  // reloading the history must never replay the entrance.
  const row = $('.outgoing[data-keep="sending-' + CSS.escape(item.nonce) + '"]')
  arrive(
    row,
    {
      transform: 'translateX(4px)',
      backgroundColor: 'color-mix(in srgb, var(--blue) 14%, var(--tint))',
    },
    205,
  )
}
