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
  const other = 'riff:' + (await secondary.getAttribute('data-a')).slice(5)
  assert.notEqual(expected, other)
  // The Riff ID is local, even on a connected host advertising native IDs.
  await page.evaluate(() => {
    window.idLookups = 0
    const original = rpc
    rpc = (p, req) => {
      if (req.sessionId) window.idLookups++
      return original(p, req)
    }
  })
  const open = async (item) => {
    if (mobile) {
      await item.dispatchEvent('pointerdown', {pointerType:'touch',clientX:22,clientY:45})
      await menu.waitFor()
      await item.dispatchEvent('pointerup', {pointerType:'touch'})
    } else await item.click({button:'right'})
    await menu.locator('[data-a="lib-copy-session"]').waitFor()
    assert.deepEqual(await menu.locator('button').evaluateAll((buttons) =>
      buttons.filter((b) => /\bID\b/.test(b.textContent)).map((b) => b.dataset.a)), ['lib-copy-session'])
    assert.equal(await menu.locator('[data-a^="lib-copy-"]').count(), 1)
    assert.equal(await page.evaluate(() => window.idLookups), 0)
  }
  await open(target)
  assert.equal(await menu.evaluate((m) =>
    m.scrollWidth <= m.clientWidth + 1 &&
    Array.from(m.querySelectorAll('button')).every((b) => b.scrollWidth <= b.clientWidth + 1)), true)
  if (process.env.RIFF_SESSION_SHOTS)
    await menu.screenshot({path:'out/claude-qa/session-id-' + (mobile ? 'android' : 'mac') + '.png'})
  await click('lib-copy-session')
  assert.deepEqual(await page.evaluate(() => window.testClipboard), [expected])
  await open(secondary)
  await click('lib-copy-session')
  assert.deepEqual(await page.evaluate(() => window.testClipboard), [expected, other])
  assert.equal(await page.evaluate(() => current().id), before)
  assert.equal(await page.evaluate(() => {
    const p = peer(), c = current()
    return !riffSessionId(p, {...c, local:true}) && !riffSessionId(p, {...c, parent:'other'})
      && !riffSessionId(p, {...c, hostId:'other'}) && !riffSessionId(p, {...c, remote:'chat-hub-test'})
  }), true)
  await page.evaluate(() => { delete peer().snapshot.sessionIds })
  await open(target)
  await click('lib-copy-session')
  assert.deepEqual(await page.evaluate(() => window.testClipboard), [expected, other, expected])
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
  assert.deepEqual(await page.evaluate(() => window.testClipboard), [expected, other, expected, expected])
  console.log('PASS',mobile ? 'Android' : 'Mac','one Riff ID per chat, no provider lookup, old peer, no navigation')
}
