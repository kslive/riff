// Guard the single-Mac layout separately from the multi-Mac folder case.
import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
await pilot(process.argv[2] || 'webkit', async ({ page, goto }) => {
  await page.setViewportSize({ width: 1280, height: 840 })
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
    demoMacs.length = 1
    const p = demoMacs[0]
    p.name = p.defaultName = 'General'
    demos.length = 6
    demos.forEach((v, i) => {
      Object.assign(v, {
        title: 'Новый чат',
        provider: ['Claude', 'OMP', 'GLM', 'DeepSeek', 'Kimi', 'Codex'][i],
        hostId: p.host,
        hostLabel: p.name,
        updated: Date.now() - [21, 22, 22, 23, 23, 24][i] * 60000,
        status: 3,
        question: '',
        failed: false,
        permission: null,
        parent: null,
      })
    })
    s.id = ''
    draw()
    action('hub-open')
  })
  const geometry = () =>
    page.evaluate(() => {
      const size = (q) => $(q).getBoundingClientRect()
      const style = (q) => getComputedStyle($(q))
      return [
        $$('.mac-group').length,
        $$('.macs-title,.group-top').length,
        $$('.chat-row').length,
        $('.mac-label').innerText,
        $('.list-more').textContent.trim(),
        size('.chat-row').height,
        style('.chat-row').fontSize,
        size('.chat-row .provider').width,
        style('.mac-label').fontSize,
        size('.mac-avatar .hardware').width,
      ]
    })
  const expected = [1, 0, 5, 'General', 'Больше1', 24, '11.5px', 12, '13px', 15]
  await page.locator('.chat-row').last().hover()
  assert.deepEqual(await geometry(), expected)
  const opts = page.locator('.chat-options').last()
  assert.equal(await opts.evaluate((el) => getComputedStyle(el).opacity), '1')
  if (process.env.COVE_CAPTURE)
    await page
      .locator('.mac-group')
      .screenshot({ path: process.env.COVE_CAPTURE, animations: 'disabled' })
  await page.locator('.list-more').click()
  assert.equal(await page.locator('.chat-row').count(), 6)
  await page.locator('.list-more').click()
  await page.locator('.sidebar-top [data-a="create"]').first().click()
  assert.deepEqual(await geometry(), expected)
  await page.keyboard.press('Escape')
  await page.locator('[data-a="menu:hubProfiles"]').click()
  assert.deepEqual(await geometry(), expected)
  console.log('PASS single Mac, five 24px chats, hover, expansion and both menus')
})
