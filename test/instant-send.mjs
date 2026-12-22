import assert from 'node:assert/strict'

// Hold the request and the subsequent history read separately. No assumptions
// about how fast the host, the network or a particular web view will run.
export async function verifyInstantSend({ page, click }) {
  const wait = (fn) => page.waitForFunction(fn)
  const draft = page.locator('#draft')
  const bubbles = page.locator('.real-thread .bubble')
  const send = async (text) => {
    await draft.fill(text)
    const result = await page.evaluate(() => {
      const c = current()
      const before = [c.messages, c.cursor, c.queueItems]
      window.sendTest.promise = action('send')
      return {
        empty: !$('#draft').value,
        visible: !!$('.real-thread .outgoing, .queue-row'),
        unmodified: before.every((v, i) => v === [c.messages, c.cursor, c.queueItems][i]),
      }
    })
    assert.deepEqual(result, { empty: true, visible: true, unmodified: true })
    await wait(() => !!sendTest.release)
  }
  const release = async (mode = 'ok') =>
    page.evaluate((mode) => { sendTest.release(mode) }, mode)
  const idle = () => wait(() => !current().working && !current().submitting && !current().outgoing?.length)
  await wait(() => current()?.loaded != null && !current().working)
  await page.evaluate(() => {
    const original = rpc
    const test = window.sendTest = { requests: [], legacy: true, hold: true }
    rpc = async (p, req) => {
      if (['turn', 'assistant_turn'].includes(req.type)) {
        test.requests.push(req.nonce)
        const mode = await new Promise((resolve) => { test.release = resolve })
        test.release = null
        if (mode === 'fail') throw Error('offline')
        const result = await original(p, req)
        if (mode === 'lost') throw Error('lost acknowledgement')
        return result
      }
      if (req.type === 'chat' && req.id === 'chat-shared' && test.hold)
        await new Promise((resolve) => { test.body = resolve })
      const data = await original(p, req)
      if (test.legacy && req.type === 'chat')
        for (const m of data.messages || []) delete m.nonce
      return data
    }
  })
  // There is already an identical message in the confirmed history.
  await send('first')
  assert.deepEqual(await bubbles.allTextContents(), ['first', 'first'])
  await page.evaluate(() => {
    rebuildRuns()
    draw()
    switchChat(chats().find((c) => c.remote === 'chat-main').id)
    draw()
  })
  assert.equal(await page.locator('.outgoing').count(), 0)
  await page.evaluate(() => {
    switchChat(chats().find((c) => c.remote === 'chat-shared').id)
    draw()
  })
  assert.deepEqual(await bubbles.allTextContents(), ['first', 'first'])
  await draft.fill('first')
  await release()
  await wait(() => !!sendTest.body)
  assert.deepEqual(await bubbles.allTextContents(), ['first', 'first'])
  assert.equal(await draft.inputValue(), 'first')
  await page.evaluate(() => { sendTest.hold = false; sendTest.body() })
  await idle()
  assert.equal(await draft.inputValue(), 'first')
  assert.deepEqual(await bubbles.allTextContents(), ['first', 'first'])
  await page.evaluate(() => { sendTest.legacy = false })

  await send('  retry me  ')
  await release('fail')
  await idle()
  assert.equal(await draft.inputValue(), '  retry me  ')
  assert.deepEqual(await bubbles.allTextContents(), ['first', 'first'])
  await send('  retry me  ')
  assert.equal(await page.evaluate(() => sendTest.requests[1] === sendTest.requests[2]), true)
  await release()
  await idle()
  assert.equal(await page.evaluate(() => current().messages.some((m) =>
    m.role === 'user' && m.nonce === sendTest.requests[2] && m.text === 'retry me')), true)
  assert.deepEqual(await bubbles.allTextContents(), ['first', 'first', 'retry me'])

  await page.evaluate(() => {
    current().files = [{ name: 'one.txt', body: btoa('hello'), size: 5 }]
    draw()
  })
  await send('with file')
  assert.equal(await bubbles.last().textContent(), 'with file\none.txt')
  await draft.fill('independent')
  await release('fail')
  await wait(() => !current().submitting && !!$('.outgoing-recover'))
  assert.equal(await draft.inputValue(), 'independent')
  const restore = page.locator('[data-a^="recover-draft:"]')
  await restore.click()
  assert.equal(await draft.inputValue(), 'independent')
  await draft.fill('')
  await restore.click()
  assert.equal(await draft.inputValue(), 'with file')
  assert.equal(await page.locator('.draft-file').count(), 1)
  await click('file-remove:0')
  await send('ack lost')
  await release('lost')
  await wait(() => current().messages.some((m) => m.text === 'ack lost') && !current().submitting)
  assert.equal(await bubbles.filter({ hasText: 'ack lost' }).count(), 1)
  assert.equal(await draft.inputValue(), '')
  assert.equal(await page.evaluate(() => sendTest.requests.length), 5)

  await page.evaluate(() => {
    const p = macs().find((p) => p.profiles.some((f) => f.id === 'queue-test'))
    startAgent(p, p.profiles.find((f) => f.id === 'queue-test'))
  })
  await send('block')
  assert.deepEqual(await bubbles.allTextContents(), ['block'])
  await release()
  await wait(() => current()?.delivery?.steer && !current().submitting && !current().outgoing?.length)
  await send('next')
  assert.equal(await page.locator('.queue-row').count(), 1)
  assert.equal(await page.locator('.queue-preview').textContent(), 'next')
  assert.equal(await page.locator('.queue-tools, .queue-now').count(), 0)
  assert.deepEqual(await bubbles.allTextContents(), ['block'])
  await release()
  await wait(() => !current().submitting && current().queueItems?.length === 1 && !current().outgoing?.length)
  assert.equal(await page.locator('.queue-row').count(), 1)
  await page.evaluate(() => sendImmediate(current()))
  await idle()
  assert.deepEqual(await bubbles.allTextContents(), ['block', 'next'])

  await page.evaluate(() => openAssistant())
  const note = page.locator('#assistant-note')
  await note.fill('hello')
  await page.evaluate(() => { sendAssistant() })
  await wait(() => !!sendTest.release)
  assert.equal(await note.inputValue(), '')
  assert.equal(await page.locator('.hub-thread .outgoing').textContent(), 'hello')
  await note.fill('hello')
  await release()
  await wait(() => !assistantRoom().pending && !assistantRoom().outgoing?.length)
  assert.equal(await note.inputValue(), 'hello')
  assert.equal(await page.locator('.hub-thread .bubble').count(), 1)
  console.log('Instant send · delayed turn and body, old host, repeated text, retries, files, lost reply, first turn, queue and Assistant')
}
