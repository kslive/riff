// Sidebar menus should stay next to the button, even with four Mac inventories.
import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
const engine = process.argv[2] || 'chromium'

await pilot(engine, async ({ page, goto, click, a }) => {
  await page.setViewportSize({ width: 1280, height: 840 })
  await goto('dark&folders')
  await page.evaluate(() => {
    Object.defineProperty(window, 'webkit', {
      configurable: true,
      value: { messageHandlers: { host: { postMessage() {} } } },
    })
    document.body.classList.add('mac-mode')
    closePanel()
    s.popup = ''
    const tool = (id, current, latest) => ({
      id,
      current,
      latest,
      status: !current ? 'disabled' : latest === current ? 'current' : 'ready',
    })
    demoMacs.forEach((p, i) => {
      p.name = ['General', 'C', 'U', 'F/R'][i]
      p.offline = false
      cliSamples[i] = [
        ...(i === 1 ? [] : [tool('claude', ['2.1.347', '', '2.1.322', '2.1.341'][i], '2.1.348')]),
        tool('codex'),
        tool('kimi', i === 2 ? '2.6.2' : '2.10.1', '2.10.1'),
        i ? tool('omp') : tool('omp', '19.6.1', '19.7.0'),
      ]
    })
    draw()
  })
  const menu = page.locator('#overlay .menu')
  async function check(name, maxWidth, maxHeight) {
    await menu.waitFor()
    const { width, height, x, y } = await menu.boundingBox()
    assert.ok(width <= maxWidth && height <= maxHeight, `${name} ${width}×${height}`)
    assert.ok(x >= 0 && y >= 0 && x + width <= 1280 && y + height <= 840)
    const overflow = await menu.evaluate((el) =>
      [el, ...el.querySelectorAll('.cli-line, .cli-line .grow, .pref-commit, .folder-edit-title')]
        .filter((r) => r.scrollWidth > r.clientWidth + 1)
        .map((r) => r.className),
    )
    assert.deepEqual(overflow, [])
    if (process.env.RIFF_CAPTURE) {
      await page.screenshot({
        path: `out/${name}-${engine}.png`,
        clip: { x: x - 5, y: y - 5, width: width + 10, height: height + 10 },
      })
    }
  }
  await click('menu:updates')
  await check('cli-summary', 320, 365)
  assert.equal(await menu.locator('.cli-line').count(), 5)
  assert.equal(await a('cli-run:2:kimi').count(), 1)
  await click('cli-all')
  assert.equal(await menu.locator('.cli-line').count(), 15)
  await check('cli-all', 320, 365)
  await click('cli-all')
  await page.keyboard.press('Escape')
  await click('lib-add:0:audio')
  await check('folder-actions', 236, 255)
  await click('lib-rename')
  await check('folder-rename', 278, 134)
  assert.equal(
    await page.evaluate(() => window.getSelection().toString() || document.activeElement.value),
    'Аудиоплеер',
  )
  await page.locator('#folder-name').fill('Документы')
  await click('lib-style')
  await click('lib-glyph:book-open')
  await click('lib-tint:#337bea')
  await check('folder-options', 278, 326)
  await click('lib-style')
  await click('lib-pin-form')
  await page.locator('#folder-name').press('Enter')
  await menu.waitFor({ state: 'hidden' })
  const folder = await page.evaluate(() => seenFolder(demoMacs[0], 'audio'))
  assert.deepEqual(
    [folder.name, folder.pinned, folder.icon, folder.color],
    ['Документы', false, 'book-open', '#337bea'],
  )
  await a('chat:run0').click({ button: 'right' })
  await click('lib-title')
  await check('chat-rename', 278, 134)
  console.log(engine, 'compact CLI summary, inventory, folder style, rename and keyboard save')
})
