import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
const engine = process.argv[2] || 'webkit'
await pilot(engine, async ({ page, goto }) => {
  await goto('approval')
  const modes = await page.evaluate(() =>
    ['Kimi', 'OMP', 'GLM', 'DeepSeek', 'Codex', 'Claude'].map((label) => {
      const pickerProfile = { label }
      const c = { pickerProfile, provider: label }
      const list = permissionModes(c)
      const html = permissionChoices(c)
      return [
        newChatMode(pickerProfile),
        list,
        list.every((id) => html.includes('set-access:' + id)),
        permissionModes({ ...c, parent: 'another-chat' }),
      ]
    }),
  )
  const omp = ['ask', ['ask', 'full-access'], true, ['ask']]
  assert.deepEqual(modes, [
    ['ask', ['ask', 'auto', 'full-access'], true, ['ask']],
    omp,
    omp,
    omp,
    ['full-access', ['ask', 'auto', 'full-access'], true, ['ask']],
    ['full-access', ['ask', 'accept-edits', 'auto', 'full-access'], true, ['ask']],
  ])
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
  assert.match(text, /Riff · progress_read/)
  const showRequest = async (server) => {
    await page.evaluate((server) => {
      current().permission.detail = JSON.stringify({
        server,
        message: 'Allow the ' + server + ' MCP server to run tool "macs_list"?',
      })
      draw()
    }, server)
    return card.innerText()
  }
  assert.match(await showRequest('my-cove'), /Вызвать инструмент «macs_list»[\s\S]*my-cove · macs_list/)
  const builtIn = await showRequest('cove')
  assert.match(builtIn, /Найти Маки в локальной сети[\s\S]*Riff · macs_list/)
  assert.doesNotMatch(builtIn, /cove/i)
  assert.equal(await card.getAttribute('data-request'), 'mock')
  assert.equal(await page.evaluate(() => JSON.parse(current().permission.detail).server), 'cove')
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
  await goto('dark')
  await page.locator('#draft').fill('/')
  assert.equal(await page.locator('[data-a="command:riff"]').count(), 1)
  assert.equal(await page.locator('[data-a="command:cove"]').count(), 0)
  for (const command of ['/riff', '/cove']) {
    await page.locator('#draft').fill(command + ' Проверь задачи')
    await page.locator('#draft').press('Enter')
    assert.equal(await page.locator('#assistant-note').inputValue(), 'Проверь задачи')
    await goto('dark')
  }
  await page.evaluate(() => window.coveVoice('Рифф, проверь задачи'))
  assert.equal(await page.locator('#assistant-note').inputValue(), 'проверь задачи')
  console.log(engine, '· readable requests, empty plan, Riff language and commands')
})
