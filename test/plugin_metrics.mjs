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
  // A single stream of provider limits and panel readings, including the
  // narrowest desktop sidebar. Check both numeric modes and a changing count.
  await page.evaluate(async () => {
    closePanel()
    s.popup = ''
    await document.fonts.ready
    const p = hostOf(current())
    const rows = [
      { provider: 'Codex', windows: [{ hours: 5, remaining: 41 }] },
      { provider: 'Kimi', windows: [{ hours: 168, remaining: 100 }] },
      { provider: 'DeepSeek', balance: 24.86, currency: 'USD', windows: [] },
      { provider: 'Claude', windows: [{ hours: 5, remaining: 79 }] },
      { provider: 'GLM 2 of 5', windows: [{ hours: 0, remaining: 40 }] },
    ]
    samples.splice(0, samples.length, ...rows.map((r, i) => ({ ...r, id: 'm' + i, account: '' })))
    for (const q of rows)
      if (!p.profiles.some((f) => f.label === q.provider))
        p.profiles.push({ label: q.provider, id: q.provider })
    p.samplePlugins = [
      {
        id: 'build',
        title: 'Build monitor',
        version: 1,
        rows: [],
        icon: 'activity',
        metrics: [
          { id: 'rate', label: 'Throughput', short: 'Темп', unit: ' шт/с', value: 1234.5 },
          { id: 'busy', label: 'Load', short: 'CPU', unit: '%', value: 100 },
        ],
      },
    ]
    remember(
      'pins.' + p.host,
      rows.map((q, i) => 'm' + i + '.0'),
    )
  })
  for (const width of [201, 224, 240, 290, 370]) {
    for (const used of [true, false]) {
      for (const n of [1, 2]) {
        const layout = await page.evaluate(
          ({ width, used, n }) => {
            s.leftSize = width
            s.used = used
            remember(
              'metrics.' + hostOf(current()).host,
              ['ext.build.rate', 'ext.build.busy'].slice(2 - n),
            )
            draw()
            const root = $('.pinned')
            const items = [...root.querySelectorAll('.pin-mini, .pin-reading')]
            const bottom = items.slice(-2).map((v) => v.getBoundingClientRect())
            return {
              count: items.length,
              ratio: items[4].innerText.trim(),
              percent: items[0].innerText.trim(),
              aligned: Math.abs(bottom[0].y - bottom[1].y) <= 1 && bottom[0].right < bottom[1].x,
              compact: root.scrollHeight <= 37 && root.scrollWidth === root.clientWidth,
              visible: items.every(
                (v) => v.querySelector('strong').scrollWidth <= v.querySelector('strong').clientWidth,
              ),
            }
          },
          { width, used, n },
        )
        assert.deepEqual(
          layout,
          {
            count: 5 + n,
            ratio: '2/5',
            percent: used ? '59%' : '41%',
            aligned: true,
            compact: true,
            visible: true,
          },
          JSON.stringify({ width, used, n, layout }),
        )
      }
    }
  }
  await click('usage')
  const count = a('pin-limit:4')
  assert.equal(await count.locator('b').textContent(), '2/5')
  assert.equal(await count.locator('.window-title').textContent(), 'Доступно')
  assert.equal(await count.locator('.gauge i').evaluate((e) => e.style.width), '40%')
  await click('usage-units')
  assert.equal(await count.locator('b').textContent(), '2/5')
  assert.equal(await count.getAttribute('aria-pressed'), 'true')
  await page.evaluate(() => {
    for (const provider of ['Example 0 из 3', 'Example 0 of 3', 'Example 0/3']) {
      const row = { provider, windows: [{ hours: 0, remaining: 0 }] }
      if (remaining(usageReport(row).windows[0]) !== '0/3') throw Error(provider)
      if (row.windows[0].count) throw Error('Mutated host data')
    }
    for (const [provider, hours] of [
      ['Example 4 of 3', 0],
      ['Example 2 of 5', 5],
      ['Example 0 of 3', 0],
      ['Example 0 of 0', 0],
      ['Example 0.4', 0],
    ]) {
      const row = { provider, windows: [{ hours, remaining: 40 }] }
      if (usageReport(row) !== row) throw Error('Misread ' + provider)
    }
    const w = { hours: 0, remaining: 25, count: { available: 1, total: 4 } }
    if (remaining(w) !== '1/4' || remaining(w, true) !== '1/4') throw Error('Explicit count')
  })
  await page.evaluate(async () => {
    s.popup = ''
    const p = hostOf(current())
    s.used = true
    samples.splice(
      4,
      1,
      ...['1', '2', '3'].map((account, i) => ({
        id: 'group' + i,
        provider: 'GLM',
        account,
        windows: [{hours: 168, remaining: 0}],
      })),
    )
    p.profiles.push({label: 'GLM', id:'GLM'})
    remember('pins.' + p.host, samples.map((q) => q.id + '.0'))
    remember('metrics.' + p.host, ['ext.build.busy'])
    await document.fonts.ready
    for (const width of [201, 202, 217, 224, 228, 230, 240, 253, 256, 257, 264, 272, 290, 330, 370]) {
      s.leftSize = width
      draw()
      const root = $('.pinned')
      const boxes = [...root.querySelectorAll('.pin-mini, .pin-reading')].map((e) => e.getBoundingClientRect())
      const issues = []
      const grouped = boxes.slice(4)
      if (grouped.length !== 4 || root.querySelectorAll('.pin-accounts .provider').length !== 1)
        issues.push('bad group')
      if (!grouped.every((r) => Math.abs(r.y - grouped[0].y) <= 1)) issues.push('split group')
      if (root.scrollWidth > root.clientWidth || root.scrollHeight > 37) issues.push('overflow')
      for (let i=1;i<boxes.length;i++) {
        const [prev,next] = [boxes[i-1],boxes[i]]
        if (Math.abs(prev.y-next.y)>1) continue
        const space = next.x-prev.right
        if (space<4 || space>17) issues.push('uneven gap ' + space)
      }
      if (issues.length) throw Error(JSON.stringify({width,issues,boxes:boxes.map(r=>[r.x,r.y,r.width])}))
    }
  })
  // Resize the live sidebar without drawing the reports again. Adding room
  // for gauges must never push a reading onto an extra line.
  await page.evaluate(() => {
    const p = hostOf(current())
    remember('pins.' + p.host, samples.slice(0, 4).map((q) => q.id + '.0'))
    remember('metrics.' + p.host, ['ext.build.busy'])
    for (const load of [0, 100]) {
      p.samplePlugins[0].metrics.find((m) => m.id === 'busy').value = load
      s.leftSize = 201
      draw()
      const root = $('.pinned')
      const items = [...root.querySelectorAll('.pin-mini, .pin-reading')]
      if (items.length !== 5) throw Error('Missing a pin')
      const counts = []
      const measure = (width) => {
        app.style.setProperty('--lw', width + 'px')
        const boxes = items.map((item) => item.getBoundingClientRect())
        const rows = new Set(boxes.map((r) => Math.round((r.y - boxes[0].y) / 8))).size
        const check = (ok, issue) => {
          if (!ok) throw Error(JSON.stringify({ width, load, issue, rows }))
        }
        check(root.scrollWidth <= root.clientWidth && rows <= 2, 'overflow')
        check(Math.abs(boxes[3].y - boxes[4].y) <= 1, 'orphan metric')
        if (width >= 320) check(rows === 1, 'unnecessary wrap')
        for (const item of items) {
          const value = item.querySelector('strong')
          check(value.scrollWidth <= value.clientWidth, 'clipped value')
          const gauge = item.querySelector('.gauge')
          if (!gauge) continue
          if (gauge.offsetWidth) check(gauge.offsetWidth >= 8, 'tiny bar')
          else {
            const icon = item.querySelector('.provider').getBoundingClientRect()
            check(value.getBoundingClientRect().x - icon.right <= 5, 'empty bar space')
          }
        }
        return rows
      }
      for (let width = 201; width <= 372; width++) {
        const rows = measure(width)
        if (rows > counts.at(-1)) throw Error('New row at ' + width)
        counts.push(rows)
      }
      for (let width = 372; width >= 201; width--)
        if (measure(width) !== counts.pop()) throw Error('Unstable row count at ' + width)
    }
  })
  console.log(
    engine,
    '· plugin readings, keyboard pinning, identity, host isolation, values and escaping',
  )
})
