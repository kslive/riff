import { verifyMetrics } from './verify-metrics.mjs'
// Android bridge boundary on Chromium. live.py supplies the paired hosts and
// offline agents. No emulator, camera, credentials or user workspaces required.
import assert from 'node:assert/strict'
import { verifyArchive } from './verify-archive.mjs'
import { verifyPhotos } from './photo_picker.mjs'

export async function verifyAndroid({ page, a, click, goto }) {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/native?*', async (route) => {
    const response = await route.fetch()
    const html = (await response.text()).replace(
      '<head>',
      '<head><meta name="cove-native" content="phone">',
    )
    await route.fulfill({ response, body: html })
  })
  await page.addInitScript(() => {
    if (window !== window.top) return
    window.CoveAndroid = {
      appearance() {},
      alerts(ticket, action) {
        if (ticket !== 'phone') return
        if (action === 'test' && this.enabled) this.tests = (this.tests || 0) + 1
        if (action === 'preview' || action === 'private') {
          this.preview = action === 'preview'
          queueMicrotask(() => window.riffAlertsChanged())
        }
        if (action === 'on' || action === 'off') {
          this.enabled = action === 'on'
          queueMicrotask(() => window.riffAlertsChanged())
        }
      },
      alertPreviews(ticket) {
        return ticket === 'phone' && !!this.preview
      },
      alertsEnabled: function (ticket) {
        return ticket === 'phone' && !!this.enabled
      },
      alertsIssue(ticket) {
        return ticket === 'phone' ? this.issue || '' : ''
      },
      takeAlert(ticket) {
        if (ticket !== 'phone' || !this.pending) return ''
        const target = this.pending
        this.pending = null
        return JSON.stringify(target)
      },
      send(ticket, id, message) {
        if (ticket !== 'phone') return
        const { op } = JSON.parse(message)
        if (op === 'voice_start') {
          this.voiceId = id
          return
        }
        if (op === 'voice_finish' || op === 'voice_cancel') {
          window.coveReply(this.voiceId, JSON.stringify({ data: 'Voice note' }))
          window.coveReply(id, JSON.stringify({ data: true }))
          return
        }
        if (op === 'peers') {
          const data = [{ name: 'Основной Mac' }]
          return queueMicrotask(() => window.coveReply(id, JSON.stringify({ data })))
        }
        window.bridgeCall(message).then((result) => window.coveReply(id, result))
      },
      scan(ticket) {
        if (ticket === 'phone') queueMicrotask(() => window.coveScan('cove1/demo-valid'))
      },
    }
  })
  const wait = (fn) => page.waitForFunction(fn)
  const draft = page.locator('#draft')
  const ready = () =>
    wait(() => current()?.delivery?.active && current()?.working && !current()?.submitting)
  const idle = () => wait(() => current() && !current().working && !current().submitting)
  const send = async (text) => {
    await draft.fill(text)
    await click('send')
  }
  await goto('', 'native')
  await click('nearby:0')
  await wait(() => mobilePrimary() && ls.peers.length === 2)
  await click('left')
  await page.locator('[data-a^="chat:"][data-a$=".chat-shared"]:visible').click()
  await wait(() => peer().via && current()?.remote === 'chat-shared')
  if (process.env.RIFF_QUESTIONS_CHECK) {
    const { verifyQuestions } = await import('./progress-questions.mjs')
    return verifyQuestions({ page, click, engine: 'android' })
  }
  if (process.env.RIFF_REPLY_CHECK) {
    const { verifyReplies } = await import('./replies.mjs')
    return verifyReplies({ page, click, engine: 'android' })
  }
  if (process.env.RIFF_SKILLS_CHECK) {
    const { verifySkills } = await import('./skills-ui.mjs')
    return verifySkills({ page, a, click, mobile: true })
  }
  if (process.env.RIFF_LIMIT_CHECK) {
    const { verifyLimit } = await import('./limit-ui.mjs')
    return verifyLimit({ page, click, mobile: true })
  }
  if (process.env.RIFF_UNREAD_CHECK) {
    const { verifyUnread } = await import('./unread.mjs')
    return verifyUnread({ page, click, mobile: true })
  }
  if (process.env.RIFF_SESSION_CHECK) {
    const { verifySessionID } = await import('./session-id.mjs')
    return verifySessionID({ page, click, mobile: true })
  }
  if (process.env.RIFF_PHOTO_CHECK) return verifyPhotos({ page, click, mobile: true })
  if (process.env.RIFF_DELIVERY_CHECK) {
    const { verifyDelivery } = await import('./delivery.mjs')
    return verifyDelivery({ page, click })
  }
  if (process.env.RIFF_SEND_CHECK) {
    const { verifyInstantSend } = await import('./instant-send.mjs')
    return verifyInstantSend({ page, click })
  }
  if (process.env.RIFF_CLI_CHECK) {
    const { verifyCliUpdates } = await import('./cli-updates.mjs')
    return verifyCliUpdates({ page, click })
  }
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'draft')
  await page.keyboard.type('Draft')
  await click('voice')
  await page.evaluate(() => window.coveVoiceUpdate(CoveAndroid.voiceId, 'listening', 'Voice', 0.3, 1))
  assert.equal(await page.locator('[data-voice-words]').textContent(), 'Voice')
  await click('voicecancel')
  assert.equal(await draft.inputValue(), 'Draft')
  await click('voice')
  await click('voiceok')
  assert.equal(await draft.inputValue(), 'Draft Voice note')
  await page.evaluate(() => action('menu:settings'))
  await click('prefs:alerts')
  assert.equal(await a('alerts:test').count(), 0)
  await click('alerts:on')
  await wait(() => alertsEnabled())
  await click('alerts:test')
  assert.equal(await page.evaluate(() => CoveAndroid.tests), 1)
  await page.evaluate(() => {
    CoveAndroid.issue = 'Android <test> blocked'
    window.riffAlertsChanged()
  })
  await page.getByText('Android <test> blocked', { exact: true }).waitFor()
  assert.equal(await page.locator('.preferences test').count(), 0)
  assert.equal(await page.evaluate(() => CoveAndroid.alertPreviews(nativeTicket)), false)
  await click('alerts:preview')
  await wait(() => CoveAndroid.alertPreviews(nativeTicket))
  await click('alerts:private')
  await wait(() => !CoveAndroid.alertPreviews(nativeTicket))
  await page.evaluate(async () => {
    back(); back()
    CoveAndroid.pending = { settings: true }
    await window.riffOpenAlert()
  })
  await wait(() => s.popup === 'settings' && s.prefPage === 'alerts')
  await click('alerts:off')
  await wait(() => !alertsEnabled())
  assert.equal(await a('alerts:test').count(), 0)
  await page.evaluate(() => { back(); back() })

  // An alert must address the routed chat and open the thread. Keep the
  // document tab and draft intact, even when starting from the Assistant.
  const navigation = await page.evaluate(async () => {
    const target = current()
    const w = workspaceFor(target)
    openAssistant()
    w.items.push({ ref: 'readme', name: 'README.md' })
    w.active = 'readme'
    CoveAndroid.pending = { host: target.hostId, chat: target.remote, profile: '' }
    await window.riffOpenAlert()
    const result = [current()?.id === target.id, s.assistant, w.active, w.items.length, current()?.draft]
    w.items.pop()
    return result
  })
  assert.deepEqual(navigation, [true, false, '', 1, 'Draft Voice note'])
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'draft')
  await draft.fill('')
  await click('menu:models')
  const effort = page.locator('select#effort-range')
  assert.equal(await effort.locator('option').count(), 7)
  await effort.selectOption('persistent')
  await page.reload()
  await wait(() => current()?.remote === 'chat-shared' && peer()?.via)
  assert.equal(await page.evaluate(() => current().effort), 'persistent')
  await click('voice')
  await page.evaluate(() => {
    const id = CoveAndroid.voiceId
    for (let i = 1; i < 25; i++) window.coveVoiceUpdate(id, 'listening', 'Voice draft', 0.1, i / 10, false)
  })
  await page.locator('[data-voice-words]').filter({ hasText: 'Voice draft' }).waitFor()
  if (process.env.RIFF_VOICE_QA)
    await page.locator('.composer:has(.dictation-strip)').screenshot({ path: 'out/mesh/voice-android.png' })
  await page.evaluate(() => {
    const id = CoveAndroid.voiceId
    for (let i = 25; i < 48; i++) window.coveVoiceUpdate(id, 'listening', 'Voice interim', 0.01, i / 10, true)
    window.coveReply(id, JSON.stringify({ data: 'duplicate' }))
  })
  await page.locator('.real-thread').getByText('ok-Voice note', {exact: true}).first().waitFor()
  await idle()
  assert.equal(await page.locator('.real-thread').getByText('ok-Voice note', {exact: true}).count(), 1)
  assert.equal(await draft.inputValue(), '')
  console.log('Android · final transcript auto-sent once through paired chat')
  await draft.fill('attach')
  // Drop only the routed snapshots. Neither client loses its pairing.
  const recovery = await page.evaluate(async () => {
    const p = peer()
    if (p.loading) await p.loading
    const saved = rpc
    const states = []
    let drops = 2
    let reset = false
    rpc = async (target, req) => {
      if (target === p && req.type === 'snapshot') {
        if (drops-- > 0) throw new Error('dropped')
        reset = req.since == null && req.runsRevision == null
      }
      return saved(target, req)
    }
    try {
      for (let i = 0; i < 3; i++) {
        await refreshOne(p)
        states.push([p.offline, p.retrying, current().effort, current().draft])
      }
    } finally {
      rpc = saved
    }
    return { states, reset, ownerLive: !mobilePrimary().offline }
  })
  assert.deepEqual(recovery, {
    states: [[false, true], [true, false], [false, false]].map((v) => [...v, 'persistent', 'attach']),
    reset: true, ownerLive: true,
  })
  await page.evaluate(async () => {
    const c = current()
    const caps = modelCaps(c)
    const levels = caps.efforts
    caps.efforts = levels.slice(0, -1)
    try {
      await sendTurn(c)
      if (!c.draft || !missingSetting(c)) throw Error('lost choice')
    } finally {
      caps.efforts = levels
    }
  })
  await send('attach')
  await page.locator('.real-thread').getByText('ok-attach').waitFor()
  await wait(() => current().lastSession?.effort === 'persistent')
  assert.equal(await page.evaluate(() => pendingChoices.has(current().id)), false)
  console.log('Android · routed Persistent selection, relaunch, dropped polls, full recovery, exact effort')
  await draft.fill('Черновик телефона')
  await click('menu:plugins')
  await click('toggle:progress')
  const panel = page.frameLocator('#plugslot iframe')
  await panel.getByText('Результаты').first().click()
  await panel.locator('[data-k="d:D1"]').click()
  await page.locator('#docslot .doc-article').filter({ hasText: 'Два клиента' }).waitFor()
  await click('menu:tabSwitcher')
  assert.equal(await a('doc-save:D1').count(), 1)
  await page.locator('.menu [data-a="doc-focus:chat"]').click()
  assert.equal(await draft.inputValue(), 'Черновик телефона')
  await page.setViewportSize({ width: 1200, height: 810 })
  await page.locator('.work-tabs [data-a="doc-focus:D1"]').waitFor()
  assert.equal(await page.locator('.find kbd').count(), 0)
  assert.equal(await draft.inputValue(), 'Черновик телефона')
  await page.reload()
  await wait(() => peer()?.via && current()?.remote === 'chat-shared')
  await page.getByText('ok-attach', { exact: true }).waitFor()
  console.log('Android · discovery, QR, remote result, phone tabs, resize, reconnect')
  await page.setViewportSize({ width: 390, height: 844 })
  await verifyArchive(page, send)
  await send('review')
  await wait(() => peer().snapshot.panels.some((p) => p.version === 1) && !current().working)
  await send('upgrade')
  await wait(() => peer().snapshot.panels.some((p) => p.version === 2) && !current().working)
  await verifyMetrics(page, click, true)

  await page.evaluate(() => {
    closePanel()
    const mac = mobilePrimary()
    startAgent(
      mac,
      mac.profiles.find((p) => p.id === 'queue-test'),
    )
  })
  await page.setViewportSize({ width: 320, height: 692 })
  await wait(() => current()?.profile === 'queue-test')
  await send('block')
  await ready()
  const statusGap = (selector) => page.evaluate((selector) => {
    const view = $('.transcript')
    view.scrollTop = view.scrollHeight
    return Math.round($(selector).getBoundingClientRect().top - $('.working-note').getBoundingClientRect().bottom)
  }, selector)
  const plainGap = await statusGap('.composer')
  assert(Math.abs(plainGap - 12) <= 1)
  if (process.env.RIFF_VOICE_QA) await page.screenshot({path: 'out/mesh/gap-android.png'})
  await draft.fill('Прямое сообщение')
  const immediate = a('send-now')
  await immediate.waitFor()
  assert.equal(await immediate.innerText(), 'Сразу')
  assert.doesNotMatch(await immediate.getAttribute('aria-label'), /Enter/)
  await click('send-now')
  await idle()
  await page.getByText('steered-Прямое сообщение', { exact: true }).waitFor()

  await send('block')
  await ready()
  await send('В очереди на телефоне')
  const row = page.locator('.queue-row')
  await row.waitFor()
  await wait(() => !current().submitting)
  await draft.fill('Оставь меня здесь')
  await page.setViewportSize({ width: 320, height: 418 })
  await page.waitForFunction(() => window.innerHeight === 418)
  const queueGap = await statusGap('.queue-list')
  assert(Math.abs(queueGap - 12) <= 1)
  console.log('Android · status gap in CSS px', plainGap, 'with queued message', queueGap)
  assert.equal(await row.locator('.queue-now').innerText(), 'Сразу')
  const fit = await row.evaluate((el) =>
    [...el.querySelectorAll('button')].every((b) => {
      const r = b.getBoundingClientRect()
      return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.height >= 33
    }),
  )
  assert.ok(fit)
  await row.locator('.queue-now').click()
  await idle()
  assert.equal(await draft.inputValue(), 'Оставь меня здесь')
  await page.getByText('steered-В очереди на телефоне', { exact: true }).waitFor()

  // Simulate IME opening while at the end and while reading earlier messages.
  await draft.fill('')
  await page.setViewportSize({ width: 320, height: 692 })
  const settle = () =>
    page.evaluate(
      () =>
        new Promise((ok) =>
          requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(ok))),
        ),
    )
  await settle()
  await page.evaluate(() => {
    const el = $('.transcript')
    el.scrollTop = el.scrollHeight
  })
  await page.setViewportSize({ width: 320, height: 398 })
  await settle()
  assert.ok(await page.evaluate(() => endDistance($('.transcript')) < 4))
  await page.evaluate(() => {
    $('.transcript').scrollTop = 18
  })
  await page.setViewportSize({ width: 320, height: 316 })
  await settle()
  assert.ok(await page.evaluate(() => Math.abs($('.transcript').scrollTop - 18) < 3))

  // On Android 11+ the native layer moves with the IME. The WebView keeps
  // its size, and the final inset is handed over in physical pixels.
  const keyboard = async (height) => {
    const pane = await page.evaluate((dp) => window.coveImeLayout(Math.round(dp * devicePixelRatio)), height)
    await settle()
    return pane
  }
  await page.setViewportSize({ width: 320, height: 398 })
  await draft.fill('Привет')
  await draft.evaluate((el) => el.setSelectionRange(2, 2))
  await settle()
  await page.evaluate(() => { $('.transcript').scrollTop = 18 })
  const reading = await keyboard(0)
  assert.equal(reading[4], false)
  const composerBottom = () => draft.evaluate((el) => el.closest('.composer').getBoundingClientRect().bottom)
  const bottom = await composerBottom()
  await keyboard(110)
  assert.equal(await page.evaluate(() => app.clientHeight), 288)
  assert.ok(Math.abs((await composerBottom()) - bottom) < 1)
  assert.ok(await page.evaluate(() => Math.abs($('.transcript').scrollTop - 18) < 3))
  await keyboard(0)
  await page.evaluate(() => { $('.transcript').scrollTop = 1e7 })
  const [left, right, head, dock, follow] = await keyboard(0)
  assert.ok(right > left && head > 0 && dock > 0 && follow)
  await keyboard(110)
  assert.ok(await page.evaluate(() => endDistance($('.transcript')) <= 3))
  assert.equal(await draft.inputValue(), 'Привет')
  assert.ok(await draft.evaluate((el) => document.activeElement === el && el.selectionStart === 2))
  await keyboard(0)
  assert.ok(await page.evaluate(() => app.clientHeight === innerHeight && !surface.style.paddingTop))

  await page.setViewportSize({ width: 863, height: 360 })
  await settle()
  await draft.fill('Строка 1\nСтрока 2\nСтрока 3\nСтрока 4')
  await keyboard(237)
  assert.ok(await draft.evaluate((el) => {
    const box = el.closest('.composer').getBoundingClientRect()
    const pane = app.getBoundingClientRect()
    return box.top >= pane.top && box.bottom <= pane.bottom + 1
  }))
  await keyboard(0)
  await draft.fill('')
  console.log('Android · immediate send, queued steer, independent draft and keyboard at 320 dp')

  // The phone asks the agent on the paired secondary host. Only that Mac
  // has the source data. New chats must arrive via the normal snapshot.
  await page.setViewportSize({ width: 390, height: 844 })
  await click('left')
  await page.locator('[data-a^="chat:"][data-a$=".chat-shared"]:visible').click()
  await wait(() => peer()?.via && current()?.remote === 'chat-shared')
  await idle()
  await send('import-chats')
  await page.getByText('Imported 3 sessions', { exact: true }).waitFor()
  await wait(() => peer()?.snapshot?.chats.some((c) => c.title === 'Notebook'))
  await click('left')
  await page.locator('.chat-row:visible').filter({ hasText: 'Notebook' }).first().click()
  await wait(() => peer()?.via && current()?.remote?.startsWith('chat-in-paseo-'))
  await page.getByText('Paseo reply', { exact: true }).waitFor()
  await send('from-mobile')
  await page.getByText('ok-from-mobile', { exact: true }).waitFor()
  await click('left')
  await page.locator('.chat-row:visible').filter({ hasText: 'Archive' }).first().click()
  await wait(() => peer()?.via && current()?.remote?.startsWith('chat-in-orca-'))
  await page.getByText('Orca note 79', { exact: true }).waitFor()
  await page.evaluate(() => { $('.transcript').scrollTop = 90 })
  await click('left')
  await page.locator('.chat-row:visible').filter({ hasText: 'Notebook' }).first().click()
  await click('left')
  await page.locator('.chat-row:visible').filter({ hasText: 'Archive' }).first().click()
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'draft')
  assert.ok(await page.evaluate(() => endDistance($('.transcript')) <= 3))
  await send('from-mobile-archive')
  await page.getByText('ok-from-mobile-archive', { exact: true }).waitFor()
  assert.equal(await page.getByText('never-from-source').count(), 0)
  console.log('Android · remote agent imported Orca and Paseo, opened and continued both copies')

  // Use the touch gesture against the selected routed chat. Cancel once,
  // then remove it and verify that the other imported chat survives reload.
  await idle()
  await click('left')
  const target = page.locator('.chat-row:visible').filter({ hasText: 'Archive' }).first()
  const hold = async () => {
    await target.dispatchEvent('pointerdown', { pointerType: 'touch', clientX: 24, clientY: 28 })
    await a('lib-delete').waitFor()
    await target.dispatchEvent('pointerup', { pointerType: 'touch' })
    await click('lib-delete')
    await a('lib-delete-accept').waitFor()
  }
  await hold()
  assert.match(await page.locator('.delete-target').textContent(), /Archive/)
  await page.locator('.menu-chatDelete .cancel-agent').click()
  assert.equal(await target.count(), 1)
  await hold()
  await click('lib-delete-accept')
  await wait(() => !s.popup && !chats().some((c) => c.title === 'Archive'))
  await page.reload()
  await wait(() => chats().some((c) => c.title === 'Notebook'))
  assert.ok(await page.evaluate(() => !chats().some((c) => c.title === 'Archive')))
  console.log('Android · long press, cancel, confirmed remote deletion and reload')
}
