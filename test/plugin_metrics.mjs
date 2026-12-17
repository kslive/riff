import assert from 'node:assert/strict'
import { pilot } from './pilot.mjs'
const engine = process.argv[2] || 'webkit'

await pilot(engine, async ({ page, goto, click, a }) => {
  await goto('dark')
  await page.evaluate(() => {
    closePanel()
    s.popup = ''
    s.leftSize = 201
    const reports = () => [
      {
        id: 'build.stats',
        title: 'Сборки',
        version: 1,
        rows: [],
        icon: 'activity',
        color: '#56a7ff',
        metricsAt: Date.now(),
        metrics: [
          { id: 'busy', label: 'Загрузка', short: 'CPU', value: 42, unit: '%' },
          { id: 'jobs', label: 'Очередь', value: 0 },
          { id: 'delay', label: 'Ожидание', short: 'Пауза', value: null, unit: 'с' },
        ],
      },
      {
        id: 'run',
        title: 'Checks',
        version: 1,
        rows: [],
        metrics: [{ id: 'busy', label: "Runner's <b>name</b>", value: 2, unit: '<i>' }],
      },
    ]
    for (const host of macs().slice(0, 2)) host.samplePlugins = reports()
    draw()
  })
  const starting = await page.evaluate(() => usagePins(activeMac()).map((p) => p.key))
  assert.equal(await page.locator('.pin-reading').count(), 0)
  await click('usage')
  const busy = 'usage-metric:ext.build.stats.busy'
  const queue = 'usage-metric:ext.build.stats.jobs'
  const other = 'usage-metric:ext.run.busy'
  assert.equal(await page.locator('.plugin-reading').count(), 4)
  assert.equal(await a(other).locator('.window-title').textContent(), "Runner's <b>name</b>")
  assert.equal(await a(other).locator('i').count(), 0)
  assert.equal(await a('usage-metric:ext.build.stats.delay').locator('b').textContent(), '—')
  await click(queue)
  await a(busy).press('Enter')
  assert.equal(await a(busy).getAttribute('aria-pressed'), 'true')
  assert.equal(await a(other).getAttribute('aria-pressed'), 'false')
  assert.deepEqual(await page.locator('.pin-reading strong').allTextContents(), ['0', '42%'])
  await click('usage-units')
  assert.equal(await a(busy).locator('b').textContent(), '42%')
  assert.deepEqual(await page.evaluate(() => usagePins(activeMac()).map((p) => p.key)), starting)
  assert.equal(await page.evaluate(() => macPins(activeMac(), 'limits', null)), null)
  await click('usage-mac:1')
  assert.equal(await a(busy).getAttribute('aria-pressed'), 'false')
  await click('usage-mac:0')
  await page.evaluate(() => {
    const panel = usageHost().samplePlugins[0]
    panel.metrics[0].value = 75.5
    panel.metrics.reverse()
    panel.title = 'Новая сборка'
    panel.version++
    draw()
  })
  assert.equal(await a(busy).getAttribute('aria-pressed'), 'true')
  assert.deepEqual(await page.locator('.pin-reading strong').allTextContents(), ['0', '75,5%'])
  await click(busy)
  assert.deepEqual(await page.locator('.pin-reading strong').allTextContents(), ['0'])
  await page.evaluate(() => {
    activeMac().samplePlugins = []
    draw()
  })
  assert.equal(await page.locator('.plugin-pins, .metric-heading').count(), 0)
  assert.deepEqual(await page.evaluate(() => usagePins(activeMac()).map((p) => p.key)), starting)
  console.log(
    engine,
    '· plugin readings, keyboard pinning, identity, host isolation, values and escaping',
  )
})
