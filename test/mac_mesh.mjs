// Real Progress iframe → signed Rust host → routed Mac → result tab.
// All projects, sessions and auth are disposable. The save destination is memory.
import { pilot } from './pilot.mjs'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import assert from 'node:assert/strict'
const engine = process.argv[2] || 'webkit'
const child = spawn('python3', ['-u', 'test/mac_mesh.py', ...process.argv.slice(3), '--bridge'], {
  stdio: ['pipe', 'pipe', 'inherit'],
})
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
const transfers = new Map(),
  saved = []
try {
  const hosts = JSON.parse((await lines.next()).value)
  await pilot(engine, async ({ page, click, goto, a }) => {
    page.setDefaultTimeout(7500)
    await page.setViewportSize({ width: 1400, height: 840 })
    let stream = Promise.resolve()
    // Delay a real routed response outside the transport queue. Other Macs
    // must continue to work even while this response is outstanding.
    let intercept
    await page.exposeFunction('bridgeCall', (raw) => {
      const cmd = JSON.parse(raw)
      const read = async () => {
        if (cmd.op.startsWith('file_')) {
          if (cmd.op === 'file_begin')
            transfers.set(cmd.key, {
              name: cmd.name,
              size: cmd.size,
              offset: 0,
              hash: createHash('sha256'),
            })
          const v = transfers.get(cmd.key)
          if (cmd.op === 'file_append') {
            assert.equal(v.offset, cmd.offset)
            const bytes = Buffer.from(cmd.body, 'base64')
            v.offset += bytes.length
            v.hash.update(bytes)
          }
          if (cmd.op === 'file_save') {
            assert.equal(v.offset, v.size)
            saved.push([v.name, v.hash.digest('hex'), v.size])
            transfers.delete(cmd.key)
          }
          if (cmd.op === 'file_abort') transfers.delete(cmd.key)
          return JSON.stringify({ data: true })
        }
        child.stdin.write(raw + '\n')
        return (await lines.next()).value
      }
      stream = stream.then(read)
      const route = cmd.request?.type === 'route' ? cmd.request : cmd
      const req = route.request
      if (intercept && req?.type === 'artifact' && req.offset > 0) {
        const { host, ref, action } = intercept
        if (route.host === host && req.ref === ref) {
          intercept = null
          return stream.then(action)
        }
      }
      return stream
    })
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
    await goto('', 'native')
    await page.evaluate(() => window.coveHostStarted())
    await page.waitForFunction(
      (count) => ls.runs.length === count && ls.runs.every((r) => resultList(r).length >= 19),
      hosts.length,
    )
    const panel = page.frameLocator('#plugslot iframe')
    const body = page.locator('#docslot')
    const tab = (ref) => a('doc-focus:' + ref)
    const focus = async (item) => {
      const chatId = item.host + '.chat-same'
      await click('chat:' + chatId)
      await page.waitForFunction((id) => current()?.id === id, chatId)
    }
    const progress = async () => {
      if (!(await page.evaluate(() => s.panel === 'progress'))) {
        await click('menu:plugins')
        await click('toggle:progress')
      }
      const history = panel.locator('[data-act="history-tab"][data-id="deliverables"]')
      await history.waitFor()
      await history.click()
      await panel.locator('[data-k^="d:"]').first().waitFor()
    }
    const selectResult = async (ref) => {
      const row = panel.locator('[data-k="d:' + ref + '"]')
      for (let n = 0; n < 20 && !(await row.count()); n++) {
        const more = panel.locator('[data-act=more][data-tab=deliverables]')
        if (!(await more.count())) break
        await more.click()
      }
      await row.click()
    }
    const publish = async (ref) => {
      await selectResult(ref)
      await page.waitForFunction((id) => selectedDoc()?.ref === id && !!selectedDoc()?.blob, ref)
    }
    const mark = async (item) => {
      await body.locator('article').filter({ hasText: item.mark }).waitFor()
      assert.equal(
        await page.evaluate(
          () => workspaceFor(current()).items.filter((i) => i.ref === selectedDoc().ref).length,
        ),
        1,
      )
    }
    const download = async (item, id) => {
      const n = saved.length
      await click('doc-save:' + id)
      for (let i = 0; i < 160 && saved.length === n; i++) await page.waitForTimeout(35)
      assert.deepEqual(saved[n], item.index[id])
    }
    for (const [i, item] of hosts.entries()) {
      await focus(item)
      await tab('D1').waitFor()
      await tab('D2').waitFor()
      assert.equal(await page.evaluate(() => !!selectedDoc()), false)
      await page.locator('#draft').fill('черновик ' + i)
      await progress()
      await publish('D1')
      await mark(item)
      await download(item, 'D1')
      await click('doc-code:D1')
      assert.ok((await body.locator('pre').textContent()).startsWith('# Отчёт · ' + item.mark))
      await click('doc-code:D1')
      await click('doc-focus:D2')
      await body.frameLocator('iframe').getByText(item.mark).waitFor()
      await click('doc-focus:D1')
      await mark(item)
      console.log(engine, 'Progress and cross-host tabs', i)
    }
    for (const [i, item] of hosts.entries()) {
      await focus(item)
      await mark(item)
      await click('doc-focus:chat')
      assert.equal(await page.locator('#draft').inputValue(), 'черновик ' + i)
      await progress()
      await publish('D4')
      await page.waitForFunction(() => document.querySelector('#docslot img')?.naturalWidth === 180)
      await download(item, 'D4')
      await publish('D5')
      assert.deepEqual(await body.locator('td').allTextContents(), [
        item.mark,
        'Тест; 2',
        'цитата "тут"',
        'А\nБ',
      ])
      const version = 'D' + (Object.keys(item.index).length - 1)
      await publish(version)
      await body
        .locator('article')
        .filter({ hasText: 'Другая версия ' + item.mark })
        .waitFor()
      await download(item, version)
      assert.equal(await page.locator('.choose-tab[aria-label="Результат 1.md"]').count(), 2)
      assert.deepEqual(await page.locator('.choose-tab .result-ref').allTextContents(), ['D1', version])
      const multi = 'D' + Object.keys(item.index).length
      await publish(multi)
      await click('doc-text-last:' + multi)
      await body.locator('pre').filter({ hasText: item.mark }).waitFor()
      await download(item, multi)
      await click('doc-close:' + multi)
      await click('doc-close:' + version)
      await click('doc-focus:D1')
      await mark(item)
      await click('doc-close:D1')
      await tab('D1').waitFor({ state: 'detached' })
      await page.evaluate(() => refreshAll())
      assert.equal(await tab('D1').count(), 0)
      await publish('D1')
      await mark(item)
      console.log(engine, 'separate revisions, image, CSV, large download, close and reopen', i)
    }
    // Pin a different run in All Macs, leaving the first chat in focus. A click
    // must use the visible run even before Progress persists its view state.
    await focus(hosts[0])
    await click('doc-focus:chat')
    const last = hosts.at(-1)
    await panel.locator('[data-to="allmacs"]:visible').first().click()
    const to = panel.locator('[data-act="open-run"][data-session="' + last.host + '.chat-same"]')
    const expand = panel.locator('[data-act="toggle-macs-finished"][data-host="' + last.host + '"]')
    await expand.waitFor()
    if (!(await to.count())) await expand.click()
    await to.click()
    await progress()
    await publish('D4')
    assert.equal(await page.evaluate(() => current().hostId), last.host, 'wrong result from All Macs')
    await download(last, 'D4')
    const htmlRow = panel.locator('[data-k="d:D2"]')
    await htmlRow.hover()
    await htmlRow.locator('[data-source]').click()
    await body.locator('pre').filter({ hasText: last.mark }).waitFor()
    assert.equal(await page.evaluate(() => selectedDoc().ref), 'D2')
    assert.equal(await page.evaluate(() => current().hostId), last.host)
    await click('doc-code:D2')
    await body.frameLocator('iframe').getByText(last.mark).waitFor()
    await page.setViewportSize({ width: 1040, height: 680 })
    await click('menu:tabSwitcher')
    await click('doc-focus:D1')
    await mark(last)
    await click('menu:tabSwitcher')
    await page.locator('.menu-tabSwitcher [data-a="doc-focus:chat"]').click()
    assert.equal(await page.locator('#draft').inputValue(), 'черновик ' + (hosts.length - 1))
    await page.setViewportSize({ width: 1400, height: 840 })
    const multi = 'D' + Object.keys(last.index).length
    await progress()
    // A partial response must not produce an exportable file. Retry should
    // start from zero, reuse the tab and deliver the exact original bytes.
    for (const mode of ['offline', 'offset']) {
      intercept = {
        host: last.host,
        ref: multi,
        action: (raw) => {
          if (mode === 'offline') return JSON.stringify({ error: 'Тестовый обрыв связи' })
          const result = JSON.parse(raw)
          result.data.offset++
          return JSON.stringify(result)
        },
      }
      await selectResult(multi)
      await a('doc-show:' + multi).waitFor()
      assert.equal(await a('doc-save:' + multi).count(), 0)
      assert.equal(await page.evaluate(() => !!selectedDoc().blob), false)
      await click('doc-show:' + multi)
      await body.locator('pre').filter({ hasText: last.mark }).waitFor()
      assert.equal(await page.locator('[data-a="doc-focus:' + multi + '"]').count(), 1)
      await download(last, multi)
      await click('doc-close:' + multi)
    }
    // With identical chat and attachment ids, a late block must not steal
    // focus, leak into the other tab or resurrect a document after close.
    for (const cancel of [false, true]) {
      let release
      intercept = {
        host: last.host,
        ref: multi,
        action: (raw) =>
          new Promise((resolve) => {
            release = () => resolve(raw)
          }),
      }
      await selectResult(multi)
      for (let j = 0; !release && j < 250; j++) await page.waitForTimeout(20)
      assert.ok(release, 'second data block did not arrive')
      await page.evaluate(() => {
        window.inflightDoc = selectedDoc()
      })
      if (cancel) await click('doc-close:' + multi)
      await focus(hosts[0])
      await click('doc-focus:D1')
      await mark(hosts[0])
      release()
      await page.waitForFunction(() => !window.inflightDoc.loading)
      await mark(hosts[0])
      assert.equal(await page.evaluate(() => current().hostId), hosts[0].host)
      assert.equal(await page.evaluate(() => !!window.inflightDoc.blob), !cancel)
      await focus(last)
      if (!cancel) {
        await body.locator('pre').filter({ hasText: last.mark }).waitFor()
        await download(last, multi)
        await click('doc-close:' + multi)
      }
      await refreshTabState()
      assert.equal(await tab(multi).count(), 0)
      await progress()
    }
    async function refreshTabState() {
      await page.evaluate(async () => {
        delete window.inflightDoc
        await refreshAll()
      })
    }
    await click('doc-focus:chat')
    assert.equal(await page.locator('#draft').inputValue(), 'черновик ' + (hosts.length - 1))
    assert.equal(transfers.size, 0)
    console.log(engine, 'PASS failed and misordered blocks, retry, late delivery and cancellation')
    console.log(
      engine,
      'PASS',
      hosts.length,
      'physical/end-to-end chats,',
      saved.length,
      'exact exports',
    )
  })
} finally {
  child.stdin.end()
  if (child.exitCode === null) await once(child, 'exit')
  assert.equal(child.exitCode, 0)
}
