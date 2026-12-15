import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
const engine = process.argv[2] || 'webkit'
await pilot(engine, async ({ page, goto }) => {
  await page.addInitScript(() => {
    if (window !== window.top) return
    window.shareEvents = []
    Object.defineProperty(window, 'webkit', {
      configurable: true,
      value: {
        messageHandlers: {
          host: {
            postMessage(q) {
              window.shareEvents.push(q)
            },
          },
        },
      },
    })
  })
  for (const [width, height, hash] of [
    [1280, 790, 'welcome'],
    [795, 594, 'welcome&dark'],
    [348, 410, 'welcome'],
  ]) {
    await page.setViewportSize({ width, height })
    await goto(hash)
    await page.evaluate(() =>
      window.coveSetup({
        name: 'Mac Mini',
        interfaces: [
          { kind: 'lan', address: '192.0.2.1' },
          { kind: 'local', address: '127.0.0.1' },
        ],
      }),
    )
    const form = page.locator('#sharing')
    const fit = () =>
      form.evaluate((e) => e.scrollWidth <= e.clientWidth + 1 && e.clientHeight <= innerHeight)
    assert(await fit(), 'Mac setup at ' + width)
    assert(await form.locator('#share-next').isDisabled())
    assert.deepEqual(
      await form
        .locator('[role=switch]')
        .evaluateAll((inputs) => inputs.map((input) => [input.name, input.checked])),
      [
        ['primary', true],
        ['agents', true],
        ['devices', true],
      ],
    )
    assert(!(await page.evaluate(() => window.shareEvents.some((q) => q.op === 'start'))))
    await form.locator('[data-sharing=folder]').click()
    await page.evaluate(() => window.coveFolderPicked('Example project '.repeat(7)))
    assert(await fit(), 'Long folder name at ' + width)
    await form.locator('#share-next').click()
    assert.deepEqual(await page.evaluate(() => window.shareEvents.at(-1)), {
      op: 'start',
      name: 'Mac Mini',
      index: 0,
      primary: true,
      agents: true,
      devices: true,
    })
    await page.evaluate(() => window.coveShareError('Сеть недоступна'))
    await form.locator('input[name=devices]').uncheck()
    await form.locator('select').selectOption('1')
    assert(await form.locator('input[name=primary]').isDisabled())
    await form.locator('#share-next').click()
    assert.deepEqual(await page.evaluate(() => window.shareEvents.at(-1)), {
      op: 'start',
      name: 'Mac Mini',
      index: 1,
      primary: false,
      agents: true,
      devices: false,
    })
    await page.evaluate(() => window.coveShareError('Сеть недоступна'))
    await form.locator('select').selectOption('0')
    await form.locator('input[name=agents]').uncheck()
    await form.locator('#share-next').click()
    assert.deepEqual(await page.evaluate(() => window.shareEvents.at(-1)), {
      op: 'start',
      name: 'Mac Mini',
      index: 0,
      primary: true,
      agents: false,
      devices: false,
    })
    await page.evaluate(() => window.coveInvite({ name: 'Mac Mini', seconds: 120 }))
    await page.waitForFunction(() => window.shareEvents.some((q) => q.op === 'rect' && q.width > 120))
    assert(await fit())
    const copy = form.locator('[data-sharing=copy]')
    await copy.click()
    assert(await page.evaluate(() => window.shareEvents.some((q) => q.op === 'copy')))
    await page.evaluate(() => window.coveInviteEnd(true))
    await form.getByText('Устройство подключено').waitFor()
    assert(await copy.isDisabled())
    await form.locator('[data-sharing=refresh]').click()
    await page.evaluate(() => window.coveInvite({ name: 'Mac Mini', seconds: 0.01 }))
    await form.getByText('Срок кода истёк').waitFor()
    assert(await copy.isDisabled())
    await page.keyboard.press('Escape')
    await form.waitFor({ state: 'hidden' })
    assert.equal(await page.evaluate(() => window.shareEvents.at(-1).op), 'close')
  }
  console.log(engine, '· LAN / local, folder grant, QR placement, copy, redemption, renewal and expiry')
})
