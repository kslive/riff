import assert from 'node:assert/strict'

// Routed Mac, encrypted clients, real journal and synthetic MCP provider.
export async function verifyQuestions({ page, click, engine }) {
  const wait = (fn, arg) => page.waitForFunction(fn, arg)
  const frame = page.frameLocator('#plugslot iframe')
  const go = (n) => frame.locator('[data-to="question"][data-id="Q' + n + '"]').first()
  const back = () => frame.locator('[data-act="back"]').first().click()
  const own = frame.locator('textarea[data-draft]')
  const option = (n, letter) => frame.locator('.quick [data-act="send-choice"][data-id="Q' + n + '"][data-letter="' + letter + '"]')
  const badge = (n) => page.locator('.decision-count[data-count="' + n + '"]:visible').first()
  const draft = page.locator('#draft')
  const mobile = engine === 'android'
  const open = async () => {
    if (!(await page.locator('[data-a="toggle:progress"]:visible').count())) await click('menu:plugins')
    await click('toggle:progress')
    await frame.locator('[data-key="questions"]').waitFor()
  }
  await wait(() => current()?.loaded != null && !current().working && peer()?.via)
  await draft.fill('Собери варианты оформления и навигации')
  await click('send')
  await wait(() => current()?.pendingQuestions?.length === 12 && !current().working)
  if (await page.evaluate(() => s.panel === 'progress')) await click('close')
  const quiet = async () => {
    assert.equal(await page.locator('.question-link,.worker-question:not(.permission-request)').count(), 0)
    assert.doesNotMatch(await page.locator('.real-thread').innerText(),
      /С какого экрана|тему проверить|В отчёте|Ночной режим|Личный черновик/)
  }
  await quiet()
  await badge(12).waitFor()
  if (!mobile) {
    await click('left')
    await page.evaluate(() => { s.dark = true; s.rightSize = 370; draw() })
  }
  const capture = async (label) => {
    const { width, height } = page.viewportSize()
    const x = mobile ? 0 : Math.round((await page.locator('.main').first().boundingBox()).x)
    await page.screenshot({path: 'out/' + label + '-' + engine + '.png', clip: { x, y: 0, width: width - x, height }})
  }
  const history = () => page.evaluate(() => current().messages.map((m) => [m.role, m.text]))
  const before = await history()
  await draft.fill('Следующее сообщение')
  await open()
  await option(12, 'A').waitFor()
  assert.equal(await frame.locator('[data-key="questions"] .quick').count(), 12)
  await capture('questions')
  await go(3).click()
  await own.fill('Личный черновик')
  await back()
  await go(2).click()
  assert.equal(await own.inputValue(), '')
  await own.fill('Ночной режим')
  await back()

  // Commit Q8 but delay its receipt and the next snapshot. Q2 must still be
  // actionable. Neither the old receipt nor the old snapshot may reopen it.
  await page.evaluate(async () => {
    const p = peer()
    if (p.loading) await p.loading
    const original = rpc
    const hold = window.decisionsTest = { original }
    rpc = async (mac, request) => {
      const receipt = await original(mac, request)
      if (mac === p && request.type === 'snapshot' && request.progressPaging && !hold.poll)
        await new Promise((ok) => { hold.poll = ok })
      if (mac === p && request.type === 'answer' && request.questionId === 'Q8')
        await new Promise((ok) => { hold.first = ok })
      return receipt
    }
    refreshOne(p, true)
  })
  await wait(() => decisionsTest.poll)
  await option(8, 'B').click()
  await wait(() => decisionsTest.first)
  assert.ok(await option(8, 'A').isDisabled())
  assert.ok(await option(2, 'A').isEnabled())
  await go(2).click()
  assert.equal(await own.inputValue(), 'Ночной режим')
  await frame.locator('[data-act="send-own"]').click()
  await wait(() => current().pendingQuestions.length === 10)
  await back()
  await go(3).click()
  assert.equal(await own.inputValue(), 'Личный черновик')
  await page.evaluate(() => {
    decisionsTest.first()
    decisionsTest.poll()
    rpc = decisionsTest.original
  })
  await wait(() => !peer().answers?.size && current().pendingQuestions.length === 10)
  const res = await page.evaluate(async () => JSON.parse(await window.bridgeCall('{"op":"decision-elsewhere"}')))
  assert.ok(res.data)
  await page.evaluate(() => refreshOne(peer(), true))
  await wait(() => current().pendingQuestions.length === 9)
  assert.equal(await own.inputValue(), 'Личный черновик')
  await back()
  await option(12, 'B').waitFor({state:'detached'})
  await option(8, 'B').waitFor({state:'detached'})
  assert.equal(await frame.locator('[data-key="questions"] .quick').count(), 9)
  assert.deepEqual(await page.evaluate(() => current().events.filter((e) => e.type === 'question.answer')
    .map((e) => [e.id, e.words ?? e.choice])), [['Q8', 'B'], ['Q2', 'Ночной режим'], ['Q12', 'B']])
  const answered = frame.locator('[data-act="history-tab"][data-id="answered"]')
  assert.equal(await answered.locator('.n').textContent(), '3')
  await answered.click()
  await go(2).click()
  await frame.getByText('Ночной режим', {exact:false}).first().waitFor()
  await back()
  await click('close')
  await badge(9).waitFor()
  await quiet()
  await capture('questions-chat')
  assert.equal(await draft.inputValue(), 'Следующее сообщение')
  assert.deepEqual(await history(), before)
  // Switching plugins destroys the embedded document; preserve only open drafts.
  await page.evaluate(() => { openPanel('tasks'); draw() })
  await page.evaluate(() => { openPanel('progress'); draw() })
  await go(3).click()
  assert.equal(await own.inputValue(), 'Личный черновик')
  assert.equal(await page.evaluate(() => decisionDrafts.size), 1)
  await frame.locator('[data-act="send-choice"][data-id="Q3"]').first().click()
  await wait(() => current().pendingQuestions.length === 8 && decisionDrafts.size === 0)
  assert.deepEqual(await history(), before)
  console.log(engine, '· 12 decisions, concurrent Q8 + Q2, remote Q12, 9 remain, correct labels, drafts and chat intact')
}
