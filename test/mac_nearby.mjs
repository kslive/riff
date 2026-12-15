// Opt-in check against installed, independently identified LAN servers.
// No application support directory, Keychain, persisted chats, or CLI calls.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { pilot } from './pilot.mjs'
const engine = process.argv[2] || 'webkit'
const child = spawn('python3', ['-u', 'test/mac_nearby.py', ...process.argv.slice(3)], {
  stdio: ['pipe', 'pipe', 'inherit'],
})
const finished = once(child, 'exit')
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
let stream = Promise.resolve()
try {
  const expected = JSON.parse((await lines.next()).value)
  await pilot(engine, async ({ page, goto, a, click }) => {
    page.setDefaultTimeout(12500)
    await page.setViewportSize({ width: 1280, height: 840 })
    await page.exposeFunction('bridgeCall', (raw) => {
      stream = stream.then(async () => {
        child.stdin.write(raw + '\n')
        return (await lines.next()).value
      })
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
    const start = Date.now()
    await goto('', 'native')
    await page.evaluate(() => window.coveHostStarted())
    await page.locator('.intro').waitFor()
    assert.equal(await page.evaluate(() => ls.peers.length), 0)
    const addresses = Object.keys(expected)
    await page.waitForFunction(
      (all) => all.every((addr) => ls.nearby.some((p) => p.address === addr && p.server && p.host)),
      addresses,
    )
    console.log(engine, 'all expected servers found in the interface in', Date.now() - start, 'ms')
    const hosts = []
    for (const address of addresses) {
      if (hosts.length) await click('pair')
      await page.waitForFunction(
        (addr) => ls.nearby.some((v) => v.server && v.host && v.address === addr),
        address,
      )
      const key = await page.evaluate(
        (addr) => ls.nearby.find((v) => v.address === addr && v.server).host,
        address,
      )
      assert(!hosts.includes(key))
      const button = page.locator(
        (hosts.length ? '.pair' : '.intro') + ' [data-a="join-server:' + key + '"]',
      )
      await button.waitFor()
      if (!hosts.length) assert((await page.locator('.intro .ssh-peer').count()) >= addresses.length)
      await button.click()
      await page.waitForFunction(
        (key) => ls.peers.some((v) => v.host === key && v.snapshot && !v.offline) && !ls.pairing,
        key,
      )
      await page.locator('.mac-group[data-mac="' + key + '"]').waitFor()
      hosts.push(key)
      console.log(engine, 'found via UI and connected', hosts.length)
    }
    for (const [index, key] of hosts.entries()) {
      const original = expected[addresses[index]]
      const idx = await page.evaluate((host) => macs().findIndex((m) => m.host === host), key)
      await click('create:' + idx)
      const families = await page.locator('.catalog-family').allTextContents()
      assert.deepEqual(families, [
        'Codex',
        ...(original.agents.includes('claude') ? ['Claude'] : []),
        'Kimi',
        'DeepSeek',
        'OMP',
      ])
      const found = new Set()
      for (const [i, name] of families.entries()) {
        await a('catalog-family:' + i).hover()
        await page.waitForFunction((name) => catalogUI?.family?.name === name, name)
        const accounts = await page.locator('.catalog-account').count()
        for (let j = 0; j < Math.max(1, accounts); j++) {
          if (accounts) await click('catalog-profile:' + j)
          const agent = await page.evaluate(() => {
            const f = catalogUI.draft.pickerProfile
            return { id: f.id, key: catalogUI.p.host, count: f.models?.length || 0 }
          })
          assert.equal(agent.key, key)
          const labels = await page.locator('.catalog-model').allTextContents()
          assert(
            agent.count > 0 && labels.length >= agent.count,
            agent.id + ' model catalog incomplete ' + labels.length + '/' + agent.count,
          )
          assert(labels.every((v) => v && !/^(anthropic|deepseek-api|zai|kimi-code)\//i.test(v)))
          await click('catalog-model:' + (labels[0] === 'По умолчанию' ? 1 : 0))
          if (/^(codex|kimi|omp-(zai|claude-\d+|deepseek|kimi))$/.test(agent.id)) {
            assert.equal(
              await page.locator('.agent-picker #effort-range').count(),
              1,
              'effort missing for ' + agent.id,
            )
          }
          found.add(agent.id)
        }
      }
      assert.deepEqual([...found].sort(), original.agents)
      await click('catalog-family:0')
      await click('catalog-apply')
      await page.waitForFunction((key) => current()?.hostId === key, key)
      await page.fill('#draft', '/mcp')
      await page.press('#draft', 'Enter')
      await page.locator('.cmd-info').first().waitFor()
      const names = await page.locator('.cmd-info:not(.project-tools) .grow').allTextContents()
      assert.deepEqual([...new Set(names)].sort(), original.mcp)
      await page.keyboard.press('Escape')
      console.log(
        engine,
        'PASS picker',
        families.join(' · '),
        found.size,
        'agents,',
        original.mcp.filter((a) => a !== 'Riff').length,
        'external MCP',
      )
    }
  })
} finally {
  await stream.catch(() => {})
  child.stdin.end()
  assert.equal((await finished)[0], 0)
}
