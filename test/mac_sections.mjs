import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
const engine = process.argv[2] || 'webkit'
await pilot(engine, async ({ page, goto }) => {
  await page.setViewportSize({ width: 1150, height: 745 })
  await goto('dark')
  await page.evaluate(() => {
    ;(() => {
      Object.defineProperty(window, 'webkit', {
        configurable: true,
        value: { messageHandlers: { host: { postMessage() {} }, chrome: { postMessage() {} } } },
      })
      document.body.classList.add('mac-mode')
      s.leftSize = 201
      closePanel()
      s.popup = ''
      const names = ['Main', 'Studio', 'Mac mini'],
        folders = ['Майн', 'Сайт', 'Тесты'],
        titles = ['здарова', 'Новый чат', 'Ревью', 'Бета'],
        providers = ['Codex', 'Codex', 'Claude', 'Kimi']
      demoMacs.length = 3
      demos.length = 4
      demos.forEach((v, i) => {
        const j = [0, 0, 1, 2][i]
        Object.assign(v, {
          title: titles[i],
          provider: providers[i],
          hostId: demoMacs[j].host,
          hostLabel: names[j],
          updated: Date.now() - [37, 43, 12, 25][i] * 60000,
          status: 3,
          question: '',
          failed: false,
          permission: null,
          parent: null,
        })
      })
      demoMacs.forEach((p, i) => {
        const id = 'group' + i
        applyOrg(p, {
          identity: {
            name: names[i],
            kind: i === 2 ? 'mini' : 'notebook',
            color: swatches[[4, 2, 0][i]],
          },
          folders: [{ id, name: folders[i], pinned: !i, parent: '', icon: 'folder' }],
          chats: Object.fromEntries(
            demos.filter((c) => c.hostId === p.host).map((c) => [localKey(c), id]),
          ),
        })
      })
      draw()
    })()
  })
  const click = (k) =>
    page
      .locator('[data-a="' + k + '"]')
      .first()
      .evaluate((n) => n.click())
  for (const width of [201, 235, 264, 370]) {
    const v = await page.evaluate((width) => {
      s.leftSize = width
      draw()
      const rect = (q) => $(q).getBoundingClientRect()
      const font = (q) => parseFloat(getComputedStyle($(q)).fontSize)
      if (!(
        font('.mac-label') > font('.group-name') &&
        font('.group-name') > font('.chat-row') &&
        rect('.mac-row .hardware').width <= 16
      ))
        throw new Error('Sidebar hierarchy')
      if (
        $$('.pin-mini').length !== 4 ||
        rect('.pinned').height > 16 ||
        $('.pinned').scrollWidth > $('.pinned').clientWidth
      )
        throw new Error('Expected single row of four quotas')
      return [
        $$('.mac-group').length,
        rect('.chat-row').height,
        rect('.group-top').height,
        rect('.mac-row').height,
        rect('.sidebar-top .add-mac').x >= 82,
        rect('.sidebar-top [data-a="create"]').right < rect('.sidebar').right,
        $('#tree').scrollWidth === $('#tree').clientWidth,
        !!$('.inside-folder .chat-link[draggable=true]'),
      ]
    }, width)
    assert.deepEqual(v, [3, 24, 24, 27, true, true, true, true])
  }
  await page.setViewportSize({ width: 1150, height: 612 })
  await page.evaluate(() => {
    s.leftSize = 201
    const host = hostOf(current())
    const key = 'pins.' + host.host
    const previous = samples.map((q) => q.windows[0]?.remaining)
    for (const q of samples) if (q.windows[0]) q.windows[0].remaining = 100
    draw()
    if ($('.pinned').offsetHeight > 16 || $('.pinned').scrollWidth > $('.pinned').clientWidth)
      throw Error('100% row wraps')
    samples.forEach((q, i) => {
      if (q.windows[0]) q.windows[0].remaining = previous[i]
    })
    remember(key, ['s0.5h', 's0.168h'])
    draw()
    if (
      $$('.pinned .provider').length !== 1 ||
      $('.pinned').innerText.replace(/\s/g, '') !== '172%5ч61%7д'
    )
      throw Error('Distinct periods, one account')
    remember(key, [])
    draw()
    if (!$('.usage-title').offsetHeight) throw Error('No usage opener with no pins')
    remember(key, null)
    draw()
  })
  await page.setViewportSize({ width: 1150, height: 745 })
  await click('lib-fold:0:group0')
  assert.equal(await page.locator('.chat-row').count(), 2)
  await click('lib-fold:0:group0')
  await click('fold:1')
  assert.equal(await page.locator('.chat-row').count(), 3)
  await click('fold:1')
  assert.equal(await page.locator('.chat-row').count(), 4)
  await click('chat:run1')
  assert.equal(await page.locator('.chat-row.active .grow').textContent(), 'Новый чат')
  await click('usage')
  assert.equal(await page.locator('.usage-macs .host-option').count(), 3)
  await click('usage-units')
  assert.equal(await page.locator('.use-units').getAttribute('aria-pressed'), 'true')
  await click('usage-mac:1')
  assert.equal(await page.locator('.usage-macs .selected .grow').textContent(), 'Studio')
  await click('usage-mac:0')
  await click('usage-units')
  await page.evaluate(() => {
    ;(() => {
      const p = hostOf(current()),
        c = current(),
        now = Date.now()
      ls.peers = [p]
      ls.runs = [c]
      s.live = true
      p.local = true
      p.profiles = [
        { id: 'omp-zai', model: 'zai/glm-5.4', label: 'GLM', tools: 'omp' },
        { id: 'omp-deepseek', tools: 'omp', label: 'DeepSeek', model: 'deepseek-api/deepseek-flash' },
        { id: 'claude', tools: 'claude', label: 'Claude' },
      ]
      p.snapshot = {
        usage: {
          at: now,
          reports: [
            ['Codex', [[168, 77, 9380]]],
            [
              'Kimi',
              [
                [5, 92, 155],
                [720, 99.3, 42370, 'total'],
                [720, 99.4, 42370, 'code'],
              ],
            ],
            [
              'GLM',
              [
                [5, 95.1, 216],
                [168, 26, 2025],
              ],
            ],
          ].map(([provider, v], i) => ({
            id: 'm' + i,
            provider,
            account: i ? '1' : '',
            at: now,
            windows: v.map(([hours, remaining, minutes, kind]) => ({
              hours,
              remaining,
              reset: now + minutes * 60000,
              kind,
            })),
          })),
        },
        panels: [],
        runs: [],
      }
      s.popup = 'usage'
      s.usageHost = p.host
      overlay()
    })()
  })
  const compact = await page.evaluate(() => {
    const box = $('.menu-usage').getBoundingClientRect(),
      anchor = $('.usage-entry').getBoundingClientRect()
    return {
      fits: box.width === 394 && box.height < 290 && box.bottom <= anchor.top && box.left < 24,
      noHeader: !$('.usage-macs'),
      data: $$('.window-row').map((el) => el.innerText),
      widthOk: $$('.window-row').every((el) => el.scrollWidth === el.clientWidth),
    }
  })
  assert(compact.fits && compact.noHeader && compact.widthOk, JSON.stringify(compact))
  assert.equal(compact.data.length, 6)
  assert.match(compact.data[2], /Мес. · все[\s\S]*99,3%/)
  assert.match(compact.data[3], /Мес. · код[\s\S]*99,4%/)
  await page.evaluate(() => {
    const p = usageHost()
    rpc = async (_, msg) => ({ limits: [msg.item] })
    return doUsage('pin-limit', '3')
  })
  assert(await page.evaluate(() => usagePins(usageHost())[0]?.kind === 'code'))
  assert(
    await page.evaluate(() => {
      const p = usageHost()
      p.snapshot.usage.reports[1].windows.reverse()
      return usagePins(p)[0]?.kind === 'code'
    }),
  )
  const money = await page.evaluate(() => {
    const p = usageHost()
    p.snapshot.pins = {}
    const reports = p.snapshot.usage.reports
    reports.push({
      id: 'extra',
      provider: 'Claude',
      account: '1',
      at: Date.now(),
      windows: [{ hours: 5, remaining: 100 }],
    })
    reports.push({
      id: 'deepseek-balance',
      provider: 'DeepSeek',
      account: '1',
      at: Date.now(),
      currency: 'USD',
      balance: 18.42,
      windows: [],
    })
    s.used = true
    s.leftSize = 201
    s.popup = 'usage'
    draw()
    const detail = $('.has-balance')
    const result = [
      $('.pinned').innerText,
      detail.innerText,
      detail.scrollWidth === detail.clientWidth,
      $('.pinned').scrollWidth <= $('.pinned').clientWidth,
    ]
    p.snapshot.pins = { limits: ['deepseek-balance.balance'] }
    reports.at(-1).balance = 0
    reports.at(-1).currency = 'CNY'
    result.push(usagePins(p).map((v) => remaining(v)))
    return result
  })
  assert.match(money[0], /\$18\.42/)
  assert.match(money[1], /Баланс[\s\S]*\$18\.42/)
  assert.deepEqual(money.slice(2), [true, true, ['CN¥0.00']])
  console.log(
    engine,
    '· D sections, folding, switching, compact quota rows, stable pins, DeepSeek USD & CNY balance',
  )
})
