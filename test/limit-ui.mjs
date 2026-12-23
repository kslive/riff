import assert from 'node:assert/strict'

// Both clients address the paired secondary through the primary. Do not
// depend on the local Mac having its own quota reports or agent installation.
export async function verifyLimit({ page, click, mobile = false }) {
  const role = (name) => page.locator('[data-a="' + name + '"][role="checkbox"]:visible')
  const wait = (name, checked) => page.locator(
    '[data-a="' + name + '"][aria-checked="' + checked + '"]:not(:disabled):visible',
  ).waitFor()
  const capture = async (target, key) => {
    const rect = await target.boundingBox()
    assert.ok(rect && rect.x >= 0 && rect.x + rect.width <= page.viewportSize().width + 1)
    assert.ok(await target.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    if (process.env.RIFF_LIMIT_SHOTS)
      await target.screenshot({path: 'out/limit-' + (mobile ? 'android' : 'mac') + '-' + key + '.png'})
  }
  const send = async (text) => {
    await page.locator('#draft').fill(text)
    if (mobile) await click('send')
    else await page.locator('#draft').press('Enter')
  }
  await page.waitForFunction(() => current()?.loaded != null)
  await page.evaluate(() => {
    s.dark = true
    draw()
  })
  await send('quota-card')
  await wait('limit-continue', false)
  const card = page.locator('.limit-pause')
  assert.match(await card.textContent(), /Сброс лимита/)
  assert.doesNotMatch(await card.textContent(), /private-fixture/)
  await click('limit-continue')
  await wait('limit-continue', true)
  await page.mouse.move(2, 2)
  assert.equal(await page.evaluate(() => current().limitPause.selected), true)
  await capture(card, 'checked')
  await page.evaluate(() => action('usage'))
  await wait('limit-default', false)
  if (!(await page.evaluate(() => usageHost() === peer()))) {
    const ix = await page.evaluate(() => macs().indexOf(peer()))
    await click('usage-mac:' + ix)
  }
  await click('limit-default')
  await wait('limit-default', true)
  await page.mouse.move(2, 2)
  assert.ok(await page.evaluate(() => peer().snapshot.limitContinueSince > 0))
  assert.ok(await page.evaluate(() => ls.peers.find((p) => p.primary).snapshot.limitContinueSince === 0))
  await capture(page.locator('.menu-usage:visible'), 'usage')
  await click('dismiss')
  await click('limit-continue')
  await wait('limit-continue', false)
  await send('quota-card')
  await wait('limit-continue', true)
  assert.equal(await page.evaluate(() => current().limitPause.selected), null)
  assert.equal(await role('limit-continue').count(), 1)
  await page.evaluate(() => changeLanguage('en'))
  await wait('limit-continue', true)
  assert.match(await card.textContent(), /Continue automatically/)
  if (mobile) await page.setViewportSize({width: 320, height: 640})
  await capture(card, 'english')
  await send('manual')
  await page.waitForFunction(() => !current().working && !current().failed && current()?.messages.at(-1)?.text === 'ok-manual')
  assert.equal(await role('limit-continue').count(), 0)
  if (mobile) await click('left')
  await page.locator('[data-a^="chat:"][data-a$=".chat-main"]:visible').first().click()
  await page.waitForFunction(() => current()?.remote === 'chat-main' && current().loaded != null)
  await send('quota-unknown')
  await wait('limit-continue', false)
  assert.match(await card.textContent(), /Reset time unknown/)
  await capture(card, 'unknown')
  await page.evaluate(() => changeLanguage('ru'))
  await click('limit-continue')
  await wait('limit-continue', true)
  await capture(card, 'unknown-ru')
  console.log('PASS routed limit controls, host isolation, cancel, new cut, compact layout, manual continuation')
}
