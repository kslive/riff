// Packaged desktop and phone shells. The fixture injects only native replies.
// No user data, real connections, devices, permissions or provider sessions.
import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
const engine = process.argv[2] || 'webkit'
const mobile = process.env.RIFF_ANDROID === '1'
const output = process.env.RIFF_POWER_SCREEN
await pilot(engine, async ({ page, goto, click, a }) => {
  await page.setViewportSize(mobile ? { width: 360, height: 800 } : { width: 1400, height: 875 })
  await page.route('**/native?*', async (route) => {
    const response = await route.fetch()
    await route.fulfill({
      response,
      body: (await response.text()).replace('<head>', '<head><meta name="cove-native" content="synthetic">'),
    })
  })
  await page.addInitScript((mobile) => {
    if (window !== window.top) return
    window.qa = {
      calls: [],
      view: { coordinator: true, manage: !mobile, helper: { enabled: false }, job: null, projects: [] },
    }
    const post = ({ id, message }) => {
      const cmd = JSON.parse(message)
      const reply = (data) => queueMicrotask(() => window.coveReply(id, JSON.stringify({ data })))
      if (cmd.op !== 'call') return reply([])
      const q = cmd.request?.request || cmd.request || {}
      if (q.type === 'snapshot') return reply(qa.snapshot?.() || {})
      if (q.type?.startsWith('power_')) {
        qa.calls.push({ ...q, hostKey: cmd.request?.host || cmd.host })
        if (q.type === 'power_stop') {
          if (q.mode === 'cancel') {
            qa.view.job.finished = true
            qa.view.job.phase = 'cancelled'
          } else {
            qa.view.job.localOnly = true
            qa.view.job.phase = 'local'
          }
          return reply(qa.view.job)
        }
        if (q.type === 'power_permission') {
          qa.view.helper.enabled = q.enabled
          return reply(qa.view.helper)
        }
        if (q.type === 'power_project') {
          if (q.action === 'inspect') return reply({ key: 'demo', tasks: [{ id: 'web' }], prepare: 'tools/setup', setupKey: 'fixture' })
          qa.view.projects = q.action === 'remove' ? [] : [{ key: q.key, label: 'Sample', setup: !!q.setupKey }]
          return reply(qa.view.projects)
        }
        if (q.type === 'power_status') return reply(qa.view)
        if (q.type === 'power_storage') {
          return reply({ work: 40000, cache: q.action === 'clear' ? 0 : 5242880, tools: 800, outputs: q.kind === 'outputs' ? 0 : 2000, protected: 1, snapshot: 'fixture-key', cleared: q.kind === 'outputs' ? 2000 : q.action === 'clear' ? 5242880 : 0 })
        }
      }
      return reply({})
    }
    const noop = { postMessage() {} }
    if (mobile)
      window.CoveAndroid = {
        appearance() {},
        send(ticket, id, message) {
          if (ticket === 'synthetic') post({ id, message })
        },
      }
    else
      Object.defineProperty(window, 'webkit', {
        configurable: true,
        value: { messageHandlers: { host: noop, chrome: noop, cove: { postMessage: post } } },
      })
  }, mobile)
  await goto('', 'native')
  if (!mobile) await page.evaluate(() => window.coveHostStarted())
  await page.locator('.intro').waitFor()
  await page.evaluate((mobile) => {
    refreshAll = () => {}
    qa.snapshot = () => ({
      revision: 'test',
      power: 1,
      chats: [
        { id: 'thread', profile: 'codex', title: 'Компиляция', agent: 'Codex', status: 'done', rev: 1 },
      ],
      runs: [],
      simulators: [],
      placements: { power: { place: 'top' } },
    })
    const main = {
      host: 'primary',
      name: 'Mac Studio',
      primary: true,
      local: !mobile,
      snapshot: qa.snapshot(),
      profiles: [{ id: 'codex', label: 'Codex', tools: 'codex', models: ['demo'] }],
    }
    const other = (id, name) => ({
      host: id,
      name,
      via: 'primary',
      profiles: [],
      snapshot: { revision: 'test', chats: [], runs: [], power: 1, simulators: [] },
    })
    qa.macs = [main, other('mini', 'Mac mini'), other('pro', 'MacBook Pro'), other('air', 'MacBook Air')]
    ls.peers = [main]
    rebuildRuns()
    chats()[0].loaded = 1
    chats()[0].messages = [{ role: 'user', text: 'Распредели компиляцию между свободными Маками.' }]
    enterNative()
    s.dark = true
    s.rightSize = 356
    closePanel()
    s.nav = false
    draw()
  }, mobile)
  const shell = page.locator('#power-panel')
  const language = (code) => page.evaluate((code) => changeLanguage(code), code)
  const checkEnglish = async () => {
    const text = await shell.evaluate((panel) => {
      const root = panel.shadowRoot
      const labels = Array.from(root.querySelectorAll('[title], [aria-label]'), (el) =>
        [el.title, el.getAttribute('aria-label')].join(' '),
      )
      return [root.querySelector('.lb-mount').textContent, ...labels].join(' ')
    })
    assert.doesNotMatch(text, /\p{Script=Cyrillic}/u)
    assert.equal(await page.evaluate(() => panelName('power')), 'Compute')
  }
  const visible = () => page.evaluate(() => pluginKeys().includes('power'))
  const update = async (length, offline = false) =>
    page.evaluate(
      ([len, offline]) => {
        ls.peers = qa.macs.slice(0, len)
        qa.macs[1].offline = offline
        draw()
      },
      [length, offline],
    )
  const drawer = async (count) => {
    if (mobile) return
    await click('menu:plugins')
    const menu = page.locator('.menu-plugins')
    await menu.waitFor()
    assert.equal(await menu.locator('[data-a="toggle:power"]').count(), count > 1 ? 1 : 0)
    if (output) await menu.screenshot({ path: output + '-drawer-' + count + '.png' })
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'detached' })
  }
  assert.equal(await visible(), false)
  assert.equal(await a('toggle:power').count(), 0)
  await drawer(1)
  if (!mobile) {
    await language('en')
    await page.evaluate(() => {
      window.coveOwner = 'primary'
      window.coveInvite({ name: 'Mac Studio', seconds: 120 })
    })
    const toggle = page.locator('.compute-grant input')
    await toggle.waitFor()
    const grant = await page.locator('.compute-grant').innerText()
    assert.match(grant, /Share while idle/)
    assert.doesNotMatch(grant, /\p{Script=Cyrillic}/u)
    assert.equal(await toggle.isChecked(), false)
    await toggle.click()
    await page.waitForFunction(() => qa.view.helper.enabled)
    await toggle.click()
    await page.waitForFunction(() => !qa.view.helper.enabled)
    const form = page.locator('.compute-projects')
    await form.getByText('Build projects').waitFor()
    for (const withSetup of [false,true]) {
      if (withSetup) await page.evaluate(()=>window.coveInviteEnd(false))
      await page.evaluate(() => window.riffComputePicked('/fixture/Sample'))
      const install=form.locator('input')
      await install.waitFor()
      assert.equal(await install.isChecked(),false)
      assert.equal(await page.evaluate(()=>qa.view.projects.length),0)
      if (withSetup) await install.check()
      await form.getByRole('button',{name:'Trust project'}).click()
      const revoke=form.getByRole('button',{name:'Revoke'})
      await revoke.waitFor()
      assert.equal(await page.evaluate(()=>qa.view.projects[0].setup),withSetup)
      assert.equal(await toggle.isChecked(),false)
      await revoke.click()
      await page.waitForFunction(()=>qa.view.projects.length===0)
    }
    assert.equal(await visible(), false)
    await page.waitForFunction(()=>document.querySelector('#sharing').contains(document.activeElement))
    await page.keyboard.press('Escape')
    await page.locator('#sharing').waitFor({state:'hidden'})
    await language('ru')
    await page.evaluate(() => {
      qa.calls = []
    })
  }
  await update(2, true)
  assert.equal(await visible(), false)
  await update(2)
  assert.equal(await visible(), true)
  await drawer(2)
  assert.equal(await page.evaluate(() => qa.calls.length), 0)
  await click('toggle:power')
  await shell.locator('[data-phase=idle]').waitFor()
  await shell.getByText('Запуск по просьбе в чате').waitFor()
  assert.equal(await shell.locator('.machine').count(), 2)
  assert.equal(await shell.locator('.load-chart').count(), 0)
  assert.ok(await page.evaluate(() => qa.calls.every((q) => q.type === 'power_status')))
  const capture = async (tag) => {
    if (!output) return
    await page.locator('.toolpane').screenshot({ path: output + '-' + tag + '.png' })
  }
  await capture('idle')
  await page.evaluate(() => {
    qa.calls = []
    current().hostId = qa.macs[1].host
    s.hostId = qa.macs[1].host
    powerPanel.sync()
  })
  await page.waitForFunction(() => qa.calls.some(q => q.hostKey === 'mini' && q.type === 'power_status'))
  await shell.locator('[data-action=node-0]').first().filter({ hasText: 'Mac mini' }).waitFor()
  await page.evaluate(() => {
    current().hostId = qa.macs[0].host
    s.hostId = qa.macs[0].host
    powerPanel.sync()
  })
  await language('en')
  await shell.getByText('Start with a chat request').waitFor()
  await checkEnglish()
  await capture('en-idle')
  if (!mobile) {
    await shell.locator('[data-action=enable]').click()
    await shell.locator('[data-action=disable]').waitFor()
  }
  await language('ru')
  await update(2, true)
  assert.equal(await shell.count(), 0)
  assert.equal(await a('toggle:power').count(), 0)
  await update(4)
  assert.equal(await shell.count(), 0)
  await page.evaluate(() => {
    const node = (name, cpu, memoryMb, slots, completed, status, history) => ({
      name,
      status,
      stats: { cpu, cores: 10, memoryMb, heat: 0, slots },
      roundTripMs: 4,
      history,
      completed,
      bytes: completed * 55932,
    })
    qa.view.job = {
      id: 'batch',
      kind: 'cpp',
      phase: 'sharing',
      localSlots: 4,
      finished: false,
      completed: 48,
      total: 180,
      local: node(
        'Mac Studio',
        56,
        14000,
        4,
        20,
        '',
        [92, 96, 94, 96, 95, 96, 94, 95, 94, 84, 66, 50, 54, 51, 54, 55, 52, 55, 55, 56],
      ),
      peers: [
        node('Mac mini', 61, 8800, 4, 16, 'working', [9, 10, 12, 25, 43, 59, 61, 57, 54, 62, 61]),
        node('MacBook Pro', 45, 5100, 2, 12, 'working', [7, 8, 11, 45, 43, 41, 44, 47, 45]),
        { name: 'MacBook Air', status: 'active', completed: 0 },
      ],
      estimate: { localSeconds: 645, sharedSeconds: 369, savedSeconds: 276 },
    }
  })
  await click('toggle:power')
  await shell.locator('[data-phase=sharing]').waitFor()
  assert.equal(await shell.locator('.pipe.enabled').count(), 2)
  assert.equal(await shell.locator('.machine').count(), 4)
  assert.equal(await shell.locator('.squares i').count(), 10)
  assert.equal(await shell.locator('svg.load-chart').count(), 1)
  const stream = shell.locator('.pipe.enabled .stream').first()
  assert.equal(await stream.evaluate((el) => getComputedStyle(el).animationName), 'none')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  assert.equal(await stream.evaluate((el) => getComputedStyle(el).animationName), 'travel')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await capture('live')
  await shell.locator('[data-action=node-3]').click()
  await shell.getByText('Владелец пользуется Маком.', { exact: false }).waitFor()
  await shell.locator('[data-action=node-0]').click()
  await shell.locator('[data-action=detail]').click()
  await shell.getByText('Сравниваем пробную операцию', { exact: false }).waitFor()
  await language('en')
  await shell.getByText('The forecast compares', { exact: false }).waitFor()
  await checkEnglish()
  await shell.locator('[data-action=detail]').click()
  await shell.getByText('Return to project Mac', { exact: true }).waitFor()
  await shell.getByRole('button', { name: 'Cancel entire batch' }).waitFor()
  await capture('en-live')
  await shell.locator('[data-action=node-3]').click()
  await shell.getByText('The owner is using this Mac.', { exact: false }).waitFor()
  await checkEnglish()
  await shell.locator('[data-action=node-0]').click()
  await language('ru')
  if (!mobile) {
    await click('full')
    await shell.locator('.rack').waitFor()
    if (output) await page.setViewportSize({ width: 1400, height: 730 })
    await capture('full')
    await page.evaluate(() => {
      s.dark = false
      changeLanguage('en')
    })
    await shell.getByText('Mac activity').waitFor()
    await checkEnglish()
    await capture('light')
    await click('full')
  }
  await language('en')
  await shell.locator('[data-action=local]').click()
  await shell.locator('[data-phase=local]').waitFor()
  await shell.locator('[data-action=cancel]').click()
  await shell.locator('[data-phase=cancelled]').waitFor()
  await shell.getByText('Batch cancelled.', { exact: false }).first().waitFor()
  await checkEnglish()
  assert.deepEqual(
    await page.evaluate(() => qa.calls.filter((q) => q.type === 'power_stop').map((q) => [q.id, q.mode])),
    [
      ['batch', 'local'],
      ['batch', 'cancel'],
    ],
  )
  await page.evaluate(() => {
    qa.view.job.peers[0].name = '<img src=x onerror=alert(1)>'
    s.popup = ''
    closePanel()
    draw()
    openPanel('power')
    draw()
  })
  await shell.getByText('<img src=x onerror=alert(1)>').first().waitFor()
  assert.equal(await shell.locator('img').count(), 0)
  for (const width of mobile ? [320, 360, 412] : [1120, 1360, 1536]) {
    await page.setViewportSize({ width, height: 780 })
    await page.evaluate(() => draw())
    assert.ok(await shell.locator('.lb-scroll').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  }
  await page.evaluate(() => {
    qa.view.storageVersion = 1
    Object.assign(qa.view.job, {
      kind: 'project', phase: 'sharing', reason: null, localOnly: false, finished: false,
      estimate: null, elapsedSeconds: 118, total: 4, completed: 1,
      tasks: [
        { id:'site', runner:'web', status:'done', peer:1, elapsedSeconds:38, bytes:45000 },
        { id:'tablet', runner:'ios-simulator', status:'working', peer:0, startedAt:32 },
        { id:'android', runner:'android-device', status:'receiving', peer:1, startedAt:72, bytes:80000, needsSetup:true },
        { id:'conversion', runner:'tool', status:'skipped', reason:'setupRequired', seconds:123 }
      ]
    })
    qa.view.job.peers[0].name='Mac mini'
    closePanel()
    draw()
    openPanel('power')
    draw()
  })
  await shell.getByText('Project tasks', {exact:true}).waitFor()
  assert.equal(await shell.locator('.build-row').count(),4)
  assert.match(await shell.locator('.build-row').nth(1).textContent(),/iOS Simulator · Mac mini.*1:26/s)
  assert.match(await shell.locator('.build-row').nth(3).textContent(),/Setup not allowed/)
  assert.equal(await page.evaluate(()=>qa.calls.filter(q=>q.type==='power_storage').length),0)
  await checkEnglish()
  await capture('en-project')
  await language('ru')
  await shell.getByText('Задания проекта',{exact:true}).waitFor()
  await capture('project')
  await shell.locator('[data-action=storage]').click()
  await shell.locator('[data-action=ask-0-cache]').click()
  assert.equal(await page.evaluate(()=>qa.calls.filter(q=>q.action==='clear').length),0)
  await shell.locator('[data-action=keep]').click()
  assert.equal(await page.evaluate(()=>qa.calls.filter(q=>q.action==='clear').length),0)
  await language('en')
  await shell.locator('[data-action=ask-0-cache]').click()
  await shell.locator('[data-action=clear-0-cache]').click()
  await shell.getByText('Removed · 5 MB').first().waitFor()
  await shell.getByText('Changed outputs kept · 1').first().waitFor()
  await shell.locator('[data-action=ask-0-outputs]').click()
  await shell.locator('[data-action=clear-0-outputs]').click()
  assert.equal(await page.evaluate(()=>qa.calls.find(q=>q.action==='clear' && q.kind==='outputs')?.snapshot),'fixture-key')
  assert.equal(await page.evaluate(()=>qa.calls.filter(q=>q.action==='clear' && q.kind==='cache').length),1)
  await checkEnglish()
  assert.ok(await shell.locator('.lb-scroll').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await update(1)
  assert.equal(await shell.count(), 0)
  console.log(
    'Riff Compute · visibility, overview, controls, disconnection, safe labels · ' +
      engine +
      (mobile ? ' mobile' : ' desktop'),
  )
})
