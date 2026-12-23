// Real pointer events, including clicks inside both sandboxed plugins.
// Run on the static preview, isolated from the user's session.
import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
const engine = process.argv[2] || 'chromium'
const desktopOnly = process.env.COVE_DESKTOP_ONLY === '1'
await pilot(engine, async ({ page, goto, a, click }) => {
  const dom = (s) => page.locator(s)
  const text = async (s) => await dom(s).innerText()
  const check = async (expression) => assert.equal(await page.evaluate(expression), true, expression)
  const fill = async (command) => {
    await dom('#draft').fill(command)
    await dom('#draft').press('Enter')
  }
  const view = async (width, height) => {
    await page.setViewportSize({ width, height })
    await page.waitForFunction(
      (w) => app.clientWidth === w && Number(app.dataset.renderedWidth) === w,
      width,
    )
  }
  await goto('limits')
  await view(desktopOnly ? 1024 : 376, desktopOnly ? 550 : 766)
  await check('$(".usage-macs .selected").textContent.includes("Mac Studio")')
  if (desktopOnly) await check('$(".usage-macs").scrollWidth===$(".usage-macs").clientWidth')
  // Seed extra profiles to exercise overflow even in the dense layout.
  await page.evaluate(() => {
    for (const i of [4, 5, 6, 7])
      samples.push({ ...samples[1], id: 'overflow-' + i, account: String(i) })
    overlay()
  })
  await dom('.usage-cards').evaluate((el) => (el.scrollTop = el.scrollHeight))
  const beforePin = await dom('.usage-cards').evaluate((el) => el.scrollTop)
  assert.ok(beforePin > 100)
  await dom('.window-row').last().click()
  assert.ok(Math.abs((await dom('.usage-cards').evaluate((el) => el.scrollTop)) - beforePin) < 3)
  await dom('.window-row').last().click()
  await click('usage-mac:1')
  await check(
    '$(".usage-cards").scrollTop===0 && $(".usage-macs .selected").textContent.includes("MacBook Pro")',
  )
  await click('usage-units')
  await check('$(".usage-macs [aria-pressed=true]").textContent.includes("MacBook Pro")')
  await click('usage-units')
  await dom('.usage-header button[data-a="dismiss"]').click()
  await view(1440, 920)
  console.log('Limits selection and scroll persist on pin, reset on Mac change')
  await goto()
  await a('chat:run0').click({ button: 'right' })
  await click('lib-title')
  await dom('#chat-name').fill('Лёша · Android')
  await dom('#chat-name').press('Enter')
  await check('current().title==="Лёша · Android" && current().provider==="Codex"')
  await goto()
  await check('current().title==="Лёша · Android"')
  await a('chat:run0').click({ button: 'right' })
  await click('lib-title')
  await click('lib-name-default')
  await check('current().title==="Эфир на Fold"')
  console.log('Chat rename persists by host, reset restores title, current agent is unchanged')
  await goto('answer')
  await dom('.snippet').waitFor()
  await page.evaluate(() => {
    window.open = (...args) => {
      window.seenUrl = args
    }
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          window.copied = text
        },
      },
      configurable: true,
    })
  })
  await click('copy-snippet')
  await check('window.copied===$(".snippet pre").textContent')
  await click('read-url')
  await check(
    'window.seenUrl[0]===$(".web-link").dataset.url && window.seenUrl[2]==="noopener,noreferrer"',
  )
  await view(desktopOnly ? 960 : 330, 720)
  await check(
    '$(".snippet pre").scrollWidth<=$(".snippet pre").clientWidth && $(".transcript").scrollWidth<=$(".transcript").clientWidth',
  )
  await view(1440, 920)
  await goto()
  const panel = () => page.frameLocator('#plugslot iframe')
  const results = panel().getByText('Результаты', { exact: false }).first()
  const openResult = (ref) =>
    panel()
      .locator('[data-k="d:' + ref + '"]')
      .click()
  await results.click()
  await openResult('D1')
  await dom('#docslot iframe').waitFor()
  await check('selectedDoc().ref==="D1" && selectedDoc().name==="aurora.html"')
  assert.equal(await dom('#docslot iframe').getAttribute('sandbox'), '')
  await panel().locator('[data-source][data-ref="D1"]').click()
  await dom('#docslot pre').waitFor()
  assert.match(await text('#docslot pre'), /html/i)
  await click('doc-code:D1')
  await dom('#docslot iframe').waitFor()
  await openResult('D2')
  await dom('#docslot video').waitFor()
  await check('selectedDoc().ref==="D2" && current()===demos[0]')
  await click('doc-focus:chat')
  await check('!selectedDoc()&&!s.terminal')
  await dom('#draft').fill('Сохранить текст')
  await click('terminal')
  await dom('#xterm .xterm').waitFor()
  await check('current().id===s.terminal.chatId && workspaceFor(current()).items.length===2')
  await click('doc-focus:D1')
  await check('selectedDoc().ref==="D1"&&!s.terminal')
  await click('doc-close:D1')
  await check('selectedDoc().ref==="D2"')
  await click('doc-focus:term')
  await click('doc-close:term')
  await check('!s.terminal && current().draft==="Сохранить текст"')
  await click('doc-close:D2')
  await openResult('D3')
  await dom('#docslot pre').waitFor()
  assert.match(await text('#docslot pre'), /18 из 18/)
  await check('!$(\'[data-a="menu:documents"]\')')
  const dl = page.waitForEvent('download')
  await click('doc-save:D3')
  const download = await dl
  assert.equal(download.suggestedFilename(), 'tests.txt')
  await download.delete()
  await click('doc-close:D3')
  await fill('/files')
  await panel().locator('[data-k="d:D1"]').waitFor()
  await dom('#draft').fill('Сохранить текст')
  console.log('Progress → HTML, video, text, download. Chat, tabs and terminal')
  await click('toggle:tasks')
  await check('s.panel==="tasks"&&getLayout().left&&getLayout().full')
  await panel().getByText('Экспорт дорожек').first().waitFor()
  await click('close')
  await check('current()===demos[0]&&current().draft==="Сохранить текст"')
  await click('menu:plugins')
  assert.equal(await dom('.menu-plugins [data-a="toggle:tasks"]').count(), 0)
  await click('toggle:myness')
  await check('s.panel==="myness" && $$(".device-row").length===3 && !$(".myness .mac-switch")')
  await click('my-screen:d0')
  await check(
    's.preview&&ls.activeDevice.desktop&&!!$(".wallpaper")&&$$("[data-a=from-view]").length===1',
  )
  await click('from-view')
  await dom('#app-filter').fill('saf')
  await check('$$(".app-tile").length===1')
  await click('my-app:a1')
  await click('my-window:w0')
  await check('s.preview&&ls.activeDevice.id==="w0"')
  await click('from-view')
  await click('my-close')
  await click('my-clear')
  await click('dev:2')
  await check('s.preview&&s.sim===2&&!!$(".bezel.slim")')
  await click('from-view')
  await click('chat:run3')
  await check('activeMac()===demoMacs[1]&&!s.preview&&$$(".device-row").length===1')
  await click('close')
  await click('chat:run0')
  console.log('Task board, left tree, drawer and host-scoped Myness')
  await click('menu:settings')
  await click('prefs:voice')
  await check('s.popup==="settings" && s.prefPage==="voice"&&!s.voice')
  await click('back')
  await click('pref-host:2')
  await click('prefs:agents')
  await click('prefs:edit')
  await check('s.prefHost==="mac-2" && s.prefPage==="edit"')
  await click('back')
  await click('back')
  await click('back')
  await check('!s.popup&&current()===demos[0]')
  await click('menu:models')
  await click('pick-model:1')
  await check('current().provider==="Codex" && current().model==="GPT-5.4" && !$(".usage-chip")')
  await click('menu:access')
  await check('!!$(".menu-access .policy")&& !$(".menu-access [data-a*=mcp]")')
  await click('set-access:full-access')
  await check('!s.popup&&activeMode(current())==="full-access"&&!!$(".danger-mode")')
  await click('menu:access')
  assert.equal(await a('set-access:full-access').locator('.icon').count(), 2)
  await click('set-access:ask')
  await click('menu:contextUsage')
  await check('!!$(".context-detail")&& !$(".menu-contextUsage .line")')
  await dom('#draft').press('Escape')
  await click('menu:branch')
  await check('!!$(".branch-row")&&!$(".menu-branch [data-a*=terminal]")')
  await dom('#draft').press('Escape')
  await check('!s.popup')
  await click('menu:updates')
  await click('cli-run:0:claude')
  await check('cliSamples[0][0].status==="installing" && !s.cliConfirm')
  await page.waitForFunction(() => cliSamples[0][0].status === 'current')
  await check('cliSamples[1][0].status==="ready"')
  await dom('#draft').press('Escape')
  console.log('Settings, voice, per-Mac agents, model, permissions, context, Git & CLI')
  await dom('#draft').fill('/')
  await dom('#commands').waitFor()
  await dom('#draft').press('ArrowDown')
  await dom('#draft').press('Tab')
  await check('current().draft==="/btw " && !$("#commands")')
  await fill('/plan')
  await check('current().plan&&!current().delegate')
  await fill('/default')
  await check('!current().plan')
  await fill('/fork')
  await check('current().fromChat===demos[0].id && current().hostId===demos[0].hostId')
  await click('chat:run0')
  await page.evaluate(() => window.coveVoice('Проверь, как на Mac mini рендерится плеер'))
  await check('current()===demos[0]&&current().draft.includes("Mac mini")')
  await page.evaluate(() => window.coveVoice('Покажи симуляторы на Mac mini'))
  await check('activeMac()===demoMacs[2]&&s.panel==="myness"')
  await click('close')
  await click('hub-open')
  await click('menu:hubProfiles')
  await click('catalog-family:1')
  await click('catalog-model:0')
  await click('catalog-apply')
  await check('s.assistant&&assistantProfile().tools==="claude"')
  await page.evaluate(() => {
    const r = assistantRoom()
    r.ambiguous = { text: 'Проверь тесты', matches: assistantTargets().slice(0, 2) }
    assistantHistory().messages.push({ role: 'user', text: 'Проверь тесты' })
    draw()
  })
  assert.equal(await dom('.hub-choices button.line').count(), 2)
  await click('hub-pick:1')
  await check(
    'assistantHistory().jobs.length===1&&assistantHistory().jobs[0].chat===assistantTargets()[1].chat',
  )
  await click('chat:run0')
  await check('!s.assistant&&current()===demos[0]&&current().provider==="Codex"')
  console.log('Slash keyboard, forks, dictation and Assistant profile isolation')
  for (const [width, height] of desktopOnly
    ? [
        [1024, 740],
        [1470, 910],
      ]
    : [
        [320, 652],
        [377, 842],
        [788, 884],
        [834, 1194],
        [1194, 834],
      ]) {
    await view(width, height)
    const start = await page.evaluate(() => current().id)
    await click('menu:plugins')
    await click('toggle:progress')
    await check('s.panel==="progress" && (!small()||!$(".shelf-right"))')
    await results.click()
    await openResult('D1')
    await dom('#docslot iframe').waitFor()
    await check('!getLayout().full && selectedDoc()?.ref==="D1"')
    if (await a('menu:tabSwitcher').count()) await click('menu:tabSwitcher')
    await click('doc-close:D1')
    await check('!selectedDoc()&&!!$("#draft")')
    if (await page.evaluate(() => !!s.panel)) await click('close')
    if (width < 500) {
      await click('file-choose')
      await click('file-project')
      await click('file-local:0')
      await check('current().files[0].path==="README.md"')
      await click('file-remove:0')
    }
    assert.equal(await page.evaluate(() => current().id), start)
  }
  for (const theme of ['', '&dark']) {
    await view(1470, 910)
    await goto('tabs' + theme)
    for (const id of ['chat', 'term', 'D1', 'D2']) {
      const tab = a('doc-focus:' + id)
      await tab.hover()
      // Inspect rendered pixels. A painted overlay may leave visible DOM and correct CSS.
      const photo = await tab.screenshot()
      const contrast = await page.evaluate(async (png) => {
        const i = new Image()
        i.src = 'data:image/png;base64,' + png
        await i.decode()
        const frame = document.createElement('canvas')
        frame.width = i.width
        frame.height = i.height
        const ctx = frame.getContext('2d')
        ctx.drawImage(i, 0, 0)
        const arr = ctx.getImageData(7, 4, i.width - 14, i.height - 8).data
        let min = 255,
          max = 0
        for (let j = 0; j < arr.length; j += 4) {
          min = Math.min(min, arr[j])
          max = Math.max(max, arr[j])
        }
        return max - min
      }, photo.toString('base64'))
      assert(contrast > 65, 'tab content covered on hover ' + id + theme + ' ' + contrast)
    }
    await check('!document.querySelector(\'[data-a="menu:documents"]\')')
    await panel().getByText('Результаты', { exact: false }).first().waitFor()
    const frame = page.frames().find((f) => f.parentFrame() && f.url() === 'about:srcdoc')
    const bars = async (p) =>
      p.evaluate(() =>
        [...document.querySelectorAll('*')]
          .filter(
            (el) =>
              el.clientHeight > 0 &&
              el.scrollHeight > el.clientHeight &&
              /auto|scroll/.test(getComputedStyle(el).overflowY) &&
              getComputedStyle(el).scrollbarWidth !== 'none' &&
              getComputedStyle(el, '::-webkit-scrollbar').display !== 'none',
          )
          .map((el) => el.nodeName)
          .slice(0, 4),
      )
    assert.deepEqual(await bars(frame), [])
    assert.deepEqual(await bars(page), [])
  }
  console.log('No occlusion on hover in either theme. Scroll indicators hidden.')
  await goto('cwd')
  await click('cwd-browse:0')
  await click('cwd-choose:1')
  await check('cwdOf(current())==="Aurora/docs"&&!s.popup&&!$(".team-link")')
  await click('menu:cwd')
  await click('cwd-up')
  await click('cwd-choose:0')
  await check('current().project==="Aurora"&&!s.popup&&!$(".worker-pill")')
  await goto('team')
  await check('activeWorkers(current()).length===2&&!$(".menu-workers button[title^=Назначить]")')
  await dom('#draft').press('Escape')
  await click('menu:workers')
  await check('$$(".worker-section:not(.past-workers) .worker-row").length===2&&!!$(".past-workers .worker-row")&&!$(".menu-team")')
  await goto('approval')
  await click('decision:no:one')
  await check('!current().permission&&!$(".permission-request")')
  await goto('input')
  assert.equal(await dom('#draft:visible').count(), 0)
  await click('respond:0:screen')
  assert.equal(await dom('#draft:visible').count(), 1)
  await check('!current().permission&&current().note==="Оставить мини-плеер"')
  await goto('input')
  await dom('#provider-reply').fill('Продолжить с выключенным экраном')
  await dom('#provider-reply').press('Enter')
  await check('!current().permission&&current().note==="Продолжить с выключенным экраном"')
  await goto('handoff')
  await check('!s.terminal&&!!$(".terminal-proposal")')
  await click('offer-open:continue')
  await check('s.terminal.chatId===current().id && s.terminal.profile.offer==="continue"')
  console.log(
    engine +
      ' · approval, manual terminal continuation, navigation on ' +
      (desktopOnly ? 'Mac' : 'phone, Fold and tablet'),
  )
})
