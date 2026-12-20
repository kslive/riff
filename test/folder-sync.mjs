import assert from 'node:assert/strict'
import { testTablet } from './choice-sync.mjs'

// Two independent WebViews sharing only the isolated test transport. Use the
// actual folder button and the ordinary snapshot path on a routed Mac.
export async function verifyFolders({ page, bridge, engine }) {
  const { tablet, errors } = await testTablet({ page, bridge, engine })
  const folder = (target, id) =>
    target.locator('[data-a^="lib-fold:"][data-a$=":' + id + '"]').first()
  const check = (target, id, open) =>
    target
      .locator('[data-a^="lib-fold:"][data-a$=":' + id + '"][aria-expanded="' + open + '"]')
      .first()
      .waitFor()
  const toggle = async (target, id) => {
    const row = folder(target, id)
    if (target === tablet) await row.tap()
    else await row.click()
  }
  const saved = (target) => target.waitForFunction(() => !pendingFolds.size && !foldWrites.size)
  const openTablet = async () => {
    await tablet.waitForFunction(() => ls.peers.length === 2 && ls.peers.every((p) => p.snapshot))
    if (!(await tablet.locator('#tree:visible').count()))
      await tablet.locator('[data-a="left"]:visible').first().tap()
    await tablet.locator('#tree:visible').first().waitFor()
  }
  const disconnect = () =>
    tablet.evaluate(async () => {
      const helper = ls.peers.find((p) => p.via)
      await helper.loading
      const orig = rpc
      rpc = async (p, msg) => {
        if (p === helper) throw Error('offline')
        return orig(p, msg)
      }
      window.reconnect = async () => {
        rpc = orig
        await refreshOne(helper)
      }
      await refreshOne(helper)
      await refreshOne(helper)
      return helper.offline
    })
  try {
    const [main, parent, child] = await page.evaluate(async () => {
      const mac = ls.peers.find((p) => p.via),
        primary = ls.peers.find((p) => p.primary)
      const add = async (p, parent = '') =>
        (
          await storeOrg(p, {
            type: 'folder_save',
            id: '',
            parent,
            name: 'Example',
            color: '#7554d9',
            kind: parent ? 'project' : 'folder',
            icon: 'folder',
            pinned: true,
          })
        ).folders.at(-1).id
      const main = await add(primary)
      const group = await add(mac)
      const nested = await add(mac, group)
      await storeOrg(mac, {
        type: 'file_chat',
        chat: 'chat-shared',
        folder: nested,
      })
      draw()
      return [main, group, nested]
    })
    await tablet.goto(page.url())
    await openTablet()
    await check(tablet, child, true)
    const draft = page.locator('#draft')
    await draft.fill('Local draft')
    await toggle(tablet, child)
    await check(page, child, false)
    await saved(tablet)
    assert.equal(await draft.inputValue(), 'Local draft')
    assert.ok(await draft.evaluate((el) => document.activeElement === el))
    await draft.fill('')
    await toggle(page, parent)
    await saved(page)
    await check(tablet, parent, false)
    assert.equal(await folder(tablet, child).count(), 0)
    await check(tablet, main, true)
    await page.reload()
    await page.evaluate(() => window.coveHostStarted())
    await check(page, parent, false)
    await page.locator('#find').fill('chat')
    assert.equal(await folder(page, parent).count(), 0)
    await page.locator('#find').fill('')
    await check(page, parent, false)
    await toggle(page, parent)
    await check(tablet, child, false)
    await check(page, child, false)
    console.log(
      engine,
      '· bidirectional fold, nested state, relaunch, search, draft and same-name isolation',
    )

    assert.equal(await disconnect(), true)
    await toggle(tablet, child)
    await check(tablet, child, true)
    assert.equal(await tablet.evaluate(() => fromStore('pending-folds', []).length), 1)
    await tablet.reload()
    await openTablet()
    await saved(tablet)
    await check(page, child, true)
    assert.equal(await disconnect(), true)
    await toggle(tablet, child)
    await check(tablet, child, false)
    await toggle(page, child)
    await saved(page)
    await toggle(page, child)
    await saved(page)
    await tablet.evaluate(() => window.reconnect())
    await saved(tablet)
    await check(tablet, child, true)
    console.log(
      engine,
      '· offline edit survives relaunch, later remote revision beats a stale device',
    )

    // Hold a write before it reaches the server and change the choice again.
    await page.evaluate(() => {
      const orig = rpc
      rpc = async (p, req) => {
        if (req.type === 'folder_fold') {
          rpc = orig
          await new Promise((resolve) => {
            window.resumeFold = resolve
          })
        }
        return orig(p, req)
      }
    })
    await toggle(page, child)
    await page.waitForFunction(() => !!window.resumeFold)
    await check(page, child, false)
    await toggle(page, child)
    await check(page, child, true)
    await page.evaluate(() => window.resumeFold())
    await saved(page)
    await check(page, child, true)
    await check(tablet, child, true)
    // Commit the next write but drop the reply. A poll must acknowledge it.
    await page.evaluate(() => {
      const orig = rpc
      rpc = async (p, req) => {
        const result = await orig(p, req)
        if (req.type === 'folder_fold') {
          rpc = orig
          throw Error('reply lost')
        }
        return result
      }
    })
    await toggle(page, child)
    await saved(page)
    await check(tablet, child, false)
    await tablet.reload()
    await openTablet()
    await check(tablet, child, false)
    console.log(engine, '· immediate double click and lost acknowledgement converge')

    // A previous-generation relay may forward snapshots from the new host
    // but does not yet know how to forward the new request.
    await tablet.evaluate(async () => {
      const relay = ls.peers.find((p) => p.primary)
      await relay.loading
      const orig = rpc
      window.unknownWrites = 0
      rpc = async (p, msg) => {
        if (msg.type === 'folder_fold') window.unknownWrites++
        const reply = await orig(p, msg)
        if (p === relay && msg.type === 'snapshot') delete reply.folderSync
        return reply
      }
      delete relay.snapshot.folderSync
      window.upgradeRelay = async () => {
        await relay.loading
        rpc = orig
        await refreshOne(relay, true)
        await refreshOne(ls.peers.find((p) => p.via))
      }
    })
    await toggle(tablet, child)
    await check(tablet, child, true)
    assert.deepEqual(
      await tablet.evaluate(async () => {
        await refreshAll()
        return [window.unknownWrites, pendingFolds.size]
      }),
      [0, 1],
    )
    await check(page, child, false)
    await tablet.evaluate(() => window.upgradeRelay())
    await saved(tablet)
    await check(page, child, true)
    await page.evaluate((id) => {
      const mac = ls.peers.find((p) => p.via)
      const older = JSON.parse(JSON.stringify(org(mac)))
      window.replayOld = () => {
        applyOrg(mac, older)
        draw()
        return seenFolder(mac, id).fold.rev
      }
    }, child)
    await toggle(page, child)
    await saved(page)
    await check(tablet, child, false)
    const revision = await page.evaluate(
      (id) =>
        seenFolder(
          ls.peers.find((p) => p.via),
          id,
        ).fold.rev,
      child,
    )
    assert.equal(await page.evaluate(() => window.replayOld()), revision)
    await check(page, child, false)
    console.log(
      engine,
      '· old relay keeps a local choice, upgrade flushes it, old snapshot ignored',
    )

    // A second click while the first acknowledgement is lost must survive
    // even if the two choices cancel out relative to the original snapshot.
    await page.evaluate(() => {
      const orig = rpc
      rpc = async (p, req) => {
        if (req.type !== 'folder_fold') return orig(p, req)
        rpc = orig
        await new Promise((resolve) => {
          window.commitWithoutReply = resolve
        })
        await orig(p, req)
        throw Error('reply lost')
      }
    })
    await toggle(page, child)
    await toggle(page, child)
    await page.evaluate(() => window.commitWithoutReply())
    await saved(page)
    await check(page, child, false)
    await tablet.waitForFunction(
      ([id, expected]) =>
        seenFolder(
          ls.peers.find((p) => p.via),
          id,
        ).fold.rev === expected,
      [child, revision + 2],
    )
    await check(tablet, child, false)
    console.log(engine, '· second click after an uncertain first write reaches the other device')
    assert.equal(await disconnect(), true)
    await toggle(tablet, child)
    await page.evaluate(async (id) => {
      const mac = ls.peers.find((p) => p.via)
      await storeOrg(mac, { type: 'folder_remove', id })
    }, child)
    await tablet.evaluate(() => window.reconnect())
    await saved(tablet)
    assert.equal(await folder(tablet, child).count(), 0)
    await check(tablet, parent, true)
    assert.deepEqual(errors, [])
    console.log(engine, '· deletion drops queued local edit without recreating a folder')
  } finally {
    await tablet.close()
  }
}
