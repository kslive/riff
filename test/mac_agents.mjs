import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
await pilot(process.argv[2] || 'webkit', async ({ page, goto, a, click }) => {
  const slider = page.locator('#effort-range')
  const row = page.locator('.catalog-model')
  const setup = async () => {
    await goto('dark')
    await page.evaluate(() => {
      Object.defineProperty(window, 'webkit', {
        configurable: true,
        value: { messageHandlers: { host: { postMessage() {} }, chrome: { postMessage() {} } } },
      })
      document.body.classList.add('mac-mode')
      s.leftSize = 224
      closePanel()
      s.popup = ''
      const reasoning = ['off', 'auto', 'low', 'high', 'max']
      const f = (id, label, model, models, tools = 'omp', efforts = reasoning) => ({
        id,
        label,
        model,
        models,
        tools,
        capabilities: Object.fromEntries(
          models.map((m) => [m, { efforts, fast: id === 'codex', defaultEffort: efforts[1] }]),
        ),
      })
      const claude = ['anthropic/claude-fable-5-2', 'anthropic/claude-sonnet-5-5']
      const glm = ['zai/glm-5.4', 'zai/glm-4.7']
      const ds = ['deepseek-api/deepseek-v4-pro', 'deepseek-api/deepseek-flash']
      const codex = ['gpt-6-astra', 'gpt-6.3-astra']
      const p = demoMacs[0]
      p.name = 'General'
      p.primary = true
      p.profiles = [
        f('codex', 'Codex', codex[0], codex, 'codex', [
          'low',
          'medium',
          'high',
          'xhigh',
          'max',
          'ultra',
          'persistent',
        ]),
        f('claude', 'Claude', 'opus', ['opus', 'sonnet'], 'claude'),
        f('omp', 'OMP', null, [...claude, ...ds, ...glm]),
        f('kimi', 'Kimi', 'k3.1-pro', ['k3.1-pro', 'rapid'], 'kimi', ['low', 'high', 'max']),
        f('omp-kimi', 'Kimi · OMP', 'kimi-code/k3', ['kimi-code/k3']),
        f('omp-deepseek', 'DeepSeek', ds[0], ds),
        f('omp-zai', 'GLM', glm[0], glm),
        ...[1, 2, 3].map((n) => f('omp-claude-' + n, 'Claude ' + n + ' · OMP', claude[0], claude)),
      ]
      p.profiles[0].permissions = ['ask', 'auto', 'full-access']
      p.profiles[1].permissions = ['ask', 'accept-edits', 'full-access']
      p.profiles[3].capabilities.rapid = { title: 'Kimi Fast', efforts: [] }
      p.profiles[5].capabilities[ds[1]].title = 'DeepSeek V4.1 Flash'
      p.snapshot = { assistant: { sessions: [], rooms: [] }, chats: [], runs: [], agentScan: true }
      s.live = true
      ls.peers = [p]
      ls.runs = []
      window.calls = []
      rpc = async (peer, x) => {
        if (peer !== p) throw Error('wrong Mac')
        calls.push(x)
        if (x.type === 'group_save')
          return { id: x.id || 'group-one', label: x.label, profiles: [...x.profiles] }
        if (x.type === 'group_remove') return true
        if (x.type === 'profile_save')
          Object.assign(
            p.profiles.find((v) => v.id === x.id),
            x,
          )
        if (['profile_scan', 'profile_save'].includes(x.type)) return p.profiles
        return { same: true }
      }
      refreshOne = async () => {}
      startAgent(p, p.profiles[0])
    })
  }
  await setup()
  assert.equal(await page.evaluate(() => activeMode(current())), 'full-access')
  assert.deepEqual(
    await page.evaluate(() => [
      newChatMode(ls.peers[0].profiles[1]),
      newChatMode(ls.peers[0].profiles[3]),
      newChatMode({ permissions: ['ask', 'auto'] }),
      activeMode({ ...current(), permissionMode: 'ask' }),
      activeMode({ ...current(), permissionMode: undefined }),
    ]),
    ['full-access', 'ask', 'ask', 'ask', 'ask'],
  )
  await page.locator('#draft').fill('Первый ход')
  await click('send')
  assert.equal(
    await page.evaluate(() => calls.find((v) => v.type === 'turn').permissionMode),
    'full-access',
  )
  await click('menu:access')
  await click('set-access:ask')
  await page.locator('#draft').fill('С подтверждением')
  await click('send')
  assert.equal(
    await page.evaluate(() => calls.filter((v) => v.type === 'turn').at(-1).permissionMode),
    'ask',
  )
  assert.deepEqual(
    await page.evaluate(async () => {
      const c = current()
      const oldRpc = rpc
      let release
      rpc = (p, req) =>
        req.type === 'turn' ? new Promise((resolve) => (release = resolve)) : oldRpc(p, req)
      c.draft = 'Файл'
      c.files = [{ name: 'first.txt', path: 'first.txt' }]
      const task = sendTurn(c)
      c.draft = 'Ещё один'
      c.files.push({ name: 'next.txt', path: 'next.txt' })
      release({ id: c.remote })
      await task
      rpc = oldRpc
      return [c.draft, c.files.map((file) => file.name)]
    }),
    ['Ещё один', ['next.txt']],
  )
  await setup()
  const main = ['Codex', 'Claude', 'Kimi', 'DeepSeek', 'OMP']
  const choices = () => page.locator('.catalog-family').allTextContents()
  const hover = async (i) => {
    await a('catalog-family:' + i).hover()
  }
  const effort = () => slider.getAttribute('aria-valuetext')
  await click('create')
  assert.deepEqual(await choices(), main)
  const menu = page.locator('.menu-profiles')
  const box = await menu.boundingBox()
  await hover(2)
  assert.deepEqual(await row.allTextContents(), ['K3.1 Pro', 'Kimi Fast'])
  assert.equal(await effort(), 'Высокая')
  await click('catalog-model:1')
  assert.equal(await slider.count(), 0)
  await hover(3)
  assert.deepEqual(await row.allTextContents(), ['DeepSeek V4 Pro', 'DeepSeek V4.1 Flash'])
  await hover(4)
  assert.equal(await row.count(), 7)
  assert.deepEqual(await menu.boundingBox(), box)
  assert.equal(await page.evaluate(() => ls.runs.length), 1)
  await page.locator('.catalog-account').getByText('GLM', { exact: true }).click()
  assert.deepEqual(await row.allTextContents(), ['GLM 5.4', 'GLM 4.7'])
  await click('catalog-model:1')
  await slider.press('End')
  await click('catalog-apply')
  assert.deepEqual(await page.evaluate(() => [current().profile, current().model, current().effort]), [
    'omp-zai',
    'zai/glm-4.7',
    'max',
  ])
  await click('menu:models')
  assert.equal(await effort(), 'Максимальная')
  assert.deepEqual(await page.locator('.model-rows .line').allTextContents(), ['GLM 5.4', 'GLM 4.7'])
  assert.equal(await page.locator('.menu-models header .provider').getAttribute('aria-label'), 'GLM')
  await page.keyboard.press('Escape')
  await click('hub-open')
  await page.locator('#assistant-note').fill('черновик')
  await click('menu:hubProfiles')
  assert.deepEqual(await choices(), main)
  await click('catalog-model:1')
  await slider.press('End')
  assert.equal(await effort(), 'Постоянная')
  await click('model-fast')
  await hover(4)
  assert.equal(await page.evaluate(() => assistantRoom().profile), 'codex')
  await click('dismiss')
  await click('menu:hubProfiles')
  assert.equal(await effort(), 'Постоянная')
  assert.equal(await a('model-fast').getAttribute('aria-pressed'), 'true')
  await click('catalog-apply')
  await page.locator('#assistant-note').press('Enter')
  assert.deepEqual(
    await page.evaluate(() => {
      const v = calls.find((x) => x.type === 'assistant_turn')
      return [v.profile, v.model, v.effort, v.serviceTier, v.text]
    }),
    ['codex', 'gpt-6.3-astra', 'persistent', 'priority', 'черновик'],
  )
  await page.locator('#assistant-note').fill('второй')
  await click('menu:hubProfiles')
  await hover(4)
  await page.locator('.catalog-account').getByText('Claude 2', { exact: true }).click()
  assert.deepEqual(await row.allTextContents(), ['Claude Fable 5.2', 'Claude Sonnet 5.5'])
  await click('catalog-model:1')
  await slider.press('End')
  await click('catalog-apply')
  assert.equal(await page.locator('#assistant-note').inputValue(), 'второй')
  assert.deepEqual(await page.evaluate(() => [assistantRoom().profile, assistantRoom().effort]), [
    'omp-claude-2',
    'max',
  ])
  await setup()
  await click('hub-open')
  await click('menu:hubProfiles')
  assert.equal(await effort(), 'Максимальная')
  await hover(0)
  assert.equal(await effort(), 'Постоянная')
  await click('catalog-apply')
  await click('menu:settings')
  await click('prefs:agents')
  assert.deepEqual(await choices(), main)
  await click('catalog-refresh')
  await a('catalog-family:0').focus()
  await page.keyboard.press('ArrowDown')
  assert.equal(await page.locator('.catalog-family.selected').textContent(), 'Claude')
  await hover(4)
  await page.locator('.catalog-account').getByText('Claude 3', { exact: true }).click()
  await click('catalog-model:1')
  await slider.press('End')
  await click('catalog-apply')
  assert.deepEqual(
    await page.evaluate(() =>
      calls.filter((v) => v.type === 'profile_save').map((v) => [v.id, v.model, v.effort]),
    ),
    [['omp-claude-3', 'anthropic/claude-sonnet-5-5', 'max']],
  )
  await click('catalog-group-new')
  await page.locator('#omp-group-label').fill('Клоды')
  await click('catalog-group-member:omp-claude-1')
  assert(await a('catalog-group-save').isDisabled())
  await click('catalog-group-member:omp-claude-3')
  await click('catalog-group-save')
  const accounts = () => page.locator('.catalog-account').allTextContents()
  assert.deepEqual(await accounts(), ['Claude 1', 'Claude 3'])
  await click('catalog-group-edit')
  await click('catalog-group-member:omp-claude-2')
  await click('catalog-group-save')
  assert.deepEqual(await accounts(), ['Claude 1', 'Claude 3', 'Claude 2'])
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await click('create')
  await hover(4)
  await page.selectOption('#omp-group', 'group-one')
  assert.deepEqual(await accounts(), ['Claude 1', 'Claude 3', 'Claude 2'])
  await click('catalog-apply')
  assert.equal(await page.evaluate(() => current().group.label), 'Клоды')
  await page.locator('#draft').fill('черновик группы')
  await click('menu:models')
  await click('group-switch:omp-claude-3')
  await slider.press('End')
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('#draft').inputValue(), 'черновик группы')
  await page.locator('#draft').press('Enter')
  await page.waitForFunction(() => calls.some((c) => c.type === 'turn'))
  const first = await page.evaluate(() => {
    const turn = calls.find((c) => c.type === 'turn'),
      c = current()
    const p = ls.peers[0]
    p.snapshot.chats = [
      {
        id: c.remote,
        profile: turn.profile,
        agent: 'Claude 3 · OMP',
        group: c.group,
        model: turn.model,
        title: 'Test',
        rev: 1,
        status: 'done',
        effort: turn.effort,
      },
    ]
    rebuildRuns()
    draw()
    return [turn.profile, turn.group, turn.effort, turn.fromProfile || null]
  })
  assert.deepEqual(first, ['omp-claude-3', 'group-one', 'max', null])
  await click('menu:models')
  assert.deepEqual(await accounts(), ['Claude 1', 'Claude 3', 'Claude 2'])
  await click('group-switch:omp-claude-2')
  await page.evaluate(() => {
    rebuildRuns()
    draw()
  })
  assert.equal(await page.locator('.catalog-account.selected').textContent(), 'Claude 2')
  await slider.press('End')
  await page.keyboard.press('Escape')
  await page.locator('#draft').fill('теперь второй')
  await page.locator('#draft').press('Enter')
  await page.waitForFunction(() => calls.filter((c) => c.type === 'turn').length === 2)
  assert.deepEqual(
    await page.evaluate(() =>
      calls
        .filter((c) => c.type === 'turn')
        .slice(1)
        .map((c) => [c.group, c.fromProfile, c.profile, c.effort, c.text]),
    ),
    [['group-one', 'omp-claude-3', 'omp-claude-2', 'max', 'теперь второй']],
  )
  await click('menu:settings')
  await click('prefs:agents')
  await hover(4)
  await page.selectOption('#omp-group', 'group-one')
  await click('catalog-group-edit')
  await click('catalog-group-remove')
  await click('catalog-group-remove')
  assert.equal(await page.evaluate(() => macGroups(ls.peers[0]).length), 0)
  assert.equal(await page.evaluate(() => current().group.label), 'Клоды')
  console.log(
    'PASS OMP group create/edit/remove, sticky chat membership, draft and selected profile survive refresh, switch is sent on the next turn',
  )
  console.log(
    'PASS five families, hover/keyboard, models, effort, Fast, assistant submission and persistence, per-profile defaults',
  )
  await setup()
  await page.evaluate(() => {
    const p = ls.peers[0]
    p.profiles.push({ id: 'shell', label: 'Terminal' })
    const base = rpc
    rpc = async (peer, req) => {
      if (req.type !== 'profile_save' || req.id) return base(peer, req)
      calls.push(req)
      return [...peer.profiles, {
        ...peer.profiles[0], ...req, id: 'profile-two', custom: true,
        model: peer.profiles[0].model,
      }]
    }
    openTerminal = (peer, profile, c) => {
      calls.push({ type: 'login', profile: profile.id, login: profile.login, chat: c.profile })
    }
    draw()
  })
  assert.equal(await page.locator('.model-choice .codex-number').count(), 0)
  await click('menu:settings')
  await click('prefs:agents')
  await click('profile-codex')
  const alias = page.locator('[data-profile-field="label"]')
  assert.equal(await alias.inputValue(), 'Codex 2')
  assert.equal(await page.locator('[data-a^="profile-auth:"]').count(), 0)
  await alias.fill('Studio')
  await click('profile-save')
  await page.waitForFunction(() => calls.some((c) => c.type === 'login'))
  assert.deepEqual(await page.evaluate(() => {
    const save = calls.find((c) => c.type === 'profile_save')
    return [save.tools, save.base, save.label, save.separate, calls.find((c) => c.type === 'login')]
  }), ['codex', 'codex', 'Studio', true,
    { type: 'login', profile: 'profile-two', login: true, chat: 'profile-two' }])
  assert.equal(await page.locator('.model-choice .codex-number').textContent(), '2')
  assert.deepEqual(await page.locator('.chat-row .codex-number').allTextContents(), ['2', '1'])
  await page.evaluate(() => {
    const p = ls.peers[0]
    p.snapshot.pins = { limits: ['codex.5h', 'profile-two.168h'], models: ['profile-two'] }
    const quota = (id, value) => ({ id, provider: 'Codex', account: id === 'codex' ? '' : '2',
      windows: [{ hours: 5, remaining: value }, { hours: 168, remaining: value - 1 }] })
    p.snapshot.usage = { at: Date.now(), reports: [quota('codex', 55), quota('profile-two', 80)] }
    s.used = false
    draw()
  })
  assert.deepEqual(await page.locator('.pinned .number').allTextContents(), ['1', '2'])
  assert.deepEqual(await page.locator('.pinned strong').allTextContents(), ['55%', '79%'])
  assert.deepEqual(await page.locator('.pinned .period:visible').allTextContents(), ['5ч', '7д'])
  assert.deepEqual(await page.evaluate(() => {
    const p = ls.peers[0]
    const [main, second] = reportsFor(p)
    return adjacentCodex([second, {id: 'other'}, main]).map((v) => v.id)
  }), ['codex', 'profile-two', 'other'])
  await click('usage')
  assert.deepEqual(await page.locator('.usage-card header b').allTextContents(), ['Codex 1', '2 · Studio'])
  assert.deepEqual(await page.evaluate(() => {
    const p = ls.peers[0], first = p.snapshot.usage.reports.shift()
    const result = [usageUnavailable(p).includes('Codex 1'),
      !profileUsage(p, 'Codex', p.profiles[0]),
      usagePins(p).map((w) => [w.key, uLabel(w.q, p)])]
    p.snapshot.usage.reports = [first]
    return [...result, usageUnavailable(p).includes('2 · Studio'),
      usagePins(p).map((w) => [w.key, uLabel(w.q, p)])]
  }), [true, true, [['profile-two.168h', '2 · Studio']], true, [['codex.5h', 'Codex 1']]])
  await page.keyboard.press('Escape')
  await click('create')
  await hover(0)
  assert.deepEqual(await accounts(), ['2 · Studio', 'Codex 1'])
  await click('catalog-profile:1')
  await click('catalog-apply')
  assert.equal(await page.locator('.model-choice .codex-number').textContent(), '1')
  await click('hub-open')
  await click('menu:hubProfiles')
  await hover(0)
  await click('catalog-profile:0')
  await click('catalog-apply')
  assert.equal(await page.locator('.model-choice .codex-number').textContent(), '2')
  console.log('PASS isolated Codex account setup, labels, pins, partial usage and chat selection')
})
