import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
await pilot(process.argv[2] || 'webkit', async ({ page, goto }) => {
  await goto('dark')
  await page.evaluate(() => {
    window.posts = []
    Object.defineProperty(window, 'webkit', {
      configurable: true,
      value: {
        messageHandlers: {
          host: { postMessage() {} },
          chrome: {
            postMessage(v) {
              if (v.startsWith('wake:')) posts.push(v)
            },
          },
        },
      },
    })
    document.body.classList.add('mac-mode')
    s.leftSize = 201
    closePanel()
    s.popup = ''
    draw()
  })
  const menu = page.locator('.wake-button').first()
  assert.equal((await menu.boundingBox()).height, 28)
  await menu.click()
  for (const [mode, active, status] of [
    ['agent', false, 'Ожидание'],
    ['agent', true, 'Активно'],
    ['always', true, 'Активно'],
    ['off', false, 'Выключено'],
  ]) {
    await page.locator('[data-a="wake-mode:' + mode + '"]').click()
    assert.equal(await page.evaluate(() => posts.at(-1)), 'wake:' + mode)
    await page.evaluate(([mode, active]) => window.riffWakeState(mode, active, false), [mode, active])
    await menu.click()
    assert.equal(
      await page.locator('.menu-wake [aria-checked=true]').getAttribute('data-a'),
      'wake-mode:' + mode,
    )
    assert.equal(await page.locator('.menu-wake [role=status]').innerText(), status)
    assert.equal((await menu.getAttribute('class')).includes('is-awake'), active)
    const b = await page.locator('.menu-wake').boundingBox()
    assert.ok(b.x >= 0 && b.y > 0 && b.y + b.height <= page.viewportSize().height)
    if (mode === 'always' && process.env.COVE_CAPTURE)
      await page.locator('.menu-wake').screenshot({ path: process.env.COVE_CAPTURE })
  }
  await page.evaluate(() => window.riffWakeState('agent', false, true))
  assert.equal(await page.locator('.menu-wake [role=status]').innerText(), 'Ошибка')
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.menu-wake').count(), 0)
  console.log('PASS Mac wake menu, three states, native acknowledgement, host error, compact layout')
})
