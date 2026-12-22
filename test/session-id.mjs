import assert from 'node:assert/strict'

// Both profiles have the same title. Copy the non-selected one without
// changing the current conversation, its draft or its model.
export async function verifySessionID({ page, click, mobile = false }) {
  const before = await page.evaluate(() => {
    window.testClipboard = []
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (s) => window.testClipboard.push(s) }, configurable: true,
    })
    return current().id
  })
  if (mobile) await click('left')
  const target = page.locator('[data-a^="chat:"][data-a$=".chat-main"]:visible').first()
  const secondary = page.locator('[data-a^="chat:"][data-a$=".chat-shared"]:visible').first()
  const menu = page.locator('.menu-chatMenu:visible')
  const expected = 'riff:' + (await target.getAttribute('data-a')).slice(5)
  const open = async (item) => {
    if (mobile) {
      await item.dispatchEvent('pointerdown', {pointerType:'touch',clientX:22,clientY:45})
      await menu.waitFor()
      await item.dispatchEvent('pointerup', {pointerType:'touch'})
    } else await item.click({button:'right'})
    await menu.locator('[data-a="lib-copy-session"]').waitFor()
  }
  // Hold the ID response while the pointer is over the last action. A row
  // added under the pointer could replace a click with a different action.
  await page.evaluate(() => {
    const original = rpc
    rpc = async (p, req) => {
      if (!req.sessionId) return original(p, req)
      rpc = original
      const value = await original(p, req)
      await new Promise((resolve) => { window.releaseNativeId = resolve })
      return value
    }
  })
  await open(target)
  await page.waitForFunction(() => !!window.releaseNativeId)
  const actions = () => menu.evaluate((el) => ['lib-title', 'lib-copy-session', 'lib-delete'].map((a) =>
    el.offsetTop + el.querySelector('[data-a="' + a + '"]').offsetTop))
  const positions = await actions()
  await page.evaluate(() => window.releaseNativeId())
  const native = menu.locator('[data-a="lib-copy-native"]')
  await native.waitFor()
  assert.deepEqual(await actions(), positions, 'session response moved the menu actions')
  assert.match(await native.innerText(), /Claude/)
  assert.equal(await menu.evaluate((m) =>
    m.scrollWidth <= m.clientWidth + 1 &&
    Array.from(m.querySelectorAll('button')).every((b) => b.scrollWidth <= b.clientWidth + 1)), true)
  if (process.env.RIFF_SESSION_SHOTS)
    await menu.screenshot({path:'out/claude-qa/session-id-' + (mobile ? 'android' : 'mac') + '.png'})
  await click('lib-copy-session')
  assert.deepEqual(await page.evaluate(() => window.testClipboard), [expected])
  await open(secondary)
  await native.waitFor()
  assert.match(await native.innerText(), /Codex/)
  await click('lib-copy-native')
  assert.deepEqual(await page.evaluate(() => window.testClipboard), [expected, 'local-1234567'])
  assert.equal(await page.evaluate(() => current().id), before)
  assert.equal(await page.evaluate(() => {
    const p = peer(), c = current()
    return !riffSessionId(p, {...c, local:true}) && !riffSessionId(p, {...c, parent:'other'})
      && !riffSessionId(p, {...c, hostId:'other'}) && !riffSessionId(p, {...c, remote:'chat-hub-test'})
  }), true)
  // Simulate an older server. Never ask it to echo the full transcript as an ID.
  await page.evaluate(() => {
    const original = rpc
    rpc = (p, req) => {
      if (req.sessionId) throw Error('older host')
      return original(p, req)
    }
  })
  await open(target)
  assert.equal(await native.count(), 0)
  await click('lib-copy-session')
  assert.deepEqual(await page.evaluate(() => window.testClipboard), [expected,'local-1234567',expected])
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw Error('local origin') }
    document.execCommand = (cmd) => {
      if (cmd !== 'copy' || document.activeElement.tagName !== 'TEXTAREA') return false
      window.testClipboard.push(document.activeElement.value)
      return true
    }
  })
  await open(target)
  await click('lib-copy-session')
  assert.deepEqual(await page.evaluate(() => window.testClipboard), [expected,'local-1234567',expected,expected])
  console.log('PASS',mobile ? 'Android' : 'Mac','copy exact Riff and native session IDs, old peer, no navigation')
}
