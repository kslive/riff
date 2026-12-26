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
        cmd.op === 'peers' && location.hash.includes('server')
          ? { data: [{ name: 'Studio', host: 'test-room', address: '192.0.2.1:48376', server: true }] }
          : ['join', 'join_server'].includes(cmd.op)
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
  const desktopOnly = process.env.COVE_DESKTOP_ONLY === '1'
  for (const [width, height, mac] of desktopOnly
    ? [
        [1280, 790, true],
        [960, 620, true],
      ]
    : [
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
    assert.equal(await a('demo').count(), 0)
    await click('menu:settings')
    assert.equal(await page.locator('[data-a="demo"]').count(), 0)
    await click('back')
    await page.locator('.intro').waitFor()
    if (mac) {
      await page.evaluate(() => {
        localStorage.setItem('cove.dark', 'true')
      })
      await goto('desktop&demo', 'native')
      await page.evaluate(() => window.coveHostStarted())
      await page.locator('.intro').waitFor()
      assert.equal(await page.locator('html').evaluate((e) => e.classList.contains('dark')), true)
      assert.equal(
        await page.locator('body').evaluate((e) => getComputedStyle(e).backgroundColor),
        'rgb(0, 0, 0)',
      )
      assert.equal(await page.locator('.chat-row').count(), 0)
      await goto('desktop&server', 'native')
      await page.evaluate(() => window.coveHostStarted())
      await page.locator('.intro .ssh-peer').waitFor()
      assert.equal(await page.evaluate(() => window.events.includes('join_server')), false)
      await click('join-server:test-room')
      await page.locator('#join-help').filter({ hasText: 'Studio' }).waitFor()
      assert.match(
        await a('copy-invite-command').getAttribute('title'),
        /Riff Server\/bin\/riff-host" invite$/,
      )
      assert.equal(await page.locator('#join-code').inputValue(), '')
    }
  }
  if (!desktopOnly && engine === 'chromium') {
    // Both clients load the same native page. A positive control catches an
    // ignored gesture as well as an accidental zoom lock on other clients.
    const touch = await page.context().newCDPSession(page)
    await touch.send('Emulation.setDeviceMetricsOverride', {
      width: 393, height: 860, deviceScaleFactor: 2.75, mobile: true,
    })
    await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 })
    const pinch = async (mac) => {
      await goto(mac ? 'desktop' : '', 'native')
      if (mac) await page.evaluate(() => window.coveHostStarted())
      await page.locator('.intro').waitFor()
      assert.equal(await page.evaluate(() => visualViewport.scale), 1)
      await touch.send('Input.synthesizePinchGesture', {
        x: 196, y: 350, scaleFactor: 2, gestureSourceType: 'touch',
      })
      return page.evaluate(() => visualViewport.scale)
    }
    assert.ok((await pinch(true)) > 1, 'control page did not receive the pinch')
    assert.equal(await pinch(false), 1, 'pinch zoomed the Android shell')
    await click('menu:settings')
    await page.locator('.preferences').waitFor()
    await touch.detach()
  }
  console.log(
    engine,
    desktopOnly
      ? '· empty desktop, clean start and saved dark appearance'
      : '· empty desktop, Android QR entry, expired invite, clean start and saved dark appearance',
  )
})
