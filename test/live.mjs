import { verifyMetrics } from './verify-metrics.mjs'
import { pilot } from './pilot.mjs'
import { verifyPhotos } from './photo_picker.mjs'
import { verifyQueue } from './queue-ui.mjs'
import { verifyChoices } from './choice-sync.mjs'
import { verifyAndroid } from './android.mjs'
import { verifyMacAlerts } from './mac_alerts.mjs'
import { verifyArchive, verifyStreamingSteps } from './verify-archive.mjs'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import assert from 'node:assert/strict'
const engine = process.argv[2] || 'chromium'
const child = spawn('python3', ['test/live.py', process.argv[3] || 'target/debug/cove'], {
  stdio: ['pipe', 'pipe', 'inherit'],
})
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
try {
  assert.equal((await lines.next()).value, 'ready')
  await pilot(engine, async ({ page, a, click, goto }) => {
    page.setDefaultTimeout(7500)
    await page.setViewportSize({ width: 1280, height: 840 })
    let stream = Promise.resolve()
    const bridge = (raw) => {
      const read = async () => {
        child.stdin.write(raw + '\n')
        return (await lines.next()).value
      }
      stream = stream.then(read)
      return stream
    }
    await page.exposeFunction('bridgeCall', bridge)
    if (process.env.RIFF_ANDROID === '1') return verifyAndroid({ page, a, click, goto })
    await page.addInitScript(() => {
      if (window === window.top)
        Object.defineProperty(window, 'webkit', {
          configurable: true,
          value: {
            messageHandlers: {
              host: { postMessage() {} },
              chrome: { postMessage() {} },
              cove: {
                postMessage({ id, message }) {
                  window.bridgeCall(message).then((result) => window.coveReply(id, result))
                },
              },
            },
          },
        })
    })
    const wait = (expression) => page.waitForFunction(expression)
    const chat = (suffix) =>
      page.locator('[data-a^="chat:"][data-a$=".' + suffix + '"]:visible').first()
    const draft = page.locator('#draft')
    const send = async (message) => {
      await draft.fill(message)
      await draft.press('Enter')
    }
    const reply = async (text) => {
      await page.locator('.real-thread').getByText(text, { exact: true }).last().waitFor()
    }
    await goto('', 'native')
    await page.evaluate(() => window.coveHostStarted())
    await page.locator('.intro').waitFor()
    assert.equal(await page.locator('#tree').count(), 0)
    await click('pair')
    const invite = page.locator('#join-code')
    assert.doesNotMatch(await invite.getAttribute('placeholder'), /cove/i)
    await invite.fill('cove1/demo-expired')
    await click('join')
    await page.locator('#join-help').filter({ hasText: 'Проверь сеть' }).waitFor()
    await invite.fill('cove1/demo-valid')
    await click('join')
    await chat('chat-main').waitFor()
    console.log(engine, '· first run, expired invitation, retry and code entry')
    if (process.env.RIFF_POWER_CHECK === '1') {
      const { verifyCompute } = await import('./power_live.mjs')
      return verifyCompute({ page, a, click, chat, engine })
    }
    await chat('chat-shared').click()
    if (process.env.RIFF_QUESTIONS_CHECK) await reply('Начну с главного экрана и очереди треков.')
    else await reply(process.env.RIFF_UNREAD_CHECK ? 'ok-unpublished' : 'ok-first')
    await wait(() => peer().via && current()?.remote === 'chat-shared' && current().loaded != null)
    if (process.env.RIFF_QUESTIONS_CHECK) {
      const { verifyQuestions } = await import('./progress-questions.mjs')
      return verifyQuestions({ page, click, engine })
    }
    if (process.env.RIFF_REPLY_CHECK) {
      const { verifyReplies } = await import('./replies.mjs')
      return verifyReplies({ page, click, engine })
    }
    if (process.env.RIFF_SKILLS_CHECK) {
      const { verifySkills } = await import('./skills-ui.mjs')
      return verifySkills({ page, a, click })
    }
    if (process.env.RIFF_LIMIT_CHECK) {
      const { verifyLimit } = await import('./limit-ui.mjs')
      return verifyLimit({ page, click })
    }
    if (process.env.RIFF_UNREAD_CHECK) {
      const { verifyReadSync } = await import('./unread-sync.mjs')
      const { verifyUnread } = await import('./unread.mjs')
      await verifyReadSync({ page, bridge, engine })
      return verifyUnread({ page, click })
    }
    if (process.env.RIFF_IMMEDIATE_CHECK) {
      const { verifyImmediate } = await import('./immediate.mjs')
      return verifyImmediate({ page, draft, bridge, wait, send, reply, engine })
    }
    if (process.env.RIFF_SESSION_CHECK) {
      const { verifySessionID } = await import('./session-id.mjs')
      return verifySessionID({ page, click, mobile: false })
    }
    if (process.env.RIFF_FOLDER_SYNC === '1') {
      const { verifyFolders } = await import('./folder-sync.mjs')
      return verifyFolders({ page, bridge, engine })
    }
    if (process.env.RIFF_PHOTO_CHECK) return verifyPhotos({ page, click })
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
    await verifyStreamingSteps(page)
    if (process.env.RIFF_CHOICE_SYNC === '1') return verifyChoices({ page, click, bridge, engine })
    await verifyMacAlerts({ page, click })
    if (process.env.RIFF_ALERT_CAPTURE) return
    await chat('chat-shared').click({ button: 'right' })
    await click('lib-title')
    await page.locator('#chat-name').fill('Лёша · Android')
    await page.locator('#chat-name').press('Enter')
    await wait(() => current()?.title === 'Лёша · Android')
    await send('check-alias')
    await reply('ok-check-alias')
    // Repeat through the paired host while switching only this client.
    await draft.fill('Спрашивать · keep this draft')
    await click('menu:settings')
    await page.locator('#app-language').selectOption('en')
    await click('back')
    await page.locator('html[lang="en"]').waitFor()
    await reply('ok-check-alias')
    assert.equal(await draft.inputValue(), 'Спрашивать · keep this draft')
    assert.equal(await page.evaluate(() => current()?.title), 'Лёша · Android')
    await click('menu:access')
    assert.match(await a('set-access:ask').innerText(), /^Ask/)
    await page.keyboard.press('Escape')
    await click('menu:settings')
    await page.locator('#app-language').selectOption('auto')
    await click('back')
    assert.equal(await page.locator('html').getAttribute('lang'), 'ru')
    await draft.fill('')
    await page.reload()
    await page.evaluate(() => window.coveHostStarted())
    await wait(() => current()?.title === 'Лёша · Android' && peer().via)
    await reply('ok-check-alias')
    await page.locator('.title').filter({ hasText: 'Лёша · Android' }).first().waitFor()
    console.log(engine, '· single Mac grant, identical titles, renamed remote chat, history and reload')
    await send('attach')
    await reply('ok-attach')
    if (!(await page.evaluate(() => s.panel === 'progress'))) {
      await click('menu:plugins')
      await click('toggle:progress')
    }
    const frame = page.frameLocator('#plugslot iframe')
    await frame.getByText('Результаты', { exact: false }).first().click()
    await frame.locator('[data-k="d:D1"]').click()
    await page.locator('#docslot .doc-article').filter({ hasText: 'Два клиента' }).waitFor()
    await click('doc-focus:chat')
    await draft.fill('Черновик')
    await click('terminal')
    await wait(() => s.terminal?.opened && s.terminal?.remote === 'chat-shared')
    await page.locator('#xterm .xterm').waitFor()
    await page.locator('#xterm textarea').focus()
    await page.keyboard.type('printf "cove-test-%d\\n" 123')
    await page.keyboard.press('Enter')
    await wait(() => document.querySelector('#xterm').textContent.includes('cove-test-123'))
    await page.keyboard.type('sleep 25')
    await page.keyboard.press('Enter')
    await click('doc-focus:chat')
    const jobs = page.locator('.job-list')
    await jobs.locator('summary').click()
    await jobs.locator('[data-a^="job-interrupt:"]').click()
    await jobs.waitFor({ state: 'detached', timeout: 4400 })
    await click('doc-focus:term')
    await page.locator('#xterm textarea').focus()
    await page.keyboard.type('printf "job-alive-%d\\n" 456')
    await page.keyboard.press('Enter')
    await wait(() => document.querySelector('#xterm').textContent.includes('job-alive-456'))
    await click('doc-focus:chat')
    assert.equal(await draft.inputValue(), 'Черновик')
    console.log(engine, '· single-job interruption keeps the same terminal alive')
    await chat('chat-shared').click({ button: 'right' })
    await click('lib-delete')
    await page.locator('.menu-chatDelete p').filter({ hasText: 'терминал' }).waitFor()
    assert.equal(await a('lib-delete-accept').count(), 0)
    await page.keyboard.press('Escape')
    await click('doc-focus:term')
    await page.evaluate(() => endTerminal())
    await wait(() => !s.terminal)
    await click('doc-focus:D1')
    await page.locator('#docslot .doc-article').filter({ hasText: 'Два клиента' }).waitFor()
    await click('doc-focus:chat')
    await chat('chat-main').click()
    await wait(
      () =>
        current()?.remote === 'chat-main' && !s.terminal && workspaceFor(current()).items.length === 0,
    )
    console.log(engine, '· remote Progress result, working PTY, draft and tab isolation')
    await send('approve')
    await page.locator('.permission-request .allow-once').click()
    await reply('ok-approve')
    await send('deny')
    await page.locator('[data-a^="decision:no:"]').first().click()
    await reply('ok-deny')
    assert.equal(
      await page.locator('.real-thread').getByText('private-fixture', { exact: false }).count(),
      0,
    )
    await chat('chat-shared').click()
    await wait(() => current()?.remote === 'chat-shared')
    assert.equal(await draft.inputValue(), 'Черновик')
    for (const [phrase, result] of [
      ['Попроси кими написать ок как саб агента', 'ok-kimiAsk'],
      ['попробуй еще раз', 'ok-kimiRetry'],
    ]) {
      await send(phrase)
      await reply(result)
    }
    await wait(() => workersOf(current()).filter((w) => w.provider === 'Kimi').length === 2)
    // The parent reply can arrive on the fast stream before the worker snapshot.
    await page.locator('#worker-active .worker-pill').waitFor({ state: 'detached' })
    console.log(engine, '· Kimi worker via natural request and retry, scoped to this thread')
    await send('trace')
    await reply('ok-trace')
    const entry = page.locator('.real-thread details[data-trace]').last()
    await entry.locator('summary').click()
    await entry.locator('.trace-output pre').waitFor()
    const detail = await entry.innerText()
    assert.match(detail, /python3 sample.py/)
    assert.match(detail, /Код выхода 1/)
    assert.match(detail, /ошибка <script>/)
    assert(detail.includes('TOKEN=not-visible'))
    assert.equal(await entry.locator('script').count(), 0)
    await entry.locator('summary').click()
    await entry.locator('.trace-content').waitFor({ state: 'detached' })
    console.log(engine, '· inspect failed command, escaped output, exit code and literal output')
    await send('review')
    await wait(() => peer().snapshot.panels.some((p) => p.version === 1))
    await page.locator('.panel-ref').filter({ hasText: 'Ревью' }).first().click()
    await wait(() => s.panel.startsWith('ext.'))
    await click('close')
    await send('upgrade')
    await wait(() => peer().snapshot.panels.some((p) => p.version === 2))
    await verifyMetrics(page, click)
    await send('Покажи плагин Ревью')
    await wait(() => s.panel === 'ext.' + peer().snapshot.panels[0].id)
    await click('close')
    await chat('chat-main').click()
    await wait(() => current()?.remote === 'chat-main' && peer().snapshot.panels.length === 0)
    console.log(engine, '· live decisions and plugin replacements stay on the selected Mac')
    await send('visual')
    await reply('Варианты в сообщении')
    const card = page.locator('.chat-visual')
    const widget = card.frameLocator('iframe')
    await widget.getByText('A', { exact: true }).waitFor()
    assert.equal(await card.locator('iframe').getAttribute('sandbox'), 'allow-scripts')
    assert.equal(await widget.locator('main :is(a,script,input[type=file])').count(), 0)
    await widget.getByText('D', { exact: true }).click()
    await widget.locator('article').filter({ hasText: '· D' }).waitFor()
    await click('figure-zoom')
    await card.locator('dialog.large').waitFor()
    await widget.locator('article').filter({ hasText: '· D' }).waitFor()
    await widget.getByText('D', { exact: true }).press('Escape')
    await card.locator('dialog.large').waitFor({ state: 'detached' })
    await page.evaluate(() => {
      s.dark = !s.dark
      draw()
    })
    await widget.locator('article').filter({ hasText: '· D' }).waitFor()
    await click('hub-open')
    const inbox = page.locator('#assistant-note')
    await inbox.fill('assistant-visual')
    await inbox.press('Enter')
    await widget.locator('article').filter({ hasText: '· A' }).waitFor()
    await click('hub-back')
    await widget.locator('article').filter({ hasText: '· D' }).waitFor()
    assert.equal(await card.count(), 1)
    console.log(
      engine,
      '· isolated comparison in both chats, expanded and restored with independent state',
    )
    await send('new-profile')
    await reply('Проверь профиль')
    const offered = () => page.evaluate(() => peer().profiles.find((f) => f.label === 'Черновики'))
    assert.equal(await offered(), undefined)
    await click('agent-offer')
    const selector = (k) => page.locator('[data-profile-field="' + k + '"]')
    assert.equal(await selector('base').inputValue(), 'omp-zai')
    assert.equal(await selector('label').inputValue(), 'Черновики')
    assert.equal(await selector('model').inputValue(), 'zai/fast')
    await click('back')
    assert.equal(await offered(), undefined)
    await click('agent-offer')
    await selector('base').selectOption('omp')
    await selector('base').selectOption('omp-zai')
    assert.equal(await selector('model').inputValue(), 'zai/standard')
    await selector('model').selectOption('zai/fast')
    await click('profile-save')
    await wait(() => !s.popup)
    const saved = await offered()
    assert.equal(saved.base, 'omp-zai')
    assert.equal(saved.model, 'zai/fast')
    assert.equal(saved.tools, 'omp')
    assert(await a('agent-offer').isDisabled())
    assert(!JSON.stringify(saved).includes('argv'))
    assert(
      await page.evaluate(async () => {
        try {
          await rpc(peer(), {
            type: 'profile_save',
            base: 'omp-zai',
            tools: 'omp',
            label: 'Недоступный',
            model: 'test/fake',
          })
          return false
        } catch {
          return true
        }
      }),
    )
    console.log(engine, '· OMP agent proposal, cancellation, template switch and validated save')
    await send('new-login')
    await reply('Проверь отдельный вход')
    const proposal = page.locator('.agent-proposal[data-separate="true"]').last()
    assert.match(await proposal.textContent(), /отдельный вход/)
    await proposal.click()
    assert.equal(await selector('label').inputValue(), 'Codex 2')
    assert.equal(await page.evaluate(() => s.profileEdit.separate), true)
    await click('back')
    assert.equal(await page.evaluate(() => peer().profiles.some((v) => v.label === 'Codex 2')), false)
    console.log(engine, '· separate Codex sign-in proposal leaves accounts untouched until saved')
    await verifyQueue({ page, draft, click, wait, send, reply, engine })
    await verifyArchive(page, send)
    await page.setViewportSize({ width: 1280, height: 840 })
    await page.evaluate(() => {
      s.left = true
      closePanel()
      switchChat(chats().find((c) => c.remote === 'chat-shared').id)
      draw()
    })
    await wait(() => !current().working && !current().submitting)
    await send('import-chats')
    await reply('Imported 3 sessions')
    await wait(() => !current().working && !current().submitting && chats().some((c) => c.title === 'Notebook'))
    const remove = async () => {
      await chat('chat-shared').click({ button: 'right' })
      await click('lib-delete')
      await a('lib-delete-accept').waitFor()
    }
    await remove()
    assert.ok(await page.evaluate(() => $('.delete-target').textContent.includes(peer().name)))
    await page.keyboard.press('Escape')
    await wait(() => !s.popup)
    await remove()
    await click('lib-delete-accept')
    await wait(() => !s.popup && !chats().some((c) => c.remote === 'chat-shared'))
    assert.equal(await chat('chat-shared').count(), 0)
    await chat('chat-main').waitFor()
    console.log(engine, '· Mac chat deletion, cancellation, routed host and adjacent chat')
  })
} finally {
  child.stdin.end()
  if (child.exitCode === null) await once(child, 'close')
}
