import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'

const mobile = !!process.env.RIFF_ANDROID
await pilot(process.argv[2] || 'webkit', async ({ page, goto, click }) => {
  if (mobile) await page.setViewportSize({ width: 360, height: 800 })
  await goto('dark')
  await page.evaluate((mobile) => {
    if (!mobile) {
      Object.defineProperty(window, 'webkit', {
        configurable: true,
        value: { messageHandlers: { host: { postMessage() {} }, chrome: { postMessage() {} } } },
      })
      document.body.classList.add('mac-mode')
    } else document.body.classList.add('android-mode')
    closePanel()
    s.popup = ''
    s.used = false
    const p = demoMacs[0]
    p.name = 'U'
    const models = ['fable', 'haiku', 'opus', 'sonnet']
    const efforts = ['low', 'medium', 'high', 'xhigh', 'max']
    const f = {
      id: 'claude', tools: 'claude', label: 'Claude', models, usageId: 'claude-1',
      permissions: ['ask', 'accept-edits', 'full-access'],
      capabilities: Object.fromEntries(['', ...models].map((alias) => [
        alias, { title: 'claude-' + (alias || 'opus') + '-5-' +
          ({ fable: '2', haiku: '5' }[alias] || '6'), efforts, defaultEffort: 'high' },
      ])),
    }
    const other = { ...f, id: 'profile-alt', usageId: 'claude-profile-alt', label: 'Claude 2', separate: true, custom: true }
    p.profiles = [f, other, { id: 'omp-claude-1', label: 'Claude 1 · OMP', tools: 'omp', model: 'anthropic/claude-opus-5-5' }]
    const report = (id, provider, remaining) => ({ id, provider, account: '1', at: Date.now(), windows: [{ hours: 5, remaining }] })
    p.snapshot = { assistant: { sessions: [], rooms: [] }, chats: [], runs: [], pins: {},
      usage: { busy: false, at: Date.now(), reports: [
        report('omp-anthropic-1', 'Claude', 13),
        report('codex', 'Codex', 45),
        report('omp-kimi-1', 'Kimi', 77),
        report('omp-zai-1', 'GLM', 91),
        report('claude-profile-alt', 'Claude', 68),
      ] } }
    s.live = true
    ls.peers = [p]
    ls.runs = []
    rpc = async () => ({ same: true })
    refreshOne = async () => {}
    startAgent(p, f)
    action('menu:models')
  }, mobile)
  const menu = page.locator('.menu-models')
  const quota = menu.locator('.model-limits')
  const choices = menu.locator('.model-rows .line')
  assert.deepEqual((await choices.allTextContents()).map((s) => s.trim()), [
    'По умолчанию · Opus 5.6', 'Claude Fable 5.2', 'Claude Haiku 5.5', 'Claude Opus 5.6', 'Claude Sonnet 5.6',
  ])
  assert.match(await quota.innerText(), /Без данных/)
  assert.equal(await page.evaluate(() => {
    const p = ls.peers[0]
    return [profileUsage(p, 'Claude', p.profiles[0]) === undefined,
      profileUsage(p, 'Claude', p.profiles[1]).windows[0].remaining === 68,
      usageUnavailable(p).includes('Claude Code')].every(Boolean)
  }), true)
  await page.evaluate(() => {
    const p = ls.peers[0]
    p.snapshot.usage.reports.push({ id: 'claude-1', provider: 'Claude', account: '1', at: Date.now(),
      windows: [{ hours: 5, remaining: 82 }, { hours: 168, remaining: 64 }] })
    refreshChoiceControls(p)
  })
  assert.deepEqual(await quota.locator('b').allTextContents(), ['82%', '64%'])
  assert.equal(await page.evaluate(() => usagePins(ls.peers[0]).at(-1)?.q.id), 'claude-1')
  assert.equal(await page.evaluate(() => {
    const p = ls.peers[0]
    p.snapshot.pins.limits = []
    return usagePins(p).length
  }), 0)
  assert.equal(await quota.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true)
  assert.equal(await menu.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight
  }), true)
  if (process.env.RIFF_CLAUDE_SHOTS) {
    await mkdir('out/claude-qa', { recursive: true })
    await menu.screenshot({path: 'out/claude-qa/models-' + (mobile ? 'android' : 'mac') + '.png'})
  }
  await quota.click()
  const cards = page.locator('.menu-usage .usage-card')
  const titles = await cards.locator('header b').allTextContents()
  assert(titles.includes('Claude Code') && titles.includes('Claude 1 · OMP') && titles.includes('Claude 2'))
  await click('usage-units')
  await page.locator('.menu-usage [data-a="dismiss"]').click()
  await click('menu:models')
  assert.deepEqual(await quota.locator('b').allTextContents(), ['18%', '36%'])
  await choices.nth(1).click()
  assert.equal(await page.evaluate(() => current().model), 'fable')
  assert.match(await page.locator('[data-a="menu:models"] span').first().innerText(), /Fable 5\.2/)
  await click('menu:models')
  assert.equal(await menu.locator('#effort-range').getAttribute('max'), '4')
  await page.evaluate(() => {
    const p = ls.peers[0]
    p.snapshot.usage.reports.at(-1).windows[0].reset = Date.now() - 1
    refreshChoiceControls(p)
  })
  assert.deepEqual(await quota.locator('b').allTextContents(), ['36%'])
  console.log('PASS Claude Code aliases, active limits, OMP and custom login isolation, pinned windows and live refresh', mobile ? 'Android' : 'Mac')
})
