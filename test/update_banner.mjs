// Exercise the real packaged UI with isolated native bridges. The signed
// handoff and rollback are tested independently by test/ota.py.
import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
const engine = process.argv[2] || 'webkit'
const mobile = process.env.RIFF_ANDROID === '1'

await pilot(engine, async ({ page, goto, click }) => {
  await page.setViewportSize(mobile ? { width: 320, height: 710 } : { width: 1280, height: 755 })
  await page.route('**/native?*', async (route) => {
    const response = await route.fetch()
    await route.fulfill({
      response,
      body: (await response.text()).replace('<head>', '<head><meta name="cove-native" content="synthetic">'),
    })
  })
  await page.addInitScript((mobile) => {
    if (window !== window.top) return
    window.qa = { requests: [], offer: null, polls: 0 }
    const post = ({ id, message }) => {
      const cmd = JSON.parse(message)
      const reply = (data) => queueMicrotask(() => window.coveReply(id, JSON.stringify(data)))
      if (cmd.op === 'ota_check') return reply({ data: { current: 7, version: '1.0', available: qa.offer } })
      if (cmd.op === 'ota_prepare') {
        qa.requests.push(cmd)
        qa.fail = () => reply({ error: 'Retry <img src=x>' })
        qa.success = () => reply({ data: true })
        return
      }
      if (cmd.op === 'ota_progress') {
        qa.polls++
        return reply({ data: qa.offer.size / 2 })
      }
      reply({ data: [] })
    }
    if (mobile) {
      window.CoveAndroid = {
        appearance() {},
        dismissUpdate(ticket, build) {
          if (ticket !== 'synthetic') return false
          sessionStorage.setItem('test.dismissed', String(build))
          return true
        },
        dismissedUpdate(ticket) {
          return ticket === 'synthetic' ? Number(sessionStorage.getItem('test.dismissed')) : 0
        },
        send(ticket, id, message) {
          if (ticket === 'synthetic') post({ id, message })
        },
      }
    } else {
      const noop = { postMessage() {} }
      Object.defineProperty(window, 'webkit', {
        configurable: true,
        value: { messageHandlers: { host: noop, chrome: noop, cove: { postMessage: post } } },
      })
    }
  }, mobile)
  const boot = async () => {
    await goto('', 'native')
    if (!mobile) await page.evaluate(() => window.coveHostStarted())
    await page.locator('.intro').waitFor()
    await page.evaluate(() => {
      refreshAll = () => {}
      const profile = { id: 'codex', label: 'Codex', tools: 'codex', models: ['demo'] }
      const p = {
        name: 'Studio',
        host: 'primary',
        primary: true,
        profiles: [profile],
        snapshot: {
          runs: [],
          chats: [
            { id: 'thread', profile: profile.id, title: 'Sample', agent: 'Codex', status: 'done', rev: 1 },
          ],
        },
      }
      ls.peers = [p]
      rebuildRuns()
      const c = chats()[0]
      c.loaded = 1
      c.messages = Array.from({ length: 70 }, (_, i) => ({ role: 'user', text: 'Row ' + i }))
      enterNative()
    })
    await page.locator('#draft').waitFor()
  }
  const offer = (build) =>
    page.evaluate(async (build) => {
      qa.offer = { version: '1.' + build, build, size: 4194304, sha256: 'a'.repeat(64) }
      await checkAppUpdate(true)
    }, build)
  const banner = page.locator('.update-banner')
  await boot()
  await offer(7)
  assert.equal(await banner.count(), 0)
  const draft = page.locator('#draft')
  await draft.fill('Draft')
  await page.evaluate(() => {
    qa.input = $('#draft')
    const view = $('.transcript')
    view.scrollTop = Math.floor(view.scrollHeight / 3)
    qa.anchor = savePosition(view)
  })
  await offer(8)
  await banner.waitFor()
  assert.match(await banner.innerText(), /Riff 1\.8/)
  assert.match(await banner.innerText(), mobile ? /Обновить/ : /перезапустить/)
  assert.equal(
    await page.evaluate(() => qa.input === document.activeElement && qa.input.value === 'Draft'),
    true,
  )
  assert.ok(await page.evaluate(() => Math.abs(qa.anchor.top - $('.transcript').scrollTop) < 2))
  assert.ok(await banner.evaluate((el) => el.scrollWidth === el.clientWidth))
  assert.equal(await page.evaluate(() => qa.requests.length), 0)
  await click('ota-later:8')
  if (mobile) {
    assert.equal(await page.evaluate(() => sessionStorage.getItem('test.dismissed')), '8')
    await page.evaluate(() => localStorage.removeItem('cove.update.dismissed'))
  }
  await offer(8)
  assert.equal(await banner.count(), 0)
  assert.ok(await page.evaluate(() => appUpdateRow().includes('ota-install')))
  await boot()
  await offer(8)
  assert.equal(await banner.count(), 0)
  await offer(9)
  await banner.waitFor()
  await page.evaluate(() => {
    changeLanguage('en')
    s.dark = true
    draw()
  })
  assert.match(await banner.innerText(), mobile ? /New version/ : /Update and restart/)
  await click('ota-apply:9')
  await banner.getByText('50%').waitFor()
  await page.evaluate(() => installAppUpdate())
  assert.deepEqual(await page.evaluate(() => qa.requests), [
    { op: 'ota_prepare', host: mobile ? 'primary' : 'local', build: 9, sha256: 'a'.repeat(64) },
  ])
  await page.evaluate(() => qa.fail())
  await banner.getByText('Retry', { exact: true }).first().waitFor({ state: 'attached' })
  assert.equal(await banner.locator('img').count(), 0)
  assert.match(await banner.innerText(), /Retry <img src=x>/)
  await offer(10)
  assert.doesNotMatch(await banner.innerText(), /Retry/)
  await page.evaluate(() => {
    openPanel('progress', true)
    draw()
  })
  await page.locator('.toolpane .update-banner').waitFor()
  assert.equal(await page.locator('#update-slot').count(), 1)
  await page.evaluate(() => {
    closePanel()
    s.assistant = true
    draw()
  })
  assert.equal(await page.locator('.main .update-banner').count(), 1)
  if (mobile) {
    await page.evaluate(() => {
      ls.peers[0].host = 'other'
      draw()
    })
    assert.equal(await banner.count(), 0)
  } else {
    await page.evaluate(async () => {
      qa.offer.restartOnly = true
      await checkAppUpdate(true)
    })
    for (const width of [1240, 360]) {
      await page.setViewportSize({ width, height: 755 })
      await page.waitForFunction((width) => {
        const el = document.querySelector('.update-banner')
        return innerWidth === width && el?.clientWidth > 240 && el.scrollWidth === el.clientWidth
      }, width)
      assert.match(await banner.innerText(), /Already installed/)
      assert.equal(await banner.locator('.update-now').innerText(), 'Restart')
      assert.equal(await banner.locator('.update-size').count(), 0)
    }
    const row = await page.evaluate(() => appUpdateRow())
    assert.match(row, /Already installed/)
    assert.match(row, />Restart</)
    assert.doesNotMatch(row, /MB/)
    const before = await page.evaluate(() => qa.polls)
    await click('ota-apply:10')
    await page.evaluate(() => installAppUpdate())
    await page.waitForTimeout(510)
    assert.equal(await page.evaluate(() => qa.polls), before)
    assert.equal(await banner.locator('[role="progressbar"]').count(), 0)
    assert.deepEqual(await page.evaluate(() => qa.requests.slice(1)), [
      { op: 'ota_prepare', host: 'local', build: 10, sha256: 'a'.repeat(64), restartOnly: true },
    ])
    await page.evaluate(() => qa.fail())
    await banner.locator('.update-now').waitFor()
    assert.match(await banner.innerText(), /Retry/)
    await page.evaluate(() => changeLanguage('ru'))
    await page.evaluate(() => checkAppUpdate(true))
    assert.match(await banner.innerText(), /Перезапустить/)
    assert.ok(await banner.evaluate((el) => el.scrollWidth === el.clientWidth))
    await click('ota-apply:10')
    await page.evaluate(() => qa.success())
    await page.evaluate(() => installAppUpdate())
    assert.equal(await page.evaluate(() => qa.requests.length), 3)
    assert.equal(await banner.locator('.update-now').count(), 0)
  }
  console.log(
    engine,
    mobile ? 'Android' : 'Mac',
    '· update banner, dismissal, reload, progress, failure, host isolation and focus',
  )
})
