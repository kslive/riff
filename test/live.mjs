import { pilot } from './pilot.mjs'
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
    let stream = Promise.resolve()
    await page.exposeFunction('bridgeCall', (raw) => {
      const read = async () => {
        child.stdin.write(raw + '\n')
        return (await lines.next()).value
      }
      stream = stream.then(read)
      return stream
    })
    await page.addInitScript(() => {
      if (window === window.top)
        Object.defineProperty(window, 'webkit', {
          configurable: true,
          value: {
            messageHandlers: {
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
    await page.locator('.intro').waitFor()
    assert.equal(await page.locator('#tree').count(), 0)
    await click('pair')
    const invite = page.locator('#join-code')
    await invite.fill('cove1/demo-expired')
    await click('join')
    await page.locator('#join-help').filter({ hasText: 'Проверь сеть' }).waitFor()
    await invite.fill('cove1/demo-valid')
    await click('join')
    await chat('chat-main').waitFor()
    console.log(engine, '· first run, expired invitation, retry and code entry')
    await chat('chat-shared').click()
    await reply('ok-first')
    await wait(() => peer().via && current()?.remote === 'chat-shared')
    await chat('chat-shared').click({ button: 'right' })
    await click('lib-title')
    await page.locator('#chat-name').fill('Лёша · Android')
    await page.locator('#chat-name').press('Enter')
    await wait(() => current()?.title === 'Лёша · Android')
    await send('check-alias')
    await reply('ok-check-alias')
    await page.reload()
    await wait(() => current()?.title === 'Лёша · Android' && peer().via)
    await reply('ok-check-alias')
    await page.locator('.title').filter({ hasText: 'Лёша · Android' }).first().waitFor()
    console.log(
      engine,
      '· single mobile grant, identical titles, renamed remote chat, history and reload',
    )
    await send('attach')
    await reply('ok-attach')
    if (!(await page.evaluate(() => s.panel === 'progress'))) {
      await click('menu:plugins')
      await click('toggle:progress')
    }
    const frame = page.frameLocator('#plugslot iframe')
    await frame.getByText('Результаты', { exact: false }).first().click()
    await frame.locator('[data-k="d:D1"]').click()
    await page.locator('#docslot pre').filter({ hasText: 'Два клиента' }).waitFor()
    await click('doc-focus:chat')
    await draft.fill('Черновик')
    await click('terminal')
    await wait(() => s.terminal?.opened && s.terminal?.remote === 'chat-shared')
    await page.locator('#xterm .xterm').waitFor()
    await page.locator('#xterm textarea').focus()
    await page.keyboard.type('printf "cove-test-%d\\n" 123')
    await page.keyboard.press('Enter')
    await wait(() => document.querySelector('#xterm').textContent.includes('cove-test-123'))
    await click('doc-focus:chat')
    assert.equal(await draft.inputValue(), 'Черновик')
    await click('doc-focus:D1')
    await page.locator('#docslot pre').filter({ hasText: 'Два клиента' }).waitFor()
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
    await send('review')
    await wait(() => peer().snapshot.panels.some((p) => p.version === 1))
    await send('upgrade')
    await wait(() => peer().snapshot.panels.some((p) => p.version === 2))
    await chat('chat-main').click()
    await wait(() => current()?.remote === 'chat-main' && peer().snapshot.panels.length === 0)
    console.log(engine, '· live decisions and plugin replacements stay on the selected Mac')
  })
} finally {
  child.stdin.end()
  if (child.exitCode === null) await once(child, 'close')
}
