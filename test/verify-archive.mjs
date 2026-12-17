import assert from 'node:assert/strict'

// Called by both the Android and Mac bridge suites with two real Rust hosts.
// One collapsed group can span two or three of the server's 20-row pages.
export async function verifyArchive(page, send) {
  await page.evaluate(() => {
    closePanel()
    switchChat(chats().find((c) => c.remote === 'chat-shared').id)
    draw()
  })
  await send('archived-steps')
  const last = page.locator('.real-thread').getByText('ok-archived-steps', { exact: true })
  await last.waitFor()
  await page.waitForFunction(() => current()?.page === 0 && current()?.archived > 100)
  await page.reload()
  await page.evaluate(() => {
    if (desktop()) window.coveHostStarted()
  })
  await page.waitForFunction(() => peer()?.via && current()?.remote === 'chat-shared')
  await last.waitFor()
  await page.waitForFunction(() => current()?.page === 0 && current()?.archived > 100)
  const result = await page.evaluate(() => ({
    first: $('.real-thread .bubble')?.textContent,
    steps: [...$$('.real-thread .agent-text')]
      .map((e) => e.textContent.trim())
      .filter((v) => v.startsWith('Шаг проверки')),
    groups: [...$$('.real-thread .tool-group .step-count')].slice(-7).map((e) => Number(e.textContent)),
    controls: $$('.history-previous, .history-status, [data-a="read-earlier"]').length,
    complete: current().older.length === current().archived,
    atEnd: endDistance($('.transcript')) < 4,
  }))
  assert.deepEqual(result, {
    first: 'first',
    steps: Array.from({ length: 7 }, (_, i) => 'Шаг проверки ' + i),
    groups: [19, 30, 38, 10, 25, 26, 39],
    controls: 0,
    complete: true,
    atEnd: true,
  })
  const groups = page.locator('.real-thread .tool-group')
  const oldest = groups.nth((await groups.count()) - 7)
  await oldest.locator(':scope > summary').click()
  const archived = oldest.locator('details[data-trace]').first()
  await archived.locator('summary').click()
  await archived.locator('.trace-command').waitFor()
  assert.equal(await archived.locator('.trace-command pre').textContent(), 'git status')
  await oldest.locator(':scope > summary').click()
  await archived.waitFor({ state: 'detached' })
  const group = groups.last()
  const commands = group.locator('details[data-trace]')
  assert.equal(await commands.count(), 0)
  await group.locator(':scope > summary').click()
  await commands.first().waitFor({ state: 'attached' })
  assert.equal(await commands.count(), 39)
  await commands.first().locator('summary').click()
  await commands.first().locator('.trace-content').waitFor()
  await page.evaluate(() => {
    const c = current()
    liveMessages({ ...c, messages: [...c.messages, { role: 'assistant', text: 'after' }] })
  })
  assert.equal(await commands.first().getAttribute('open'), '')
  assert.equal(await commands.first().locator('.trace-command pre').textContent(), 'git status')
  await group.locator(':scope > summary').click()
  await commands.first().waitFor({ state: 'detached' })
  await page.evaluate(() => liveMessages(current()))
  console.log('PASS routed chat, full history after reload, seven groups and 187 commands, at latest reply')
}

// In an active chat a group starts as one command. Its disclosure and the
// growing group share a message position, but render different lazy contents.
export async function verifyStreamingSteps(page) {
  const previous = await page.evaluateHandle(() => current().messages)
  const groups = page.locator('.real-thread .tool-group')
  const last = groups.last()
  try {
    await page.evaluate(() => {
      const c = current()
      const commands = Array.from({ length: 22 }, (_, i) => ({
        role: 'tool',
        text: i === 1 ? 'Ошибка · Команда в терминале' : 'Выполнена команда на Маке',
        command: i + 1,
      }))
      c.messages = [{ role: 'assistant', text: 'Start' }, commands[0]]
      liveMessages(c)
      c.messages = [c.messages[0], ...commands]
      liveMessages(c)
    })
    await last.locator(':scope > summary').click()
    await page.waitForFunction(() => $('.real-thread .tool-group')?.open)
    assert.equal(await last.locator(':scope > .step-list').count(), 1)
    await last.locator('details[data-trace]').first().waitFor()
    assert.equal(await last.locator('details[data-trace]').count(), 22)
    await page.evaluate(() => {
      const c = current()
      c.messages = [...c.messages, { role: 'tool', text: 'Git', command: 23 }]
      liveMessages(c)
    })
    assert.equal(await last.locator('details[data-trace]').count(), 23)
    await last.locator(':scope > summary').click()
    await last.locator('details[data-trace]').first().waitFor({ state: 'detached' })
    console.log('PASS streaming command becomes a growing, expandable action group')
  } finally {
    await page.evaluate((messages) => {
      current().messages = messages
      liveMessages(current())
    }, previous)
    await previous.dispose()
  }
}
