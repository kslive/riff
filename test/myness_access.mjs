import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'

const engine = process.argv[2] || 'webkit'
const mobile = process.env.RIFF_ANDROID === '1'
await pilot(engine, async ({ page, goto, click }) => {
  await page.setViewportSize(mobile ? { width: 320, height: 710 } : { width: 1280, height: 820 })
  await page.route('**/native?*', async (route) => {
    const response = await route.fetch()
    await route.fulfill({
      response,
      body: (await response.text()).replace('<head>', '<head><meta name="cove-native" content="synthetic">'),
    })
  })
  await page.addInitScript((mobile) => {
    if (window !== window.top) return
    window.qa = { calls: [], access: 'notGranted' }
    const post = ({ id, message }) => {
      const cmd = JSON.parse(message)
      const reply = (data) => queueMicrotask(() => window.coveReply(id, JSON.stringify({ data })))
      if (cmd.op !== 'call') return reply([])
      const q = cmd.request.request
      if (!q) return reply({})
      if (q.type === 'snapshot') {
        const snapshot = qa.snapshot()
        if (qa.unavailable) snapshot.desktop = { unavailable: true }
        return reply(snapshot)
      }
      if (q.type === 'open_surface') {
        qa.app = q.id
        return reply({ permission: true })
      }
      qa.calls.push(cmd)
      if (q.type === 'myness_request_access') {
        qa.finish = (state) => reply({ desktop: { screenRecording: state } })
      } else if (q.type === 'devices') reply(qa.devices)
    }
    if (mobile) {
      window.CoveAndroid = {
        appearance() {},
        send(ticket, id, message) {
          if (ticket === 'synthetic') post({ id, message })
        },
      }
    } else {
      const noop = { postMessage() {} }
      Object.defineProperty(window, 'webkit', {
        configurable: true,
        value: { messageHandlers: { host: noop, chrome: noop, cove: { postMessage: post } } },
      })
    }
  }, mobile)
  await goto('', 'native')
  if (!mobile) await page.evaluate(() => window.coveHostStarted())
  await page.locator('.intro').waitFor()
  await page.evaluate((mobile) => {
    refreshAll = () => {}
    frame = () => {} // A test never asks for real device pixels.
    let rev = 0
    qa.devices = [{ id: 'ios-test', name: 'iPhone Pro', detail: 'iOS', control: false }]
    qa.snapshot = () => ({
      revision: String(++rev),
      chats: [{ id: 'thread', profile: 'codex', title: 'Build', agent: 'Codex', status: 'done', rev: 1 }],
      runs: [],
      simulators: qa.devices,
      desktop: {
        source: 'riff-host',
        capture: qa.access === 'granted',
        screenAccess: qa.access,
        apps: [
          { id: 'a1', name: 'Simulator', running: true, simulator: 'ios', windows: [], ic: 'smartphone' },
          { id: 'a2', name: 'Xcode', running: true, windows: [], ic: 'hammer' },
        ],
        screens: [{ id: 'd1' }],
      },
    })
    const p = {
      host: 'build',
      via: 'home',
      name: 'F/R',
      devices: true,
      snapshot: qa.snapshot(),
      profiles: [{ id: 'codex', label: 'Codex', tools: 'codex', models: ['demo'] }],
    }
    p.desktop = p.snapshot.desktop
    ls.peers = [p]
    rebuildRuns()
    chats()[0].loaded = 1
    chats()[0].messages = [{ role: 'user', text: 'Покажи симулятор' }]
    enterNative()
    s.dark = !mobile
    openPanel('myness')
    draw()
  }, mobile)
  const card = page.locator('.my-access')
  await card.waitFor()
  assert.match(await card.innerText(), /riff-host[\s\S]*F\/R/)
  assert.equal(await page.locator('.device-row').count(), 1)
  assert.equal(await page.locator('.show-screen').count(), 0)
  assert.ok(await card.evaluate((el) => el.scrollWidth <= el.clientWidth))
  if (process.env.RIFF_MYNESS_SCREEN)
    await page.locator('.my-inner').screenshot({ path: process.env.RIFF_MYNESS_SCREEN })
  assert.deepEqual(await page.evaluate(() => qa.calls), [])
  await click('my-app:a1')
  assert.equal(await page.evaluate(() => ls.activeDevice?.id), 'ios-test')
  assert.equal(await page.evaluate(() => qa.app), undefined)
  assert.deepEqual(await page.evaluate(() => qa.calls), [])
  await click('from-view')
  await click('my-app:a2')
  assert.equal(await page.evaluate(() => qa.app), 'a2')
  assert.match(await page.locator('#toast').getAttribute('data-text'), /riff-host.*F\/R/)
  assert.deepEqual(await page.evaluate(() => qa.calls), [])
  await click('my-access')
  await page.evaluate(() => {
    void myAction('my-access')
  })
  assert.deepEqual(await page.evaluate(() => qa.calls), [
    {
      op: 'call',
      host: 'home',
      request: {
        type: 'route',
        host: 'build',
        request: { type: 'myness_request_access', permission: 'screenRecording' },
      },
    },
  ])
  await page.evaluate(() => {
    qa.access = 'needsSettings'
    qa.finish('requesting')
  })
  await card.getByText('Открыть настройки').waitFor()
  await page.evaluate(() => {
    qa.unavailable = true
  })
  await click('my-recheck')
  await page.getByText('Не удалось загрузить приложения').waitFor()
  assert.equal(await card.count(), 0)
  assert.equal(await page.locator('.device-row').count(), 1)
  await page.evaluate(async () => {
    qa.unavailable = false
    await refreshOne(peer(), true)
    draw()
  })
  await card.getByText('Открыть настройки').waitFor()
  await page.evaluate(() => {
    qa.access = 'granted'
  })
  await click('my-recheck')
  await page.locator('.show-screen').waitFor()
  assert.equal(await card.count(), 0)
  assert.equal(await page.evaluate(() => qa.calls.length), 1)
  await page.evaluate(() => {
    qa.access = undefined
    peer().desktop = qa.snapshot().desktop
    draw()
  })
  assert.match(await card.innerText(), /Обнови Riff/)
  assert.equal(await card.locator('button').count(), 0)
  await page.evaluate(() => {
    qa.access = 'notGranted'
    peer().desktop = qa.snapshot().desktop
    changeLanguage('en')
    draw()
  })
  await card.getByText('Request access').waitFor()
  await click('my-access')
  await page.evaluate(() => {
    closePanel()
    draw()
    qa.finish('settingsOpened')
  })
  assert.equal(await card.count(), 0)
  assert.ok(await page.evaluate(() => !s.panel && !myState(peer()).accessPending))
  console.log(
    engine,
    mobile ? 'Android' : 'Mac',
    '· simulator without permission, one routed prompt, denial, grant, old host, no stale reply',
  )
})
