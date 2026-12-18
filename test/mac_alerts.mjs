import assert from 'node:assert/strict'

// Run with live.mjs's paired hosts, replacing only the native notification UI.
export async function verifyMacAlerts({ page, click }) {
  const notify = (extra) =>
    page.evaluate((state) => window.riffMacAlerts({ ...ls.macAlerts, ...state }), extra)
  await page.evaluate(() => {
    window.macActions = []
    window.webkit.messageHandlers.chrome.postMessage = (op) => macActions.push(op)
  })
  await notify({ enabled: false, sound: true, preview: false })
  assert.equal(await page.evaluate(() => macActions.at(-1).alertFocus.chat), 'chat-shared')
  await click('menu:settings')
  await click('prefs:alerts')
  const settings = page.locator('.preferences')
  await settings.getByText('Только статус').waitFor()
  await click('alerts:on')
  assert.equal(await page.evaluate(() => macActions.at(-1)), 'alerts:on')
  await notify({ pending: true })
  await settings.getByText(/Разреши уведомления/).waitFor()
  await notify({ blocked: true, pending: false })
  await settings.getByText(/отключены в macOS/).waitFor()
  assert.equal(await settings.locator('[data-a="alerts:test"]').count(), 0)
  await notify({ enabled: true, blocked: false })
  for (const action of ['silent', 'sound', 'preview', 'private', 'test', 'system', 'off']) {
    await click('alerts:' + action)
    assert.equal(await page.evaluate(() => macActions.at(-1)), 'alerts:' + action)
  }
  if (process.env.RIFF_ALERT_CAPTURE) await settings.screenshot({ path: process.env.RIFF_ALERT_CAPTURE })
  await page.evaluate(() => { back(); back() })
  const navigation = await page.evaluate(async () => {
    const target = current()
    const w = workspaceFor(target)
    target.draft = 'unsent'
    const alert = { host: target.hostId, chat: target.remote, profile: '' }
    const first = ls.runs.find((r) => r.hostId !== target.hostId && r.remote === 'chat-main')
    switchChat(first.id)
    draw()
    await window.riffMacOpenAlert({ ...alert, host: 'unpaired' })
    const stayed = current()?.id === first.id
    w.items.push({ ref: 'readme', name: 'README.md' })
    w.active = 'readme'
    ls.restoring = true
    await window.riffMacOpenAlert(alert)
    const deferred = ls.macDestination === alert && current()?.id === first.id
    ls.restoring = false
    await window.riffMacOpenAlert(ls.macDestination)
    const result = [stayed, deferred, current()?.id === target.id, current()?.draft, w.active, w.items.length,
      macActions.filter((v) => v?.alertFocus).at(-1)?.alertFocus?.chat]
    current().draft = ''
    w.items.pop()
    draw()
    return result
  })
  assert.deepEqual(navigation, [true, true, true, 'unsent', '', 1, 'chat-shared'])
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'draft')
  await page.evaluate(() => window.riffMacOpenAlert({ settings: 'true' }))
  await settings.getByText('Настройки уведомлений macOS').waitFor()
  await page.evaluate(() => { back(); back() })
  console.log('PASS macOS alert settings, permission states, foreground, cold open, exact host and draft')
}
