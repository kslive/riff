import assert from 'node:assert/strict'

// Both bridges run this against the same plugin fixture on a routed Mac.
export async function verifyMetrics(page, click, mobile = false) {
  const hasMetrics = await page.evaluate(() => peer().snapshot.panels.some((p) => p.metrics))
  if (!hasMetrics && process.argv[3]) return // Also run the bridge suite against older hosts.
  assert.ok(hasMetrics)
  const open = async () => {
    if (mobile) await click('left')
    await click('usage')
  }
  await open()
  const row = page.locator('.plugin-reading').first()
  assert.equal(await row.getAttribute('aria-pressed'), 'false')
  assert.equal(await row.locator('b').textContent(), '—')
  await row.click()
  await page.waitForFunction(() => $('.plugin-reading')?.getAttribute('aria-pressed') === 'true')
  await click('dismiss')
  await page.locator('.panel-ref').filter({ hasText: 'Ревью' }).last().click()
  const frame = page.frameLocator('#plugslot iframe')
  await frame.getByText('Проверить экран телефона', { exact: true }).click()
  await page.waitForFunction(() => peer()?.snapshot?.panels.some((v) => v.metrics?.[0].value === 0))
  await click('close')
  await open()
  assert.equal(await row.getAttribute('aria-pressed'), 'true')
  assert.equal(await row.locator('b').textContent(), '0')
  await row.click()
  await page.waitForFunction(() => $('.plugin-reading')?.getAttribute('aria-pressed') === 'false')
  await click('dismiss')
  console.log('PASS routed plugin pin, missing value, live worker save, updated reading and unpin')
}
