import assert from 'node:assert/strict'
import { pilot } from './pilot.mjs'

// A real native UI with deterministic boundaries for owner, route, ack and chat.
const engine = process.argv[2] || 'webkit'
const mobile = process.env.RIFF_ANDROID === '1'
const output = process.env.RIFF_FLOW_SHOTS
await pilot(engine, async ({ page, goto, click }) => {
  await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1220, height: 790 })
  if (output) await page.emulateMedia({ reducedMotion: 'no-preference' })
  const capture = async (label) => {
    if (!output) return
    // Captures are for visual review only. Assertions use the explicit gates.
    await page.waitForTimeout(label === 'cold' ? 770 : 450)
    await page.screenshot({ path: output + '/' + engine + '-' + label + '.png' })
  }
  await page.route('**/native?*', async (route) => {
    const response = await route.fetch()
    const html = (await response.text()).replace(
      '<head>',
      '<head><meta name="cove-native" content="fixture">',
    )
    await route.fulfill({ response, body: html })
  })
  await page.addInitScript((mobile) => {
    if (window !== window.top) return
    const self = 'a'.repeat(43),
      other = 'b'.repeat(43)
    const profiles = [{ id: 'codex', label: 'Codex', tools: 'codex' }]
    const main = { host: self, name: 'Factory main', primary: true, profiles }
    const remote = { host: other, name: 'Factory remote', profiles }
    const test = (window.flow = { self, other, hosts: 0, turns: [], seen: [], rev: 1 })
    const scenario = location.hash.slice(1)
    const remotes = [remote]
    if (scenario === 'tree')
      for (let i = 0; i < 22; i++) {
        remotes.push({ ...remote, host: String.fromCharCode(99 + i).repeat(43) })
      }
    const host = ['slow', 'manual', 'offline', 'owner-down', 'removed'].includes(scenario) ? other : self
    if (scenario !== 'empty')
      localStorage.setItem('cove.recent', JSON.stringify({ host, chat: host + '.room' }))
    else localStorage.clear()
    localStorage.setItem('cove.dark', scenario === 'file' ? 'false' : 'true')
    const gate = (key) =>
      new Promise((ok) => {
        test[key] = () => {
          delete test[key]
          ok()
        }
      })
    const init = async (cmd) => {
      if (cmd.op === 'hosts') {
        test.hosts++
        if ((scenario === 'denied' && !test.unlocked) || (scenario === 'locked' && test.hosts === 1))
          throw Error('pairing unavailable')
        if (scenario === 'empty' || (scenario === 'recover' && test.hosts === 1)) return []
        return [main]
      }
      if (cmd.op === 'ota_check') return { current: 78, disabled: true }
      if (cmd.op !== 'call') return []
      const routed = cmd.request.type === 'route'
      const req = routed ? cmd.request.request : cmd.request
      const chat = () => ({
        id: scenario === 'new' && test.rev > 1 ? test.turns[0].id : 'room',
        profile: 'codex',
        agent: 'Codex',
        title: routed ? 'Аудиоплеер' : 'Библиотека',
        rev: test.rev,
        updated: Date.now() - 40000,
        status: test.rev === 2 ? 'working' : 'done',
      })
      if (req.type === 'snapshot') {
        const delayed = routed && cmd.request.host === other
        if (delayed && !test.remote) {
          await gate('remoteReady')
          test.remote = true
        }
        if (!routed && !test.main) {
          await gate('mainReady')
          test.main = true
        }
        if (!test.connected && ((routed && scenario === 'offline') || (!routed && scenario === 'owner-down')))
          throw Error('offline')
        const chats = [chat()]
        if (delayed && scenario === 'tree')
          for (let i = 0; i < 4; i++) chats.push({ ...chat(), id: 'room' + i })
        return {
          revision: 'index' + test.rev,
          messageReplies: true,
          profiles,
          chats,
          runs: [],
          remotes: routed || scenario === 'removed' ? [] : remotes,
          organization: { identity: { name: routed ? 'Студия' : 'Дом' }, folders: [], chats: {} },
        }
      }
      if (req.type === 'turn') {
        test.turns.push(req)
        await gate('ack')
        test.rev++
        return {}
      }
      if (req.type === 'chat') {
        if (scenario === 'history' && !test.failed) {
          test.failed = true
          throw Error('unavailable')
        }
        if (test.rev === 2 && !test.committed) {
          await gate('commit')
          test.committed = true
        }
        const messages =
          scenario === 'new' && test.rev > 1
            ? []
            : [
                { role: 'user', text: 'Что осталось по плееру?' },
                {
                  role: 'assistant',
                  text: 'Проверил библиотеку и очередь треков. Можно перейти к экрану воспроизведения.',
                },
              ]
        if (test.rev >= 2) {
          const turn = test.turns[0]
          const label = [turn.text, turn.files?.map((f) => f.name).join(' · ')].filter(Boolean).join('\n')
          const replyTo = turn.replyTo && { ...turn.replyTo, text: messages[turn.replyTo.index].text }
          messages.push({ role: 'user', text: label, replyTo, nonce: test.legacy ? undefined : turn.nonce })
        }
        if (test.rev >= 3) messages.push({ role: 'assistant', text: 'Экран готов.' })
        return { session: chat(), messages, queue: [] }
      }
      return {}
    }
    const post = ({ id, message }) =>
      init(JSON.parse(message)).then(
        (data) => window.coveReply(id, JSON.stringify({ data })),
        (err) => window.coveReply(id, JSON.stringify({ error: err.message })),
      )
    if (mobile)
      window.CoveAndroid = {
        appearance() {},
        send(ticket, id, message) {
          post({ id, message })
        },
      }
    else
      Object.defineProperty(window, 'webkit', {
        configurable: true,
        value: {
          messageHandlers: {
            host: { postMessage() {} },
            chrome: { postMessage() {} },
            cove: { postMessage: post },
          },
        },
      })
    new MutationObserver(() => {
      test.launchMark ??= document.querySelector('#shell .restore-mark')
      const bad =
        document.querySelector('.intro,.welcome .connect-card') ||
        document.querySelector('#tree')?.innerText.includes('Factory')
      if (bad && !test.seen.length) test.seen.push(bad.className || 'raw name')
    }).observe(document, { subtree: true, childList: true })
  }, mobile)
  const open = async (scenario) => {
    await goto(scenario, 'native')
    if (!mobile)
      await page.evaluate(() => {
        void window.coveHostStarted()
      })
  }
  const wait = (fn) => page.waitForFunction(fn)
  const resume = async (key) => {
    await page.waitForFunction((k) => !!flow[k], key)
    await page.evaluate((k) => {
      flow[k]()
    }, key)
  }
  await open('return')
  await wait(() => !!flow.mainReady)
  await page.evaluate(() => draw()) // e.g. window resize during restore
  assert.ok(await page.evaluate(() => flow.launchMark && flow.launchMark === $('#shell .restore-mark')))
  await capture('cold')
  const partial = await page.evaluate(
    () => !!$('.intro,.welcome .connect-card') || document.body.innerText.includes('Factory'),
  )
  await resume('mainReady')
  await wait(() => current()?.loaded === 1 && !ls.starting)
  if (mobile) await click('left')
  await wait(() => !!flow.remoteReady)
  const leaked = await page.evaluate(
    () => $('#tree')?.innerText.includes('Factory') || !!$('#tree .empty-row'),
  )
  await capture('peers')
  await resume('remoteReady')
  await page.locator('#tree .chat-row').filter({ hasText: 'Аудиоплеер' }).waitFor()
  await capture('ready')
  if (mobile) await page.evaluate(() => back())
  const draft = page.locator('#draft')
  await draft.fill('Покажи экран воспроизведения')
  await click('send')
  await wait(() => !!flow.ack)
  await page.evaluate(() => {
    flow.bubble = $('.real-thread .outgoing')
  })
  const frame = () =>
    page.evaluate(() => {
      const v = flow.bubble.getBoundingClientRect()
      return {
        top: Math.round(v.top),
        connected: flow.bubble.isConnected,
        activity: !!$('.real-thread .working-note'),
        busy: !!$('.outgoing[aria-busy]'),
        count: $('.real-thread').querySelectorAll('.bubble').length,
      }
    })
  const pending = await frame()
  await capture('pending')
  await resume('ack')
  await wait(() => !!flow.commit)
  const accepted = await frame()
  await resume('commit')
  await wait(() => current()?.loaded === 2 && !$('.outgoing'))
  const committed = await frame()
  await capture('working')
  console.log(engine, { partial, leaked, pending, accepted, committed })
  assert.equal(partial, false, 'no onboarding or raw names while restoring')
  assert.equal(leaked, false, 'no raw remote name or premature empty chat')
  assert.ok(pending.activity && pending.busy && !accepted.busy && committed.activity)
  for (const sample of [pending, accepted, committed]) {
    assert.equal(sample.count, 2)
    assert.ok(sample.connected)
    assert.ok(
      Math.abs(sample.top - pending.top) <= 1,
      'stable outgoing bubble from first frame to server echo',
    )
  }
  await page.evaluate(async () => {
    flow.rev = 3
    await loadBody(current(), true)
  })
  assert.equal(await page.locator('.working-note').count(), 0)
  assert.equal(await page.evaluate(() => flow.turns.length), 1)
  for (const scenario of ['recover', 'locked']) {
    await open(scenario)
    await wait(() => !!flow.mainReady)
    assert.deepEqual(await page.evaluate(() => flow.seen), [])
    assert.equal(await page.evaluate(() => flow.hosts), 2)
    await resume('mainReady')
    await wait(() => current()?.loaded === 1 && !ls.starting)
    assert.equal(await page.locator('.intro').count(), 0)
  }

  await open('denied')
  await page.locator('.restore-problem').waitFor()
  assert.equal(await page.evaluate(() => flow.hosts), 3)
  assert.equal(await page.locator('.intro').count(), 0)
  await capture('retry')
  await page.evaluate(() => {
    flow.unlocked = true
  })
  await click('retry-hosts')
  await resume('mainReady')
  await wait(() => current()?.loaded === 1 && !ls.starting)
  assert.equal(await page.locator('.restore-problem').count(), 0)

  // A slow route opens when ready, even after the initial deadline.
  await open('slow')
  await resume('mainReady')
  await wait(() => !!flow.remoteReady && !ls.starting)
  assert.equal(await page.evaluate(() => current()?.hostId || null), null)
  assert.ok(await page.evaluate(() => fromStore('recent', {}).host === flow.other))
  if (mobile) await click('left')
  await page.locator('.mac-loading').waitFor()
  await page.waitForTimeout(2250)
  await resume('remoteReady')
  await page.locator('#tree .chat-row').filter({ hasText: 'Аудиоплеер' }).waitFor()
  if (mobile) {
    assert.ok(await page.evaluate(() => s.nav), 'route may not close the drawer')
    await page.evaluate(() => back())
  }
  await wait(() => current()?.hostId === flow.other && current()?.loaded === 1)
  if (mobile) assert.notEqual(await page.evaluate(() => document.activeElement?.id), 'draft')
  assert.deepEqual(await page.evaluate(() => flow.seen), [])
  assert.equal(await page.locator('.chat-opening, .restoring').count(), 0)
  await capture('restored')

  // Explicit navigation wins over the previous session. Do not lose edits.
  await open('manual')
  await resume('mainReady')
  await wait(() => !!flow.remoteReady && !ls.starting)
  if (mobile) await click('left')
  await page.locator('#tree .chat-row').filter({ hasText: 'Библиотека' }).click()
  await wait(() => current()?.hostId === flow.self && current()?.loaded === 1)
  await draft.fill('Сохранить черновик')
  await draft.evaluate((el) => {
    el.setSelectionRange(2, 7)
    flow.input = el
  })
  await resume('remoteReady')
  await wait(() => ls.peers[1]?.name === 'Студия' && !ls.peers[1].loading)
  assert.ok(
    await page.evaluate(() => current().hostId === flow.self && fromStore('recent', {}).host === flow.self),
  )
  assert.equal(await draft.inputValue(), 'Сохранить черновик')
  assert.deepEqual(
    await draft.evaluate((el) => [
      el === flow.input,
      document.activeElement === el,
      el.selectionStart,
      el.selectionEnd,
    ]),
    [true, true, 2, 7],
  )
  assert.deepEqual(await page.evaluate(() => flow.seen), [])

  await open('offline')
  await resume('mainReady')
  await resume('remoteReady')
  await page.locator('[data-a="retry-index"]').waitFor()
  assert.equal(await page.locator('.restoring,.intro').count(), 0)
  assert.ok(await page.evaluate(() => fromStore('recent', {}).host === flow.other))
  await page.evaluate(() => {
    flow.connected = true
  })
  await click('retry-index')
  await wait(() => current()?.hostId === flow.other && current()?.loaded === 1)
  assert.equal(await page.locator('.welcome,.restoring').count(), 0)

  // A saved secondary can be unreachable until the primary recovers.
  // Never write a fallback over that destination while its index is unknown.
  await open('owner-down')
  await resume('mainReady')
  await page.locator('[data-a="retry-index"]').waitFor()
  assert.ok(await page.evaluate(() => ls.restoreTarget?.host === flow.other && !current()))
  await page.evaluate(() => {
    flow.connected = true
  })
  await click('retry-index')
  await resume('remoteReady')
  await wait(() => current()?.hostId === flow.other && current()?.loaded === 1)
  assert.equal(await page.locator('.intro,.restoring,.welcome').count(), 0)
  await open('removed')
  await resume('mainReady')
  await wait(() => !ls.starting && current()?.loaded === 1)
  assert.ok(
    await page.evaluate(() => !ls.restoreTarget && current().hostId === flow.self && !$('.mac-loading')),
  )

  await open('history')
  await resume('mainReady')
  await resume('remoteReady')
  await page.locator('[data-a="retry-body"]').waitFor()
  await click('retry-body')
  await wait(() => current()?.loaded === 1)
  assert.equal(await page.locator('.chat-opening').count(), 0)
  assert.equal(await page.locator('.real-thread .agent-text').count(), 1)

  // Hydrate a group above the viewport while a lower one is being read.
  await open('tree')
  await resume('mainReady')
  await wait(() => !!flow.remoteReady && !ls.starting && ls.peers.length === 24)
  if (mobile) await click('left')
  await page.locator('#tree .mac-group:nth-child(24) .chat-row').waitFor({ state: 'attached' })
  const anchor = await page.evaluate(() => {
    const tree = $('#tree')
    const row = (flow.anchor = tree.children[6])
    tree.scrollTop += row.getBoundingClientRect().top - tree.getBoundingClientRect().top + 2
    return row.getBoundingClientRect().top
  })
  await resume('remoteReady')
  await wait(() => !ls.peers[1].loading && !$('#tree .mac-loading'))
  const drift = await page.evaluate((top) => Math.abs(flow.anchor.getBoundingClientRect().top - top), anchor)
  assert.ok(drift <= 1, 'scroll moved ' + drift + 'px when a Mac above the viewport opened')
  assert.equal(await page.locator('#tree .mac-group:nth-child(2) .chat-row').count(), 5)
  console.log(engine, 'sidebar shift:', drift)
  // Only an explicit send plays the entrance. Never replay on status or echo.
  for (const mode of ['normal', 'reduced', 'disabled']) {
    await page.emulateMedia({ reducedMotion: mode === 'reduced' ? 'reduce' : 'no-preference' })
    await open('new')
    await resume('mainReady')
    await resume('remoteReady')
    await wait(() => !ls.starting && !!current())
    await page.evaluate((mode) => {
      s.motion = mode === 'disabled' ? 'none' : 'signature'
      flow.legacy = mode === 'reduced'
      const p = ls.peers[0]
      startAgent(p, p.profiles[0])
      const animate = Element.prototype.animate
      flow.shows = 0
      Element.prototype.animate = function (...args) {
        if (this.matches('.outgoing')) flow.shows++
        return animate.apply(this, args)
      }
    }, mode)
    await draft.fill('Первое сообщение в новом чате')
    const early = await page.evaluate(() => {
      void action('send')
      flow.bubble = $('.real-thread .outgoing')
      flow.note = $('.real-thread .working-note')
      return {
        echo: !!flow.bubble,
        active: !!flow.note,
        stop: !!$('[data-a="agent-stop"]'),
        draft: $('#draft').value,
      }
    })
    assert.deepEqual(early, { echo: true, active: true, stop: false, draft: '' })
    const first = await frame()
    await resume('ack')
    await wait(() => !!flow.commit)
    await page.evaluate(() => draw())
    const acknowledged = await frame()
    await resume('commit')
    await wait(() => current()?.loaded === 2 && !$('.outgoing'))
    const saved = await frame()
    assert.ok(await page.evaluate(() => flow.note === $('.real-thread .working-note')))
    assert.equal(await page.evaluate(() => flow.shows), mode === 'normal' ? 1 : 0)
    if (mode !== 'normal')
      assert.equal(await page.evaluate(() => $('.turn-dots i').getAnimations().length), 0)
    for (const point of [first, acknowledged, saved]) {
      assert.equal(point.count, 1)
      assert.ok(point.activity && point.connected)
      assert.ok(Math.abs(point.top - first.top) <= 1, 'first message moved before history arrived')
    }
    await page.locator('.working-note [data-a="agent-stop"]').waitFor()
    assert.equal(await page.evaluate(() => flow.turns.length), 1)
    console.log(engine, mode, 'first message y:', first.top, acknowledged.top, saved.top)
  }

  // A multiline send replaces the quote and document chips immediately.
  // The host may acknowledge while we are already typing the next message.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  for (const theme of ['file', 'file-dark']) {
    await open(theme)
    await wait(() => !!flow.mainReady)
    assert.equal(
      await page.evaluate(() => document.documentElement.classList.contains('dark')),
      theme === 'file-dark',
    )
    assert.equal(
      await page.evaluate(
        () =>
          new Set(
            Array.from(
              document.querySelectorAll('.restore-trail i'),
              (v) => getComputedStyle(v).animationDelay,
            ),
          ).size,
      ),
      3,
    )
    await resume('mainReady')
    await resume('remoteReady')
    await wait(() => current()?.loaded === 1 && !ls.starting)
    await click('message-reply:1')
    await page.evaluate(() => {
      current().files = [{ name: 'player.txt', body: 'YWJj', size: 3 }]
      draw()
    })
    await draft.fill('Добавь обложку альбома.\nПокажи, как будет выглядеть плеер.')
    await capture(theme + '-draft')
    await click('send')
    await wait(() => !!flow.ack)
    await page.evaluate(() => {
      flow.bubble = $('.real-thread .outgoing')
    })
    const file = await frame()
    assert.equal(await page.locator('.reply-banner, .draft-file').count(), 0)
    assert.equal(await page.locator('.outgoing .sent-file').count(), 1)
    assert.equal(await page.locator('.outgoing .message-quote').count(), 1)
    await draft.fill('Следующее сообщение')
    await capture(theme)
    await resume('ack')
    await wait(() => !!flow.commit)
    await resume('commit')
    await wait(() => current()?.loaded === 2 && !$('.outgoing'))
    const echo = await frame()
    assert.ok(
      echo.connected && echo.count === 2 && echo.activity && Math.abs(echo.top - file.top) <= 1,
      JSON.stringify({ file, echo }),
    )
    assert.equal(await page.locator('.real-thread .sent-file').count(), 1)
    assert.equal(await page.locator('.real-thread .message-quote').count(), 1)
    assert.equal(await draft.inputValue(), 'Следующее сообщение')
    assert.equal(await page.evaluate(() => flow.turns.length), 1)
    await capture(theme + '-committed')
  }

  await open('empty')
  await page.locator('.intro').waitFor()
  assert.equal(await page.locator('.chat-row,.mac-loading,.restoring,.restore-problem').count(), 0)
  console.log(
    engine,
    'PASS restore, failure recovery, slow route, drawer, manual choice, offline, history, file, reply, themes & onboarding',
  )
})
