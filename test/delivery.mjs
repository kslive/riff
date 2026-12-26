import assert from 'node:assert/strict'

// Use the routed Mac and real journal. Block the old list, the next list and
// the chat body independently, without using the clock as a pass criterion.
export async function verifyDelivery({ page, click }) {
  const wait = (fn) => page.waitForFunction(fn)
  const draft = page.locator('#draft')
  const panel = page.frameLocator('#plugslot iframe')
  const choice = (letter) => panel.locator('.quick [data-act="send-choice"][data-letter="' + letter + '"]').first()
  await wait(() => current()?.loaded != null && !current().working && peer()?.via)
  await page.evaluate(() => {
    if (!android()) return
    const send = CoveAndroid.send
    window.dispatchTest = {}
    CoveAndroid.send = function (ticket, id, message) {
      const { request } = JSON.parse(message)
      const type = request?.type === 'route' ? request.request.type : request?.type
      if (['answer', 'turn', 'snapshot'].includes(type))
        dispatchTest[type] = message.startsWith('{"op":"call","interactive":true,')
      return send.call(this, ticket, id, message)
    }
  })
  const hold = async (command) => {
    await page.evaluate(async (command) => {
      const p = peer()
      if (p.loading) await p.loading
      const original = rpc
      const t = window.deliveryTest = { original, p, writes: 0, polls: 0, command }
      rpc = async (mac, request) => {
        if (mac !== p) return original(mac, request)
        if (request.type === 'snapshot' && request.progressPaging && t.polls < 2) {
          const gate = t.polls++ === 0 ? 'old' : 'next'
          const reply = await original(mac, request)
          await new Promise((ok) => { t[gate] = ok })
          return reply
        }
        if (request.type === command) {
          t.writes++
          const ok = await new Promise((resolve) => { t.write = resolve })
          t.write = null
          if (!ok) throw Error('offline')
          const receipt = await original(mac, request)
          t.receipt = receipt
          return receipt
        }
        if (command === 'turn' && request.type === 'chat' && !request.page && !t.body)
          await new Promise((ok) => { t.body = ok })
        return original(mac, request)
      }
      refreshOne(p, true)
    }, command)
    await wait(() => deliveryTest.old)
  }
  const old = async () => {
    await page.evaluate(() => deliveryTest.old())
    await wait(() => deliveryTest.next)
    await page.evaluate(() => { rebuildRuns(); draw() })
  }
  const next = async () => {
    await page.evaluate(async () => {
      rpc = deliveryTest.original
      deliveryTest.next()
      await deliveryTest.p.loading
    })
  }
  await hold('turn')
  await draft.fill('question')
  await click('send')
  await wait(() => deliveryTest.write)
  assert.equal(await page.evaluate(() => {
    const echo = $('.real-thread .outgoing')
    return getComputedStyle(echo).color === getComputedStyle($('.real-thread .bubble:not(.outgoing)')).color &&
      echo.getAttribute('aria-busy') === 'true' && current().submitting
  }), true, 'pending text should be readable while the request is still in flight')
  await draft.fill('next draft')
  await page.evaluate(() => { deliveryTest.write(true) })
  await wait(() => deliveryTest.receipt && !current().submitting && deliveryTest.body)
  const echoes = page.locator('.real-thread .bubble').filter({ hasText: /^question$/ })
  assert.equal(await echoes.count(), 1)
  assert.equal(await echoes.getAttribute('aria-busy'), null)
  assert.ok(await page.locator('.composer [data-a="send"]').isEnabled())
  await page.evaluate(() => { deliveryTest.body() })
  await wait(() => !current().outgoing?.length)
  await old()
  assert.equal(await echoes.count(), 1)
  assert.equal(await draft.inputValue(), 'next draft')
  await next()
  await wait(() => current().questionPending && !current().working)
  await page.evaluate(() => { if (s.panel !== 'progress') action('toggle:progress') })
  await choice('B').waitFor()
  await hold('answer')
  await choice('A').click()
  await wait(() => deliveryTest.write)
  assert.ok(await choice('B').isDisabled())
  assert.equal(await page.evaluate(() => current().questionPending), true)
  await page.evaluate(() => { deliveryTest.write(false) })
  await panel.locator('.quick [data-letter="B"]:enabled').first().waitFor()
  await choice('B').click()
  await wait(() => deliveryTest.write)
  await page.evaluate(() => { deliveryTest.write(true) })
  await choice('B').waitFor({ state: 'hidden' })
  const confirmed = async () => assert.deepEqual(await page.evaluate(() => {
    const c = current()
    return [deliveryTest.writes, c.questionPending, c.answer,
      c.events.filter((e) => e.type === 'question.answer').map((e) => e.choice)]
  }), [2, false, 'Планшет', ['B']])
  await confirmed()
  await old()
  await confirmed()
  await next()
  await confirmed()
  await page.evaluate(() => { closePanel(); draw() })
  assert.equal(await draft.inputValue(), 'next draft')
  await draft.fill('question')
  await click('send')
  await wait(() => current().questionPending && current().qid === 'Q2')
  await page.evaluate(() => action('toggle:progress'))
  await hold('answer')
  await choice('A').click()
  await wait(() => deliveryTest.write)
  await page.evaluate(() => {
    closePanel()
    switchChat(chats().find((c) => c.remote === 'chat-main').id)
    draw()
    deliveryTest.write(true)
  })
  await wait(() => chats().find((c) => c.remote === 'chat-shared').answer === 'Fold')
  await old()
  await next()
  assert.deepEqual(await page.evaluate(() => {
    const shared = chats().find((c) => c.remote === 'chat-shared')
    return [current().remote, !!current().answer, shared.answer, shared.questionPending]
  }), ['chat-main', false, 'Fold', false])

  // The next two writes arrive before the first list or body. Creating a
  // branch again on the second turn would reject it as an invalid source.
  await wait(() => current().loaded != null && !current().working && !!lastAnswer(current()))
  await hold('turn')
  await page.evaluate(() => branchChat(current(), 'fork'))
  await wait(() => current().local && !!current().fromChat)
  for (const n of [1, 2]) {
    await draft.fill('same message')
    await click('send')
    await wait(() => deliveryTest.write)
    await page.evaluate(() => { deliveryTest.write(true) })
    await wait(() => !current().submitting)
    assert.equal(await draft.inputValue(), '')
    assert.equal(await page.locator('.real-thread .outgoing').count(), n)
  }
  await wait(() => deliveryTest.body)
  await page.evaluate(() => { deliveryTest.body() })
  await old()
  await next()
  await wait(() => !current().outgoing?.length && !current().working && !current().queued && !current().local)
  assert.deepEqual(await page.evaluate(() => {
    const sent = current().messages.filter((m) => m.role === 'user' && m.text === 'same message')
    return [deliveryTest.writes, sent.length, new Set(sent.map((m) => m.nonce)).size]
  }), [2, 2, 2])
  const dispatch = await page.evaluate(() => window.dispatchTest)
  if (dispatch) assert.deepEqual(dispatch, { turn: true, answer: true, snapshot: false })
  console.log('Delivery · slow lists, retry, next question, chat switch and two identical sends in a branch')
}
