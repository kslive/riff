import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
const engine = process.argv[2] || 'webkit'
await pilot(engine, async ({ page, goto, click }) => {
  await page.addInitScript(() => {
    if (window === window.top)
      Object.defineProperty(window, 'webkit', {
        configurable: true,
        value: { messageHandlers: { host: { postMessage() {} }, chrome: { postMessage() {} } } },
      })
  })
  await page.setViewportSize({ width: 1280, height: 840 })
  await goto('')
  const measure = () =>
    page.evaluate(() => {
      const size = (q) => parseFloat(getComputedStyle($(q)).fontSize)
      return [size('.thread'), size('#draft'), size('.chat-row')]
    })
  assert.deepEqual(await measure(), [12, 12, 11.5])
  await page.waitForFunction(() => frameLoaded)
  const metrics = await page.evaluate(() => {
    const size = (q) => parseFloat(getComputedStyle($(q)).fontSize)
    const h = (q) => $(q).getBoundingClientRect().height
    return [
      h('.sidebar footer'),
      h('.sidebar footer .icon'),
      h('.nav-tools .live-tasks'),
      size('.nav-tools .nav-tool'),
      h('.panel-top .live-progress'),
      size('.panel-picker b'),
      h('.panel-top'),
    ]
  })
  assert.deepEqual(metrics, [33, 14, 15, 12, 16, 12, 36])
  const panel = page.frameLocator('#plugslot iframe')
  await panel.locator('.hero-pct').first().waitFor()
  const panelSizes = await panel.locator('body').evaluate((el) => {
    const f = (q) => parseFloat(getComputedStyle(document.querySelector(q)).fontSize)
    return [
      f('.hero-pct b'),
      f('.row .name'),
      f('.hero-title'),
      document.querySelector('.head').offsetHeight,
      el.scrollWidth <= el.clientWidth,
    ]
  })
  assert.deepEqual(panelSizes, [17, 11.5, 12.5, 33, true])
  await click('menu:settings')
  assert((await page.locator('.preferences>header button').boundingBox()).x > 76)
  await click('font:-1')
  assert.deepEqual(await measure(), [11, 11, 11.5])
  await click('font:1')
  await click('back')
  await page.evaluate(() => {
    const c = current()
    for (const entry of chats()) {
      entry.status = 3
      entry.question = ''
      entry.note = ''
      entry.failed = false
      entry.local = entry !== c
    }
    openPanel('tasks')
    draw()
  })
  const frame = page.frameLocator('#plugslot iframe')
  const board = frame.locator('.lane:not(.collapsed) .lane-h')
  const folded = frame.locator('.lane.collapsed .strip')
  await board.nth(3).waitFor()
  assert.equal(await board.count(), 4)
  assert.equal(await folded.count(), 0)
  assert.equal(
    await board
      .first()
      .locator('.name')
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize)),
    11.5,
  )
  await frame.locator('[data-lane-toggle="needs_input"]').click()
  await page.waitForFunction(() => fromStore('taskLanes', {})['board.folded']?.includes('needs_input'))
  await goto('tasks')
  await page.evaluate(() => {
    openPanel('tasks')
    draw()
  })
  await folded.first().waitFor()
  assert.equal(await folded.count(), 1)
  await folded.first().click()
  await board.nth(3).waitFor()
  assert.equal(await board.count(), 4)
  console.log(engine, '· settings inset, independent 12px chat, open board, remembered manual fold')
})
