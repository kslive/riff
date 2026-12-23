import assert from 'node:assert/strict'
import { testTablet } from './choice-sync.mjs'

// Two independent clients with the same direct and routed Macs.
export async function verifyReadSync({ page, bridge, engine }) {
  const { tablet, errors } = await testTablet({ page, bridge, engine })
  const main = 'chat-main',
    shared = 'chat-shared'
  const open = async (target, id) => {
    if (await target.evaluate((id) => current()?.remote !== id, id)) {
      const row = target.locator('[data-a^="chat:"][data-a$=".' + id + '"]:visible').first()
      if (!(await row.isVisible())) await target.locator('[data-a="left"]:visible').first().click()
      await row.click()
    }
    await target.waitForFunction((id) => {
      const c = current()
      return c?.remote === id && !!c.completedTurn && c.loaded === c.turnRev && !unreadResult(c, hostOf(c))
    }, id)
  }
  const complete = async (id) => {
    const old = await page.evaluate(async (id) => {
      const c = ls.runs.find((r) => r.remote === id)
      const previous = c.completedTurn
      await rpc(hostOf(c), { type: 'turn', id, profile: c.profile, text: 'unpublished', nonce: randomId() })
      return previous
    }, id)
    await Promise.all(
      [page, tablet].map((target) =>
        target.waitForFunction(
          ({ id, old }) => {
            const c = ls.runs.find((r) => r.remote === id)
            return c?.completedTurn !== old && unreadResult(c, hostOf(c))
          },
          { id, old },
        ),
      ),
    )
  }
  const cleared = (target, id) =>
    target.waitForFunction((id) => {
      const c = ls.runs.find((r) => r.remote === id)
      return c?.resultSeen === true && !unreadResult(c, hostOf(c)) && current()?.remote !== id
    }, id)
  const dot = page.locator('[data-a^="chat:"][data-a$=".chat-main"]:visible .unread-result')
  try {
    await tablet.goto(page.url())
    await tablet.waitForFunction(
      () => ls.peers.length === 2 && ls.runs.filter((c) => c.completedTurn).length >= 2,
    )
    await open(tablet, shared)
    const board = page.frameLocator('#plugslot iframe')
    const card = (lane) => board.locator('.lane-' + lane + ' .tcard[data-details$=".chat-main"]')
    await page.locator('[data-a="toggle:tasks"]:visible').first().click()
    await card('done').waitFor()
    const before = await page.evaluate(() => taskSignal().total[2])
    await complete(main)
    await dot.waitFor()
    await card('review').waitFor()
    await card('done').waitFor({ state: 'detached' })
    assert.equal(await page.evaluate(() => taskSignal().total[2]), before + 1)
    await open(tablet, main)
    await cleared(page, main)
    await dot.waitFor({ state: 'detached' })
    await card('done').waitFor()
    await card('review').waitFor({ state: 'detached' })
    assert.equal(await page.evaluate(() => taskSignal().total[2]), before)
    await page.locator('[data-a="close"]:visible').first().click()
    console.log('PASS tablet → desktop, direct Mac, open board follows the unread dot in both directions')
    await open(page, main)
    await complete(shared)
    // An older primary can forward new snapshots but not a new operation.
    await page.evaluate(async () => {
      const relay = ls.peers.find((p) => p.primary)
      await relay.loading
      const original = rpc
      window.readWrites = 0
      rpc = async (p, msg) => {
        if (msg.type === 'result_seen' && p.via) window.readWrites++
        const reply = await original(p, msg)
        if (msg.type === 'snapshot' && p === relay) delete reply.resultSync
        return reply
      }
      delete relay.snapshot.resultSync
      window.upgradeRelay = async () => {
        await relay.loading
        rpc = original
        await refreshOne(relay, true)
      }
    })
    await open(page, shared)
    assert.equal(await page.evaluate(() => window.readWrites), 0)
    await page.evaluate(() => window.upgradeRelay())
    await cleared(tablet, shared)
    console.log('PASS desktop → tablet, routed Mac, legacy relay then upgrade')

    // Deliver the read after a new answer, with both clients in another chat.
    await open(tablet, shared)
    await complete(main)
    await tablet.evaluate(() => {
      const original = rpc
      rpc = async (p, msg) => {
        if (msg.type !== 'result_seen' || msg.id !== 'chat-main') return original(p, msg)
        rpc = original
        await new Promise((ok) => {
          window.releaseRead = ok
        })
        return (window.lateRead = await original(p, msg))
      }
    })
    await open(tablet, main)
    await tablet.waitForFunction(() => !!window.releaseRead)
    await open(tablet, shared)
    await complete(main)
    await tablet.evaluate(() => window.releaseRead())
    await tablet.waitForFunction(() => window.lateRead?.stale)
    for (const target of [page, tablet]) {
      assert.equal(
        await target.evaluate(async () => {
          const p = ls.peers.find((p) => p.primary)
          await p.loading
          await refreshOne(p, true)
          return unreadResult(
            ls.runs.find((r) => r.remote === 'chat-main'),
            p,
          )
        }),
        true,
      )
    }
    console.log('PASS a late read cannot clear the next result')

    // A failed send must survive closing the reader. The next launch restores
    // another chat, so only the saved read can clear the desktop marker.
    await tablet.evaluate(() => {
      const original = rpc
      rpc = async (p, msg) => {
        if (msg.type === 'result_seen' && msg.id === 'chat-main') {
          window.readInterrupted = true
          throw Error('Disconnected')
        }
        return original(p, msg)
      }
    })
    await open(tablet, main)
    await tablet.waitForFunction(() => window.readInterrupted)
    await open(tablet, shared)
    await dot.waitFor()
    await tablet.reload()
    await tablet.waitForFunction(() => current()?.remote === 'chat-shared' && !!current().loaded)
    await cleared(page, main)
    await dot.waitFor({ state: 'detached' })
    console.log('PASS a failed read is retried after restart without reopening the chat')

    // The local first-launch baseline is not evidence that the user saw a reply.
    await complete(main)
    await tablet.evaluate(() => {
      const p = ls.peers.find((p) => p.primary)
      localStorage.removeItem('cove.seenResults.' + p.host)
    })
    await tablet.reload()
    await tablet.waitForFunction(() => current()?.remote === 'chat-shared' && !!current().loaded)
    assert.deepEqual(
      await tablet.evaluate(() => {
        const c = ls.runs.find((r) => r.remote === 'chat-main')
        return [unreadResult(c, hostOf(c)), c.resultSeen, hostOf(c).pendingReads.has(c.remote)]
      }),
      [false, false, false],
    )
    await dot.waitFor()
    await open(tablet, main)
    await cleared(page, main)
    await dot.waitFor({ state: 'detached' })
    console.log('PASS initial history stays local until a visible read')
    assert.deepEqual(errors, [])
  } finally {
    await tablet.close()
  }
}
