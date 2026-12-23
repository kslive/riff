import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { pilot } from './pilot.mjs'

// Use real input. Setting scrollTop succeeds even when the WebKit frame
// ignores every wheel event on the first load of a sandboxed document.
const engine = process.argv[2] || 'webkit'
const phone = process.env.RIFF_ANDROID === '1'
await pilot(engine, async ({ page, goto }) => {
  await page.setViewportSize({ width: phone ? 390 : 1280, height: 840 })
  await goto('dark')
  await page.evaluate((phone) => {
    document.body.classList.add(phone ? 'android-mode' : 'mac-mode')
    s.popup = ''
    if (phone) closePanel()
    else showResults()
    const rows = Array.from({ length: 60 }, (_, i) => '<tr><td>' + (i + 1) + '</td><td>Report</td></tr>')
    const html =
      '<!doctype html><style>table{width:100%}td{height:80px}</style>' +
      '<h1>Results</h1><table>' +
      rows.join('') +
      '</table><footer>End of report</footer>'
    loadPublished = async () => new Blob([html], { type: 'text/html' })
    presentDoc(current(), 'D1')
  }, phone)
  const viewer = page.locator('#docslot iframe:not([aria-busy])')
  const doc = page.frameLocator('#docslot iframe').locator('body')
  const top = () => doc.evaluate((body) => body.ownerDocument.scrollingElement.scrollTop)
  async function waitForScroll(check, message) {
    for (let n = 0; n < 60; n++) {
      if (await check()) return
      await delay(35)
    }
    assert.fail(message)
  }
  const session = phone && engine === 'chromium' ? await page.context().newCDPSession(page) : null
  const scroll = async (delta) => {
    const box = await viewer.boundingBox()
    const x = box.x + box.width / 2
    const y = box.y + box.height * 0.85
    if (session) {
      const touch = (type, touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints })
      await touch('touchStart', [{ x, y }])
      for (let i = 1; i <= 6; i++) await touch('touchMove', [{ x, y: y - (delta * i) / 6 }])
      await touch('touchEnd', [])
    } else {
      await page.mouse.move(x, y)
      await page.mouse.wheel(0, delta)
    }
  }
  const start = async () => {
    await viewer.waitFor()
    await doc.locator('footer').waitFor({ state: 'attached' })
    assert.equal(await viewer.getAttribute('sandbox'), '')
    assert.equal(await viewer.evaluate((el) => el.contentDocument), null)
    assert.equal(await viewer.getAttribute('aria-hidden'), null)
    assert.equal(await viewer.getAttribute('tabindex'), null)
    assert.equal(await top(), 0)
    await scroll(360)
    await waitForScroll(async () => (await top()) > 0, 'HTML preview did not scroll')
  }
  await start()
  if (!phone) assert.ok(await page.locator('#plugslot iframe').isVisible())
  await page.evaluate(() => draw())
  assert.ok((await top()) > 0, 'refresh should not reset the document')
  await page.setViewportSize({ width: phone ? 360 : 1160, height: 810 })
  const atEnd = () =>
    doc.locator('footer').evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight + 1)
  if (session) {
    for (let i = 0; i < 12 && !(await atEnd()); i++) await scroll(540)
  } else await scroll(9000)
  await waitForScroll(atEnd, 'End of document is unreachable')
  await page.evaluate(() => action('doc-code:D1'))
  await page.locator('#docslot pre').waitFor()
  await page.evaluate(() => action('doc-code:D1'))
  await start()
  await page.evaluate(() => action('doc-focus:chat'))
  await page.locator('#draft').waitFor()
  await page.evaluate(() => action('doc-focus:D1'))
  await start()
  await session?.detach()
  console.log('PASS', engine, phone ? 'phone' : 'desktop', 'HTML input, redraw, last row and source toggle')
})
