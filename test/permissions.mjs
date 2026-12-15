import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
const engine = process.argv[2] || 'webkit'
await pilot(engine, async ({ page, goto }) => {
  await goto('approval')
  const el = page.frameLocator('#plugslot iframe')
  await page.evaluate(() => {
    current().permission = {
      id: 'mock',
      tool: 'Запрос MCP',
      detail: JSON.stringify({
        server: 'cove',
        message: 'Allow the cove MCP server to run tool "progress_read"?',
      }),
    }
    current().hasProgress = false
    openPanel('progress')
    draw()
  })
  const card = page.locator('.permission-request')
  const text = await card.innerText()
  assert.match(text, /Прочитать прогресс/)
  assert(!/[{}]|Allow the/.test(text))
  await el.getByText('План пока не создан', { exact: true }).waitFor()
  assert.equal(await el.getByText('Нет чата', { exact: true }).count(), 0)
  await el.locator('[data-to="settings"]').first().click()
  const select = el.locator('select[data-language]')
  await select.waitFor()
  assert.equal(await select.locator('option[value="auto"]').textContent(), 'Как в Riff')
  await select.selectOption('en')
  await page.waitForFunction(() => fromStore('panel.progress', {}).language === 'en')
  await goto('panel=progress')
  await el.locator('[data-to="settings"]').first().click()
  await el
    .locator('option[value="auto"]')
    .filter({ hasText: 'Match Riff' })
    .waitFor({ state: 'attached' })
  assert.equal(await select.locator('option[value="auto"]').textContent(), 'Match Riff')
  console.log(engine, '· readable requests, empty plan, Riff language')
})
