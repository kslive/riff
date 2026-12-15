import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'

const engine = process.argv[2] || 'chromium'
await pilot(engine, async ({ page, goto, a, click }) => {
  // Only test the native bridge boundary. Real encrypted pairing and the next
  // request are covered by live.mjs and network.py, respectively.
  await page.route('**/native?*', async (route) => {
    const response = await route.fetch()
    const html = (await response.text()).replace(
      '<head>',
      '<head><meta name="cove-native" content="synthetic">',
    )
    await route.fulfill({ response, body: html })
  })
  await page.addInitScript(() => {
    if (window !== window.top) return
    window.events = []
    const post = ({ id, message }) => {
      const cmd = JSON.parse(message)
      const result =
        cmd.op === 'join'
          ? { error: 'expired' }
          : { data: cmd.op === 'ota_check' ? { current: 1, version: 'local', disabled: true } : [] }
      window.events.push(cmd.op)
      queueMicrotask(() => window.coveReply(id, JSON.stringify(result)))
    }
    if (location.hash.includes('desktop')) {
      Object.defineProperty(window, 'webkit', {
        configurable: true,
        value: {
          messageHandlers: {
            host: {
              postMessage() {
                window.events.push('setup')
              },
            },
            cove: { postMessage: post },
          },
        },
      })
    } else {
      window.CoveAndroid = {
        appearance() {},
        send(ticket, id, message) {
          if (ticket === 'synthetic') post({ id, message })
        },
        scan(ticket) {
          if (ticket === 'synthetic') {
            window.events.push('scan')
            setTimeout(() => window.coveScan('cove1/demo-expired'), 20)
          }
        },
      }
    }
  })
  for (const [width, height, mac] of [
    [1280, 790, true],
    [1030, 720, false],
    [344, 760, false],
    [720, 364, false],
  ]) {
    await page.setViewportSize({ width, height })
    await goto(mac ? 'desktop' : '', 'native')
    if (mac) await page.evaluate(() => window.coveHostStarted())
    await page.locator('.intro').waitFor()
    assert.equal(await page.locator('.chat-row, #tree, .main, #xterm .xterm').count(), 0)
    assert.equal(await page.locator('.intro').evaluate((el) => el.scrollWidth - el.clientWidth), 0)
    if (mac) {
      await click('host')
      assert.equal(await page.evaluate(() => window.events.filter((e) => e === 'setup').length), 1)
    } else {
      await click('scan')
      await page.locator('#join-help').filter({ hasText: 'Проверь сеть' }).waitFor()
      assert.deepEqual(
        await page.evaluate(() => window.events.filter((e) => ['scan', 'join'].includes(e))),
        ['scan', 'join'],
      )
      await page.evaluate(() => back())
    }
    await click('menu:settings')
    await page.locator('.preferences').waitFor()
    assert.equal(await page.locator('.pref-content [data-a="pair"]').count(), 1)
    await click('back')
    await click('demo')
    await page.locator('#draft').waitFor()
    if (!(await a('menu:settings').count())) await click('left')
    await click('menu:settings')
    await click('demo')
    await page.locator('.intro').waitFor()
  }
  console.log(engine, '· empty desktop, Android QR entry, expired invite, example and back')
})
