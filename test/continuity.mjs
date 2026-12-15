// Run on a desktop-size page with real animations. Test identities across refreshes
// in addition to still images. A screenshot does not catch a lost selection.
import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
const engine = process.argv[2] || 'webkit'
await pilot(engine, async ({ page, goto }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'dark' })
  await goto('dark')
  await page.waitForFunction(() => frameLoaded)
  const result = await page.evaluate(async () => {
    const sample = () => [
      $('aside.sidebar'),
      $('.topbar'),
      $('#tree'),
      $('#draft'),
      $('.toolpane'),
      $('#plugslot iframe'),
    ]
    const names = ['sidebar', 'tabs', 'tree', 'composer', 'panel', 'frame']
    const nodes = sample(),
      timings = []
    const f = nodes[5]
    const initialVersion = panelVersion
    const b = performance.now()
    const counts = nodes.map(() => 0)
    for (let i = 0; i < 36; i++) {
      const before = sample()
      const start = performance.now()
      draw()
      timings.push(performance.now() - start)
      sample().forEach((el, j) => {
        if (el !== before[j]) counts[j]++
      })
    }
    const took = Math.round(performance.now() - b)
    const redundantSends = panelVersion - initialVersion
    const anim = document.getAnimations().filter((a) => a.animationName === 'unfold').length
    const id = current().id
    const other = chats()[1]
    switchChat(other.id)
    draw()
    const stableNav = $('aside.sidebar') === nodes[0]
    const selection = current().id === other.id && $('.title').textContent.includes(other.title)
    switchChat(id)
    draw()
    closePanel()
    draw()
    openPanel('progress')
    draw()
    return {
      took,
      redundantSends,
      swaps: Object.fromEntries(names.map((n, i) => [n, counts[i]])),
      anim,
      stableNav,
      selection,
      retainedFrame: $('#plugslot iframe') === f,
      median: Number(timings.sort((a, b) => a - b)[18].toFixed(2)),
    }
  })
  console.log(engine, JSON.stringify(result))
  if (!process.env.COVE_BASELINE) {
    assert(Object.values(result.swaps).every((n) => n === 0))
    assert(result.selection && result.stableNav && result.retainedFrame)
    assert.equal(result.redundantSends, 0)
    // Compress only the panel's grace period. A quick reopen must cancel
    // disposal. After disposal, a fresh document must request current state.
    await page.evaluate(() => {
      const schedule = window.setTimeout.bind(window)
      window.setTimeout = (fn, ms, ...rest) => schedule(fn, ms === 20000 ? 40 : ms, ...rest)
      window.testFrame = $('#plugslot iframe')
      closePanel()
      draw()
      openPanel('progress')
      draw()
    })
    await page.waitForTimeout(100)
    assert(
      await page.evaluate(
        () => frameLoaded && window.testFrame === $('#plugslot iframe') && !retirePanel,
      ),
    )
    await page.evaluate(() => {
      closePanel()
      draw()
    })
    await page.waitForFunction(() => !frameLoaded && !frameKind && !$('#plugslot iframe'))
    await page.evaluate(() => {
      openPanel('progress')
      draw()
    })
    await page.waitForFunction(() => frameLoaded && $('#plugslot iframe') !== window.testFrame)
  }
})
