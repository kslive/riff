import assert from 'node:assert/strict'

// Independent storage, one primary, same remote chat. Share only the test transport.
export async function testTablet({ page, bridge, engine }) {
  const tablet = await page
    .context()
    .browser()
    .newPage({
      viewport: { width: 820, height: 1180 },
      locale: 'ru-RU',
      hasTouch: true,
      isMobile: true,
      reducedMotion: 'reduce',
    })
  const errors = []
  tablet.setDefaultTimeout(7500)
  tablet.on('pageerror', (err) => errors.push(err.message))
  await tablet.exposeFunction('bridgeCall', bridge)
  if (engine === 'chromium')
    await tablet.route('**/native?*', async (route) => {
      const response = await route.fetch()
      const body = (await response.text()).replace(
        '<head>',
        '<head><meta name="cove-native" content="phone">',
      )
      await route.fulfill({ response, body })
    })
  await tablet.addInitScript((engine) => {
    if (window !== window.top) return
    if (engine === 'webkit') {
      const cove = {
        postMessage({ id, message }) {
          window.bridgeCall(message).then((result) => window.coveReply(id, result))
        },
      }
      Object.defineProperty(window, 'webkit', {
        value: { messageHandlers: { cove } },
      })
      return
    }
    window.CoveAndroid = {
      appearance() {},
      send(ticket, id, message) {
        if (ticket === 'phone') window.bridgeCall(message).then((result) => window.coveReply(id, result))
      },
    }
  }, engine)
  return { tablet, errors }
}

export async function verifyChoices({ page, click, bridge, engine }) {
  const { tablet, errors } = await testTablet({ page, bridge, engine })
  const openTablet = async () => {
    await tablet.waitForFunction(() => ls.peers.length === 2)
    if (await tablet.evaluate(() => current()?.remote !== 'chat-shared')) {
      const row = tablet.locator('[data-a^="chat:"][data-a$=".chat-shared"]:visible').first()
      if (!(await row.isVisible())) await tablet.locator('[data-a="left"]:visible').first().tap()
      await row.tap()
    }
    await tablet.waitForFunction(() => peer()?.via && current()?.lastSession?.id === 'chat-shared')
  }
  const menu = async (target) => target.locator('[data-a="menu:models"]:visible').first().click()
  const macLevel = page.locator('#effort-range')
  const tabletLevel = tablet.locator('#effort-range')
  const tabletPick = async (value) => {
    if (engine === 'chromium') return tabletLevel.selectOption(value)
    await tabletLevel.press(value === 'persistent' ? 'End' : 'Home')
  }
  const visibleChoice = (target, effort) =>
    target.waitForFunction((effort) => {
      const field = document.querySelector('#effort-range')
      return (
        current()?.effort === effort &&
        field &&
        (field.tagName === 'SELECT' ? field.value : modelCaps(current()).efforts[field.value]) === effort
      )
    }, effort)
  try {
    await tablet.goto(page.url())
    await openTablet()
    await menu(tablet)
    assert.equal(await tabletLevel.inputValue(), engine === 'webkit' ? '1' : 'medium')
    const before = await page.evaluate(() => current().turnRev)
    await click('menu:models')
    await macLevel.press('End')
    assert.equal(await page.evaluate(() => current().effort), 'persistent')
    await visibleChoice(tablet, 'persistent')
    assert.equal(await tablet.evaluate(() => current().turnRev), before)
    console.log(engine, '· Mac → tablet before sending, same open chat')

    await tabletPick('low')
    await visibleChoice(page, 'low')
    await page.keyboard.press('Escape')
    const draft = page.locator('#draft')
    await draft.fill('Local draft')
    await tabletPick('persistent')
    await page.waitForFunction(() => current().effort === 'persistent')
    assert.equal(await draft.inputValue(), 'Local draft')
    assert.ok(await draft.evaluate((el) => document.activeElement === el))
    assert.equal(await page.evaluate(() => current().turnRev), before)
    console.log(engine, '· tablet → Mac while editing, draft and transcript untouched')

    // A disconnected device can save a local edit and replay it on reconnect,
    // but only if the other client has not changed the base revision.
    const disconnect = () =>
      tablet.evaluate(async () => {
        const p = peer()
        if (p.loading) await p.loading
        const orig = rpc
        rpc = async (target, message) => {
          if (target === p) throw Error('offline')
          return orig(target, message)
        }
        window.reconnect = async () => {
          rpc = orig
          await refreshOne(p)
        }
        await refreshOne(p)
        await refreshOne(p)
        return p.offline
      })
    assert.equal(await disconnect(), true)
    await tabletPick('low')
    await tablet.evaluate(() => window.reconnect())
    await page.waitForFunction(() => current().effort === 'low')
    assert.equal(await disconnect(), true)
    await tabletPick('persistent')
    await click('menu:models')
    await macLevel.press('ArrowRight')
    await page.waitForFunction(() => current().effort === 'medium' && !pendingChoices.has(current().id))
    await tablet.evaluate(() => window.reconnect())
    await visibleChoice(tablet, 'medium')
    await macLevel.press('End')
    await visibleChoice(tablet, 'persistent')
    await page.keyboard.press('Escape')
    console.log(engine, '· offline edits, recovery and newer remote revision')

    // Delay an edit until a different selection is already committed.
    await tablet.evaluate(() => {
      const orig = rpc
      rpc = async (p, msg) => {
        if (msg.type === 'chat_choice') {
          await new Promise((ok) => {
            window.resumeEdit = ok
          })
          rpc = orig
        }
        return orig(p, msg)
      }
    })
    await tabletPick('low')
    await tablet.waitForFunction(() => !!window.resumeEdit)
    await click('menu:models')
    await macLevel.press('ArrowLeft')
    await page.waitForFunction(() => current().effort === 'ultra' && !pendingChoices.has(current().id))
    await tablet.evaluate(() => window.resumeEdit())
    await visibleChoice(tablet, 'ultra')
    await tablet.reload()
    await openTablet()
    assert.equal(await tablet.evaluate(() => current().effort), 'ultra')
    assert.equal(await tablet.evaluate(() => current().turnRev), before)
    console.log(engine, '· delayed stale write rejected, relaunch keeps the new selection')

    // Send before the debounce expires. The exact selected level must be used.
    await macLevel.press('End')
    await page.keyboard.press('Escape')
    await draft.press('Enter')
    await page.waitForFunction(
      () => current().lastSession?.effort === 'persistent' && !current().working && !current().submitting,
    )
    await tablet.waitForFunction(
      () =>
        current().lastSession?.effort === 'persistent' &&
        current().messages.at(-1)?.text === 'ok-Local draft',
    )
    assert.equal(
      await tablet.evaluate(
        () => current().messages.filter((m) => m.role === 'user' && m.text === 'Local draft').length,
      ),
      1,
    )
    console.log(engine, '· immediate send carries latest effort exactly once')
    await click('hub-open')
    const note = page.locator('#assistant-note')
    await note.fill('hello')
    await note.press('Enter')
    await page.waitForFunction(() => assistantHistory().status === 'done')
    await tablet.evaluate(() => openAssistant())
    await tablet.waitForFunction(() => assistantHistory().status === 'done')
    await tablet.locator('[data-a="menu:hubProfiles"]:visible').first().click()
    await click('menu:hubProfiles')
    await macLevel.press('End')
    await tablet.waitForFunction(() => assistantRoom()?.effort === 'xhigh')
    assert.equal(await tabletLevel.inputValue(), engine === 'webkit' ? '3' : 'xhigh')
    await tabletPick('low')
    await page.waitForFunction(() => assistantRoom()?.effort === 'low')
    assert.equal(await macLevel.inputValue(), '0')
    assert.equal(
      await page.evaluate(() => ls.runs.find((r) => r.remote === 'chat-shared').effort),
      'persistent',
    )
    console.log(engine, '· Assistant follows its own room, regular chats stay separate')
    assert.deepEqual(errors, [])
  } finally {
    await tablet.close()
  }
}
