import assert from 'node:assert/strict'

export async function verifyImmediate({ page, draft, bridge, wait, send, reply, engine }) {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.evaluate(() => {
    closePanel()
    const mac = macs().find((m) => m.profiles.some((p) => p.id === 'queue-test'))
    startAgent(
      mac,
      mac.profiles.find((p) => p.id === 'queue-test'),
    )
    openPanel('progress')
    draw()
  })
  const ready = () =>
    wait(() => current()?.delivery?.steer && current()?.working && !current()?.submitting)
  const idle = () =>
    wait(
      () =>
        !current().working &&
        !current().submitting &&
        !current().queued &&
        current().loaded >= current().turnRev &&
        !current().outgoing?.length,
    )
  const busy = () => wait(() => current()?.delivery?.busy && !current()?.submitting)
  const release = () => bridge(JSON.stringify({ op: 'release-steer' }))
  const bottom = async () =>
    assert.ok(
      await page.evaluate(() => endDistance($('.transcript')) <= 2),
      'lost the last line while typing',
    )
  await send('screen-hold')
  await reply('working')
  await ready()
  await draft.press('Shift+Enter')
  await page.evaluate(() => draw())
  assert.deepEqual(await draft.evaluate((el) => [el.value, el.selectionStart, el.selectionEnd]), [
    '\n',
    1,
    1,
  ])
  await draft.fill('Срочно')
  for (let i = 0; i < 5; i++) {
    await draft.press('Shift+Enter')
    await bottom()
    await page.keyboard.insertText('строка ' + i)
    await bottom()
  }
  const text = await draft.inputValue()
  assert.equal(text, 'Срочно\nстрока 0\nстрока 1\nстрока 2\nстрока 3\nстрока 4')
  assert.equal(await page.locator('.real-thread .bubble').count(), 1)
  // Observe every paintable state, including the poll before the provider's reply.
  await page.evaluate((text) => {
    const test = (window.echoTest = { errors: [] })
    test.observer = new MutationObserver(() => {
      const match = (selector) =>
        [...document.querySelectorAll(selector)].filter((el) => el.textContent === text)
      const bubbles = match('.real-thread .bubble')
      if (!test.node && !bubbles.length && !current()?.delivery?.busy) return
      test.node ??= bubbles[0]
      if (bubbles.length !== 1 || bubbles[0] !== test.node || !test.node?.getClientRects().length)
        test.errors.push('missing, replaced or duplicated bubble')
      if (match('.queue-preview').length) test.errors.push('moved into queue')
      if (!test.node?.classList.contains('outgoing')) return
      const top = test.node.getBoundingClientRect().top
      test.top ??= top
      if (Math.abs(top - test.top) > 2) test.errors.push('moved ' + (top - test.top))
    })
    test.observer.observe($('#shell'), {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    })
  }, text)
  await draft.press('Meta+Enter')
  await busy()
  await bottom()
  await draft.fill('Следующий черновик')
  await draft.press('Meta+Enter')
  await page.evaluate(() => draw())
  assert.equal(await draft.inputValue(), 'Следующий черновик')
  assert.equal(await page.locator('.real-thread .outgoing').count(), 1)
  assert.equal(await page.locator('.queue-row').count(), 0)
  assert.equal(await page.evaluate(() => current().queueItems.length), 1)
  await release()
  await reply('steered-строка 4')
  await idle()
  assert.deepEqual(
    await page.evaluate(() => {
      echoTest.observer.disconnect()
      return [!!echoTest.node?.isConnected, ...new Set(echoTest.errors)]
    }),
    [true],
  )
  assert.equal(await draft.inputValue(), 'Следующий черновик')
  assert.equal(await draft.evaluate((el) => el === document.activeElement), true)
  assert.equal(await page.locator('.real-thread .bubble').last().textContent(), text)

  // A reader above the tail stays on the same line. A second queued message
  // is genuinely editable while the provider still holds the first.
  await send('screen-hold')
  await ready()
  await wait(() => current().messages.filter((m) => m.text === 'working').length === 2)
  const top = await page.evaluate(() => {
    const view = $('.transcript')
    view.scrollTop = 120
    return view.scrollTop
  })
  assert.ok(top > 0)
  const stayed = async () =>
    assert.equal(await page.evaluate(() => $('.transcript').scrollTop), top)
  await draft.fill('Добавь')
  await draft.press('Shift+Enter')
  await page.keyboard.insertText('пример')
  await stayed()
  await draft.press('Control+Enter')
  await busy()
  await stayed()
  await send('Позже')
  await wait(() => current().queueItems.length === 2 && !current().submitting)
  assert.deepEqual(await page.locator('.queue-preview').allTextContents(), ['Позже'])
  assert.equal(await page.locator('.queue-tools').count(), 1)
  await stayed()
  await release()
  await reply('normal-Позже')
  await idle()
  await stayed()
  assert.deepEqual((await page.locator('.real-thread .bubble').allTextContents()).slice(-2), [
    'Добавь\nпример',
    'Позже',
  ])

  // Rejection returns the message to FIFO. An ambiguous reply must not send it again.
  for (const kind of ['reject', 'unknown']) {
    await send(kind)
    await ready()
    await draft.fill('проверка-' + kind)
    await draft.press('Meta+Enter')
    await idle()
    const matches = await page.evaluate(
      (kind) =>
        current()
          .messages.filter((m) => m.text.includes('проверка-' + kind))
          .map((m) => m.role),
      kind,
    )
    assert.deepEqual(matches, kind === 'reject' ? ['user', 'assistant'] : ['notice'])
    assert.equal(await page.locator('.queue-row, .outgoing').count(), 0)
  }
  // Claude's immediate action interrupts and resumes rather than steering.
  await page.evaluate(() => {
    const mac = macs().find((m) => m.profiles.some((p) => p.id === 'queue-test'))
    startAgent(
      mac,
      mac.profiles.find((p) => p.id === 'claude'),
    )
  })
  await send('slow')
  await wait(() => current()?.delivery?.active && current().working && !current().submitting)
  await draft.fill('Уточнение')
  await draft.press('Shift+Enter')
  await page.keyboard.insertText('проверь интерфейс')
  await draft.press('Meta+Enter')
  await draft.fill('Ещё один черновик')
  await reply('ok-проверь интерфейс')
  await idle()
  assert.equal(await draft.inputValue(), 'Ещё один черновик')
  assert.deepEqual(await page.locator('.real-thread .bubble').allTextContents(), [
    'slow',
    'Уточнение\nпроверь интерфейс',
  ])
  assert.equal(await page.locator('.queue-row, .outgoing').count(), 0)
  console.log(
    engine,
    '· Shift+Enter, pinned tail, stable immediate echo, repeat, next draft, manual scroll, FIFO, rejection, uncertain receipt, Claude interrupt',
  )
}
