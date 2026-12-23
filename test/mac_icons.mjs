import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
const engine = process.argv[2] || 'webkit'
await pilot(engine, async ({ page, goto }) => {
  await page.addInitScript(() => {
    if (window === window.top)
      Object.defineProperty(window, 'webkit', {
        configurable: true,
        value: { messageHandlers: { host: { postMessage() {} }, chrome: { postMessage() {} } } },
      })
  })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await goto('dark')
  const press = (k) =>
    page
      .locator('[data-a="' + k + '"]')
      .first()
      .evaluate((n) => n.click())
  const animations = () =>
    page.evaluate(() =>
      [
        '.mac-avatar .hardware i',
        '.chat-row .provider',
        '.live-tasks .paper-sign',
        '.live-progress .run-orbit',
      ].map((q) => getComputedStyle($(q)).animationName),
    )
  assert.deepEqual(await animations(), ['mac-breathe', 'chat-tilt', 'write-sheet', 'mark-rotate'])
  await press('menu:settings')
  assert.equal(await page.locator('.motion-picker').count(), 0)
  await press('back')
  const menu = async (target = 'toggle:tasks') =>
    page
      .locator('[data-a="' + target + '"]')
      .first()
      .dispatchEvent('contextmenu')
  const ring = page.locator('.hub-button .assistant-mark')
  const railRing = page.locator('.rail [data-a="hub-open"] .assistant-mark')
  const ringState = (mark) => mark.evaluate((el) => {
    const { animationName, animationPlayState } = getComputedStyle(el)
    return [animationName, animationPlayState]
  })
  assert.equal(await ring.locator('ellipse').count(), 19)
  assert.equal(await ring.evaluate((el) => getComputedStyle(el).animationName), 'ring-turn')
  await press('left')
  assert.deepEqual(await ringState(railRing), ['ring-turn', 'running'])
  // Reading for ten seconds pauses the dense icon lists, but the only
  // Assistant shortcut in a foreground window should still be moving.
  await page.evaluate(() => document.documentElement.classList.add('riff-rest'))
  assert.deepEqual(await ringState(railRing), ['ring-turn', 'running'])
  await page.evaluate(() => window.riffKeyWindow(false))
  assert.deepEqual(await ringState(railRing), ['ring-turn', 'paused'])
  await page.evaluate(() => window.riffKeyWindow(true))
  assert.deepEqual(await ringState(railRing), ['ring-turn', 'running'])
  await press('left')
  assert.deepEqual(await ringState(ring), ['ring-turn', 'running'])
  for (const key of ['float', 'pulse', 'spin', 'none']) {
    await menu()
    await press('motion:' + key)
    assert.equal(await page.locator('#app').getAttribute('data-motion'), key)
    const anim = await animations()
    assert.equal(
      anim[1],
      { none: 'none', float: 'drift-mark', pulse: 'breathe-mark', spin: 'mark-rotate' }[key],
    )
    assert.equal(anim[2], 'none')
  }
  await press('left')
  assert.equal((await ringState(railRing))[0], 'none')
  await press('left')
  await goto('dark')
  assert((await animations()).every((n) => n === 'none'))
  await menu('hub-open')
  await press('motion:signature')
  const playState = () =>
    page.evaluate(() =>
      ['.hub-button .assistant-mark', '.mac-avatar .hardware i', '.chat-row .provider'].map(
        (q) => getComputedStyle($(q)).animationPlayState,
      ),
    )
  await page.evaluate(() => window.riffKeyWindow(false))
  assert.deepEqual(await playState(), ['paused', 'paused', 'paused'])
  await page.evaluate(() => window.riffKeyWindow(true))
  assert.deepEqual(await playState(), ['running', 'running', 'running'])
  assert.equal(await page.locator('#app').getAttribute('data-motion'), 'signature')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert((await animations()).every((n) => n === 'none'))
  await press('left')
  assert.equal((await ringState(railRing))[0], 'none')
  await press('left')
  await page.evaluate(() => {
    current().context = { used: 86808, window: 258400, estimated: true }
    draw()
  })
  await press('menu:contextUsage')
  const detail = page.locator('.context-detail')
  const value = (await detail.innerText()).replace(/\s+/g, ' ')
  assert.match(value, /34%.*86 808.*258 400.*171 592.*Токены/)
  assert.equal(await detail.locator('[role=progressbar]').getAttribute('aria-valuenow'), '33.6')
  assert(await detail.evaluate((el) => el.clientWidth === el.scrollWidth))
  const card = await page.evaluate(() => contextCard({ live: true, contextPct: 37 }))
  assert(!card.includes('200') && !card.includes('Токены'))
  console.log(
    engine,
    '· Motion choices persist, reduced motion respected, context reflects real counts',
  )
})
