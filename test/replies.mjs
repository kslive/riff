import assert from 'node:assert/strict'

// Two real hosts, an encrypted routed chat, and a provider that reads the
// actual prompt. No accounts, existing conversations or external requests.
export async function verifyReplies({ page, click, engine }) {
  const wait = (fn) => page.waitForFunction(fn)
  const draft = page.locator('#draft')
  const banner = page.locator('.reply-banner')
  const messages = page.locator('.real-thread')
  const bubbles = messages.locator('.bubble')
  const send = async (text) => {
    await draft.fill(text)
    await click('send')
  }
  const done = async (text) => {
    await messages.locator('.agent-text').getByText(text, { exact: true }).last().waitFor()
    await wait(() => !current().working && !current().submitting && !current().outgoing?.length)
  }
  const capture = async (name) => {
    if (process.env.RIFF_CAPTURE_REPLIES)
      await page.locator('.main').screenshot({ path: `out/replies-${engine}-${name}.png` })
  }
  await done('ok-first')
  await page.evaluate(() => { closePanel(); draw() })
  await draft.fill('Сохрани этот текст')
  await click('message-reply:0')
  assert.equal(await banner.locator('b').textContent(), 'Ответ на ваше сообщение')
  await click('message-reply:1')
  assert.equal(await banner.locator('span').textContent(), 'ok-first')
  await draft.press('Escape')
  assert.equal(await banner.count(), 0)
  assert.equal(await draft.inputValue(), 'Сохрани этот текст')
  await click('message-reply:0')
  await click('cancel-reply')
  assert.equal(await banner.count(), 0)
  assert.equal(await draft.inputValue(), 'Сохрани этот текст')
  await send('first')
  await wait(() => current()?.messages.length === 4 && !current().working)
  await click('message-reply:2')
  await page.evaluate(() => {
    rebuildRuns()
    switchChat(chats().find((c) => c.remote === 'chat-main').id)
    draw()
  })
  assert.equal(await banner.count(), 0)
  await page.evaluate(() => {
    switchChat(chats().find((c) => c.remote === 'chat-shared').id)
    draw()
  })
  assert.equal(await banner.locator('.message-quote').getAttribute('data-a'), 'quote-jump:2')
  await send('reply-probe')
  await done('quoted user 2 first')
  assert.equal(await banner.count(), 0)
  assert.equal(await bubbles.last().locator('.message-quote b').textContent(), 'Вы')
  assert.equal(await bubbles.last().locator('.message-quote').getAttribute('data-a'), 'quote-jump:2')
  assert.equal(await page.evaluate(() => current().messages[4].text), 'reply-probe')
  console.log('PASS own reply to the second of two identical messages, cancel, draft and chat switch')

  if (engine === 'android') {
    const gesture = (dx, dy) => page.evaluate(([dx, dy]) => {
      const row = $('[data-a="message-reply:1"]').parentElement
      const fire = (type, x, y) => {
        const t = new Touch({ identifier: 9, target: row, clientX: x, clientY: y })
        row.dispatchEvent(new TouchEvent(type, { bubbles: true,
          touches: type === 'touchend' ? [] : [t], changedTouches: [t] }))
      }
      fire('touchstart', 210, 230)
      fire('touchmove', 210 + dx, 230 + dy)
      fire('touchend', 210 + dx, 230 + dy)
    }, [dx, dy])
    await gesture(-70, 95)
    assert.equal(await banner.count(), 0)
    await gesture(-76, 8)
  } else await click('message-reply:1')
  assert.equal(await banner.locator('b').textContent(), 'Ответ ассистенту')
  // Hold a real request and lose the connection before delivery.
  await page.evaluate(() => {
    const original = rpc
    window.replyTest = { nonces: [] }
    rpc = async (p, req) => {
      if (req.type === 'turn') {
        replyTest.nonces.push(req.nonce)
        if (replyTest.nonces.length === 1) {
          await new Promise((ok) => { replyTest.release = ok })
          throw Error('offline')
        }
      }
      return original(p, req)
    }
  })
  await send('reply-probe')
  await wait(() => !!replyTest.release)
  assert.equal(await banner.count(), 0)
  assert.equal(await messages.locator('.outgoing .message-quote span').textContent(), 'ok-first')
  await page.evaluate(() => replyTest.release())
  await banner.waitFor()
  assert.equal(await draft.inputValue(), 'reply-probe')
  assert.equal(await banner.locator('span').textContent(), 'ok-first')
  await click('send')
  await done('quoted assistant 1 ok-first')
  assert.equal(await page.evaluate(() => replyTest.nonces[0] === replyTest.nonces[1]), true)
  assert.equal(await bubbles.count(), 4)
  assert.equal(await bubbles.last().locator('.message-quote b').textContent(), 'Ассистент')
  console.log('PASS assistant quote, optimistic bubble, failure recovery and retry')

  const phrase = 'Покажи два варианта главного экрана и сравни их на узком телефоне.'
  await send(phrase)
  await done('ok-' + phrase)
  await bubbles.last().locator('.reply-action').click()
  await send('Начни со второго варианта')
  await done('ok-Начни со второго варианта')
  await messages.locator('.agent-text .reply-action').last().click()
  await draft.fill('Добавь к нему тёмную тему')
  for (const dark of [true, false]) {
    await page.evaluate((dark) => { s.dark = dark; draw() }, dark)
    await capture(dark ? 'dark' : 'light')
    assert.deepEqual(await page.evaluate(() =>
      [...document.querySelectorAll('.transcript, .main, .composer, .reply-banner, .bubble, .message-quote')]
        .filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className)), [])
  }
  await click('cancel-reply')
  // Reply with an upload. Its label is public but its contents must not
  // reappear when replying to that message in turn.
  await click('message-reply:0')
  await page.evaluate(() => {
    current().files = [{ name: 'notes.txt', body: btoa('private bytes'), size: 13 }]
    draw()
  })
  await send('reply-probe')
  await done('quoted user 0 first')
  assert.equal(await bubbles.last().locator('.sent-file').count(), 1)
  assert.equal(await bubbles.last().locator('.message-quote span').textContent(), 'first')
  await bubbles.last().locator('.reply-action').click()
  assert.equal(await banner.locator('span').textContent(), 'reply-probe notes.txt')
  await send('reply-probe')
  await wait(() => current()?.messages.at(-1)?.text.endsWith('reply-probe\nnotes.txt'))
  await wait(() => !current().working && !current().submitting)
  console.log('PASS attachment caption and filename in quote, no re-upload')
  await send('deep-history')
  await done('ok-deep-history')
  await wait(() => current().archived >= 3100)
  // Build a reply to the first row; the refreshed client does not yet have
  // that page. A quote must navigate through both archive and DOM windows.
  await page.evaluate(async () => {
    const c = current()
    await rpc(peer(), { type: 'turn', id: c.remote, profile: c.profile, nonce: 'reply-archived',
      text: 'reply-probe', replyTo: { chat: c.remote, index: 0, role: 'user' } })
    await refreshAfterWrite(peer())
  })
  await done('quoted user 0 first')
  await page.reload()
  await page.evaluate(() => { if (desktop()) window.coveHostStarted() })
  await wait(() => current()?.remote === 'chat-shared' && current()?.page > 0)
  await done('quoted user 0 first')
  assert.equal(await messages.locator('[data-a="message-reply:0"]').count(), 0)
  await click('quote-jump:0')
  await wait(() => !!$('.real-thread [data-a="message-reply:0"]'))
  assert(await page.evaluate(() => {
    const view = $('.transcript').getBoundingClientRect()
    const row = $('[data-a="message-reply:0"]').parentElement.getBoundingClientRect()
    return row.top >= view.top - 1 && row.bottom <= view.bottom
  }))
  await click('latest')
  await done('quoted user 0 first')
  console.log('PASS reload and exact jump from the latest window to the archived original and back')

  await page.evaluate(() => openAssistant())
  const note = page.locator('#assistant-note')
  await note.fill('hello')
  await click('hub-send')
  await page.locator('.hub-thread .agent-text .reply-action').last().waitFor()
  await page.locator('.hub-thread .agent-text .reply-action').last().click()
  await note.fill('reply-probe')
  await click('hub-send')
  await page.locator('.hub-thread .agent-text').filter({ hasText: 'quoted assistant 1 ok-hello' }).waitFor()
  assert.equal(await page.locator('.hub-thread .message-quote span').textContent(), 'ok-hello')
  console.log('PASS Riff Assistant uses the selected original on the primary Mac')
}
