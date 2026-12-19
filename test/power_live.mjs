// Two real hosts via the regular bridge. Simulate a lost route at the
// transport boundary. No patching of host snapshots or UI state.
import assert from 'node:assert/strict'

export async function verifyCompute({ page, a, click, chat, engine }) {
  await chat('chat-main').click()
  await page.waitForFunction(() => current()?.remote === 'chat-main' && powerVisible())
  await page.evaluate(() => {
    const bridge = window.bridgeCall
    window.computeLinkUp = true
    window.observedCompute = []
    window.bridgeCall = (message) => {
      const request = JSON.parse(message).request
      if (request?.type === 'route' && !window.computeLinkUp)
        return Promise.resolve(JSON.stringify({ error: 'offline' }))
      if (request?.type?.startsWith('power_')) window.observedCompute.push(request.type)
      return bridge(message)
    }
  })
  const connect = async (up) => {
    await page.evaluate(async (on) => {
      window.computeLinkUp = on
      const helper = ls.peers.find((p) => p.via)
      await helper.loading
      await refreshOne(helper)
    }, up)
    await page.waitForFunction((on) => powerVisible() === on, up)
  }
  await click('menu:plugins')
  await click('place-plugin:power')
  await click('place:top')
  await page.waitForFunction(() => placement('power').place === 'top' && s.popup === 'plugins')
  await page.keyboard.press('Escape')
  await click('toggle:power')
  const shell = page.locator('#power-panel')
  await shell.getByText('Запуск по просьбе в чате').waitFor()
  assert.equal(await shell.locator('.machine').count(), 2)
  const draft = page.locator('#draft')
  await draft.fill('draft while connected')
  await draft.press('ArrowLeft')
  const position = await draft.evaluate((el) => el.selectionStart)
  await connect(false)
  await shell.waitFor({ state: 'detached' })
  assert.equal(await a('toggle:power').count(), 0)
  assert.equal(await draft.inputValue(), 'draft while connected')
  assert.equal(await draft.evaluate((el) => el.selectionStart), position)
  await click('menu:plugins')
  assert.equal(await a('place-plugin:power').count(), 0)
  await connect(true)
  await click('place-plugin:power')
  await a('place:bottom').waitFor()
  await connect(false)
  await page.waitForFunction(() => s.popup === 'plugins')
  assert.equal(await a('place-plugin:power').count(), 0)
  await page.keyboard.press('Escape')
  await connect(true)
  await a('toggle:power').waitFor()
  assert.equal(await shell.count(), 0)
  assert.ok(
    await page.evaluate(
      () => window.observedCompute.length > 0 && window.observedCompute.every((op) => op === 'power_status'),
    ),
  )
  console.log(
    engine,
    '· two Riff hosts, drawer, pin, lost route while typing, placement, reconnect and no auto-start',
  )
}
