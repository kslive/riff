import assert from 'node:assert/strict'

// Two real hosts, temporary profiles, same chat title. A snapshot never
// counts as opening a conversation, including after a page reload.
export async function verifyUnread({ page, click, mobile = false }) {
  const wait = (fn, arg) => page.waitForFunction(fn, arg)
  const sidebar = async () => {
    if (mobile && !(await page.locator('#tree:visible').count())) await click('left')
  }
  const chat = (id) => page.locator('[data-a^="chat:"][data-a$=".' + id + '"]:visible').first()
  const main = 'chat-main',
    shared = 'chat-shared'
  const ready = () =>
    wait(
      () =>
        ls.peers.length === 2 &&
        ls.runs.filter((c) => c.completedTurn).length >= 2 &&
        current()?.remote === 'chat-shared' &&
        current().loaded != null,
    )
  const reload = async () => {
    await page.reload()
    if (!mobile) await page.evaluate(() => window.coveHostStarted())
    await ready()
  }
  const viewed = (id) =>
    wait((id) => {
      const c = current()
      return (
        c?.remote === id &&
        !!c.completedTurn &&
        c.loaded === c.turnRev &&
        hostOf(c).seenResults.get(id) === c.completedTurn
      )
    }, id)
  const turn = async (id, text) => {
    const rev = await page.evaluate(
      async ({ id, text }) => {
        const c = ls.runs.find((r) => r.remote === id)
        const p = hostOf(c)
        await rpc(p, { type: 'turn', id, profile: c.profile, text, nonce: randomId() })
        await refreshOne(p)
        return c.turnRev
      },
      { id, text },
    )
    // The stream can see the final reply before the next list snapshot.
    await wait(
      ({ id, rev }) =>
        ls.runs.some((c) => {
          if (c.remote !== id || c.turnRev <= rev || c.working || c.status === 1) return false
          return hostOf(c).snapshot.chats.find((t) => t.id === id)?.rev === c.turnRev
        }),
      { id, rev },
    )
  }
  const unread = (id) =>
    page.evaluate((id) => {
      const c = ls.runs.find((r) => r.remote === id)
      return unreadResult(c, hostOf(c))
    }, id)
  await ready()
  await sidebar()
  assert.equal(await page.locator('.unread-result').count(), 0)
  const group = await page.evaluate(async () => {
    const p = ls.peers.find((p) => p.primary)
    const org = await storeOrg(p, {
      type: 'folder_save',
      name: 'Проект',
      id: '',
      parent: '',
      kind: 'folder',
      color: '#219565',
      icon: 'folder',
      pinned: true,
    })
    const id = org.folders.at(-1).id
    await storeOrg(p, { type: 'file_chat', chat: 'chat-main', folder: id })
    await storeOrg(p, { type: 'rename_chat', chat: 'chat-main', previous: '', name: 'Проверка сборки' })
    await storeOrg(peer(), {
      type: 'rename_chat',
      chat: 'chat-shared',
      previous: '',
      name: 'Проверка сборки',
    })
    s.dark = true
    draw()
    return 'lib-fold:' + macs().indexOf(p) + ':' + id
  })
  await click(group)
  await turn(main, 'unpublished')
  assert.equal(await unread(shared), false)
  const folder = page.locator('[data-a="' + group + '"]:visible')
  await folder.locator('.unread-result').waitFor()
  assert.match(await folder.getAttribute('aria-label'), /Новый результат 1/)
  await click('fold:0')
  await page.locator('[data-a="fold:0"]:visible .unread-result').waitFor()
  await click('fold:0')
  await click(group)
  await chat(main).locator('.unread-result').waitFor()
  assert.match(await chat(main).getAttribute('aria-label'), /Новый результат/)
  assert.equal(await chat(shared).locator('.unread-result').count(), 0)
  assert.equal(
    await chat(main)
      .locator('.unread-result')
      .evaluate((dot) => {
        const face = getComputedStyle(dot, '::before')
        return (
          dot.matches('.chat-row > .mark:last-child') &&
          face.boxShadow !== 'none' &&
          face.width === '5px' &&
          face.height === '5px' &&
          face.animationName === 'none'
        )
      }),
    true,
  )
  if (process.env.RIFF_UNREAD_SHOTS) {
    const tree = await page.locator('#tree:visible').first().boundingBox()
    const last = await chat(shared).boundingBox()
    await page.screenshot({
      clip: { ...tree, height: last.y + last.height - tree.y + 10 },
      path: 'out/interrupt-qa/unread-' + (mobile ? 'android' : 'mac') + '.png',
    })
  }
  await wait(() => !pendingFolds.size && !foldWrites.size)
  await reload()
  await sidebar()
  await chat(main).locator('.unread-result').waitFor()
  console.log('PASS baseline, same reply text, other Mac, folded folder, Mac and reload')
  await click('toggle:tasks')
  const board = page.frameLocator('#plugslot iframe')
  if (mobile) {
    // Narrow boards use either tabs or a single expanded column.
    const tab = board.locator('[data-lane="review"]')
    const strip = board.locator('.lane-review.collapsed [data-lane-toggle="review"]')
    await board.locator('[data-lane="review"], .lane-review').first().waitFor()
    if (await tab.isVisible()) await tab.click()
    else if (await strip.isVisible()) await strip.click()
  }
  const review = board.locator('.lane-review .tcard[data-details$=".chat-main"]')
  await review.waitFor()
  assert.equal(await board.locator('.lane-done .tcard[data-details$=".chat-main"]').count(), 0)
  assert.equal(await board.locator('.lane-review .tcard[data-details$=".chat-shared"]').count(), 0)
  await review.locator('.c-title').click()
  const openChat = board.locator('.dcard [data-act="open"]')
  await openChat.waitFor()
  assert.equal(await unread(main), true)
  // Hold the body after the user picks a row, then deliver it in the background.
  await page.evaluate(() => {
    const original = rpc
    rpc = async (p, msg) => {
      if (msg.type !== 'chat' || msg.id !== 'chat-main') return original(p, msg)
      rpc = original
      const response = await original(p, msg)
      await new Promise((resolve) => {
        window.releasePage = resolve
      })
      return response
    }
  })
  await openChat.click()
  await wait(() => !!window.releasePage)
  assert.equal(await unread(main), true)
  await page.evaluate((mobile) => {
    if (mobile) Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    else window.riffKeyWindow(false)
    window.releasePage()
  }, mobile)
  await wait(() => current()?.loaded === current()?.turnRev && current()?.messages.length >= 4)
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))))
  assert.equal(await unread(main), true)
  await page.evaluate((mobile) => {
    if (mobile) {
      delete document.hidden
      document.dispatchEvent(new Event('visibilitychange'))
    } else window.riffKeyWindow(true)
  }, mobile)
  await viewed(main)
  assert.equal(await page.evaluate(() => taskSignal().total[2]), 0)
  console.log('PASS Tasks keeps the reply in Review through card details until the chat is visible')
  await sidebar()
  assert.equal(await chat(main).locator('.unread-result').count(), 0)
  await chat(shared).click()
  await viewed(shared)
  await reload()
  assert.equal(await unread(main), false)
  await turn(shared, 'History\n'.repeat(100) + 'unpublished')
  await viewed(shared)
  // Hold a new reply while the reader is already at the bottom of the
  // open chat. The list alone must neither flash a dot nor mark it read.
  await page.evaluate(async () => {
    const p = peer()
    await p.loading
    const { remote, loaded } = current()
    const original = rpc
    rpc = async (target, msg) => {
      const response = await original(target, msg)
      if (
        target === p &&
        msg.type === 'chat' &&
        msg.id === remote &&
        response.session?.status === 'done' &&
        response.session.rev > loaded
      ) {
        rpc = original
        await new Promise((resolve) => {
          window.releaseTail = resolve
        })
      }
      return response
    }
  })
  await turn(shared, 'unpublished')
  await wait(() => !!window.releaseTail)
  assert.equal(await unread(shared), true)
  if (!mobile) assert.equal(await chat(shared).locator('.unread-result').count(), 0)
  await page.evaluate(() => {
    $('.transcript').scrollTop = 40
  })
  await wait(() => endDistance($('.transcript')) > 100)
  await page.evaluate(() => window.releaseTail())
  await wait(() => current()?.loaded === current()?.turnRev)
  assert.equal(await unread(shared), true)
  await sidebar()
  await chat(shared).locator('.unread-result').waitFor()
  await chat(main).click()
  await viewed(main)
  await sidebar()
  await chat(shared).locator('.unread-result').waitFor()
  await chat(shared).click()
  await viewed(shared)
  assert.equal(await unread(shared), false)
  if (!mobile) assert.equal(await chat(shared).locator('.hint').count(), 1)
  console.log('PASS no active flash and no early acknowledgement on a delayed final body')
  await turn(main, 'unpublished')
  assert.equal(await unread(main), true)
  console.log('PASS delayed body, hidden client, read after foreground, persistence and repeat')
  await page.evaluate(() => {
    $('.transcript').scrollTop = 40
  })
  await wait(() => endDistance($('.transcript')) > 100)
  await turn(shared, 'unpublished')
  await wait(() => current()?.loaded === current()?.turnRev)
  assert.equal(await unread(shared), true, 'reading older messages must not dismiss a new result')
  await click('latest')
  await viewed(shared)
  assert.equal(await unread(main), true)
  // The fast foreground stream may deliver the final body before the
  // slower list refresh. Leave the chat with that reply already visible.
  await page.evaluate(async () => {
    const c = current(),
      p = peer()
    await p.loading
    const original = rpc
    rpc = (host, req) =>
      host === p && req.type === 'snapshot' ? Promise.resolve({ same: true }) : original(host, req)
    window.restoreList = async () => {
      rpc = original
      await p.loading
      await refreshOne(p)
    }
    await rpc(p, { type: 'turn', id: c.remote, profile: c.profile, text: 'unpublished', nonce: randomId() })
  })
  await wait(() => {
    const c = current()
    if (
      c.loaded > peer().snapshot.chats.find((t) => t.id === c.remote).rev &&
      c.lastSession?.status === 'done' &&
      c.status === 3
    )
      return atThreadEnd($('.transcript'))
    void loadBody(c, true)
    return false
  })
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))))
  assert.equal(await page.evaluate(() => current().lastSession.status), 'done')
  await sidebar()
  await chat(main).click()
  await viewed(main)
  await page.evaluate(() => window.restoreList())
  assert.equal(await unread(shared), false, 'the list arrived after the visible body')
  await wait((id) => {
    const c = ls.runs.find((r) => r.remote === id)
    return !hostOf(c).snapshot.resultSync || (c.resultSeen && !hostOf(c).pendingReads.has(id))
  }, shared)
  await turn(shared, 'startup-failed')
  assert.equal(await unread(shared), false)
  await turn(shared, 'notify-partial')
  assert.equal(await unread(shared), false)
  await turn(shared, 'notify-finish')
  assert.equal(await unread(shared), true)
  await sidebar()
  await chat(shared).locator('.unread-result').waitFor()
  await chat(shared).click()
  await viewed(shared)
  console.log('PASS history reading, latest button, failure, partial plan and fresh completion')
}
