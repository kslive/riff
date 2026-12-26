import assert from 'node:assert/strict'

export async function verifyQueue({ page, draft, click, wait, send, reply, engine }) {
  await page.evaluate(() => {
    closePanel()
    const mac = peer()
    startAgent(
      mac,
      mac.profiles.find((p) => p.id === 'queue-test'),
    )
  })
  const box = page.locator('#chat-queue')
  const rows = box.locator('.queue-row')
  const ready = () =>
    wait(() => current()?.delivery?.active && current()?.working && !current()?.submitting)
  const idle = () => wait(() => !current()?.working && !current()?.submitting && !current()?.queued)
  // The composer is usable as soon as the Mac acknowledges a turn. Editing
  // and steering apply only to queue rows returned by the transcript.
  const editable = () => wait(() => !current().submitting && current().queueItems?.length &&
    !current().outgoing?.some((item) => item.queued))
  const key = async () => {
    await draft.press('Meta+Enter')
    await idle()
  }
  assert.equal(await page.evaluate(() => activeMode(current())), 'full-access')
  await send('block')
  await ready()
  await reply('working')
  await send('Проверь, как открывается файл на втором Маке')
  await rows.first().waitFor()
  await editable()
  assert.match(await box.innerText(), /В очереди/)
  assert.match(await box.innerText(), /Отправить сейчас/)
  assert.match(await box.innerText(), /⌘Enter/)
  assert.equal(await draft.inputValue(), '')
  await page.evaluate(() => {
    s.dark = true
    openPanel('progress')
    draw()
  })
  const wrap = page.locator('.compose-wrap')
  const capture = async (label) => {
    if (process.env.RIFF_CAPTURE_QUEUE)
      await wrap.screenshot({ path: 'out/queue-' + label + '-' + engine + '.png' })
  }
  await capture('single')
  await draft.press('Shift+Enter')
  assert.equal(await draft.inputValue(), '\n')
  await draft.fill('Следом проверь на iOS')
  assert.equal(
    await wrap
      .locator('kbd')
      .allTextContents()
      .then((items) => items.join()),
    '⌘Enter',
  )
  assert.match(await box.innerText(), /⌘Enter/)
  assert.equal(await wrap.getByText('Отправить сейчас', { exact: true }).count(), 1)
  assert.equal(await wrap.locator('#queue-shortcut button').count(), 0)
  await capture('draft')
  const original = page.viewportSize()
  await page.setViewportSize({ width: 960, height: 660 })
  await page.evaluate(() => {
    s.dark = false
    draw()
  })
  await box.locator('.queue-now kbd').waitFor()
  for (const selector of ['.queue-row', '.compose-tools']) {
    assert(
      await wrap.locator(selector).evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      selector,
    )
  }
  await page.setViewportSize(original)
  await key()
  await reply('steered-Проверь, как открывается файл на втором Маке')
  assert.equal(await draft.inputValue(), 'Следом проверь на iOS')
  assert.equal(await rows.count(), 0)
  await send('block')
  await ready()
  await send('первое')
  await rows.first().waitFor()
  await wait(() => !current().submitting)
  await send('второе')
  await rows.nth(1).waitFor()
  await editable()
  assert.equal(await wrap.getByText('Отправить сейчас', { exact: true }).count(), 1)
  await rows.first().locator('.queue-preview').click()
  assert.equal(await rows.first().locator('.queue-preview').getAttribute('aria-expanded'), 'true')
  await rows.first().locator('[data-a^="queue-edit:"]').click()
  const editor = page.locator('#queue-text')
  await editor.fill('правка <b>текст</b>')
  await page.evaluate(() => {
    rebuildRuns()
    draw()
  })
  assert.equal(await editor.inputValue(), 'правка <b>текст</b>')
  await editor.press('Enter')
  await box.getByText('правка <b>текст</b>', { exact: true }).waitFor()
  assert.equal(await box.locator('.queue-preview b').count(), 0)
  await rows.nth(1).locator('[data-a^="queue-remove:"]').click()
  await wait(() => current()?.queueItems?.length === 1 && !current().queuePending)
  await page.evaluate(() => document.activeElement.blur())
  await page.keyboard.press('Meta+Enter')
  await idle()
  await reply('steered-правка <b>текст</b>')
  assert.equal(await page.locator('.real-thread').getByText('второе', { exact: true }).count(), 0)
  await send('block')
  await ready()
  await draft.fill('Сначала проверь только iOS')
  await page.locator('.composer #queue-shortcut kbd').waitFor()
  assert.match(await page.locator('#queue-shortcut').innerText(), /⌘Enter/)
  await key()
  await reply('steered-Сначала проверь только iOS')
  assert.equal(await draft.inputValue(), '')
  await send('block')
  await ready()
  await send('Старое сообщение')
  await rows.first().waitFor()
  await wait(() => !current().submitting)
  await rows.first().locator('[data-a^="queue-edit:"]').click()
  await editor.fill('Незавершённая правка')
  await page.evaluate(async () => {
    const c = current()
    await rpc(hostOf(c), {
      type: 'queue',
      id: c.remote,
      action: 'edit',
      nonce: c.queueItems[0].nonce,
      expectedText: c.queueItems[0].text,
      text: 'Правка на другом Маке',
    })
    await loadBody(current(), true)
  })
  await box.getByText('В черновик', { exact: true }).waitFor()
  await click('queue-save')
  assert.equal(await draft.inputValue(), 'Незавершённая правка')
  await key()
  await reply('steered-Правка на другом Маке')
  assert.equal(await draft.inputValue(), 'Незавершённая правка')
  await page.evaluate(() => {
    const mac = peer()
    startAgent(
      mac,
      mac.profiles.find((p) => p.id === 'kimi'),
    )
  })
  assert.equal(await page.evaluate(() => activeMode(current())), 'ask')
  await send('slow')
  await ready()
  await send('продолжай')
  await rows.first().waitFor()
  await editable()
  assert.match(await box.innerText(), /Прервать и отправить/)
  await rows.first().locator('.queue-now').click()
  await reply('ok-продолжай')
  await idle()
  assert.equal(await rows.count(), 0)
  console.log(
    engine,
    '· live queue, steer draft and head, Shift+Enter, edit, remove, interrupt, permission defaults',
  )
}
