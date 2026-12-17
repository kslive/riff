// Real browser checks. No system profiles, networks or model calls.
import assert from 'node:assert/strict'
import { pilot } from './pilot.mjs'
const engine = process.argv[2] || 'webkit'

await pilot(engine, async ({ page, goto, click, a }) => {
  const language = page.locator('#app-language')
  const lang = () => page.locator('html').getAttribute('lang')
  const frame = page.frameLocator('#plugslot iframe')
  const state = () => page.evaluate(() => {
    const c = current()
    return [c.id, c.provider, c.model, c.effort, activeMode(c), c.draft, voiceLanguage()]
  })
  const select = async (choice) => {
    await click('menu:settings')
    await language.selectOption(choice)
    assert.equal(await language.inputValue(), choice)
    await click('back')
  }
  await goto()
  assert.equal(await lang(), 'ru')
  await page.waitForFunction(() => frameLoaded)
  await click('menu:access')
  assert.match(await a('set-access:ask').innerText(), /^Спрашивать/)
  await click('set-access:ask')
  await click('menu:models')
  await page.locator('#effort-range').press('End')
  await click('pick-model:0')
  await page.locator('#draft').fill('Спрашивать · New chat · <report>.txt')
  await click('menu:settings')
  await click('prefs:voice')
  assert.equal(await page.locator('[data-a^="voice-lang:"]').count(), 3)
  await click('voice-lang:ru-RU')
  await click('back')
  assert.equal(await language.inputValue(), 'auto')
  const before = await state()
  const original = await page.locator('#plugslot iframe').elementHandle()
  await language.selectOption('en')
  assert.equal(await lang(), 'en')
  assert.equal(await language.getAttribute('aria-label'), 'Language')
  assert.deepEqual(await language.locator('option').allTextContents(), ['System default', 'Русский', 'English'])
  await click('back')
  await frame.locator('html[lang="en"]').waitFor()
  await frame.getByText('Activity', {exact: false}).first().waitFor()
  assert.equal(await original.evaluate(node => node.isConnected), true)
  assert.deepEqual(await state(), before)
  assert.equal(await page.locator('#draft').inputValue(), before[5])
  await click('menu:access')
  assert.match(await a('set-access:ask').innerText(), /^Ask/)
  assert.doesNotMatch(await page.locator('.menu-access').innerText(), /[а-яё]/i)
  await click('set-access:ask')
  await click('menu:models')
  assert.equal(await page.locator('#effort-range').getAttribute('aria-valuetext'), 'Extra high')
  await click('pick-model:0')
  await page.reload()
  await a('menu:settings').waitFor()
  assert.equal(await lang(), 'en')
  assert.equal(await page.evaluate(() => voiceLanguage()), 'ru-RU')

  // Wire copy is localizable only in the fields Riff controls. The exact same
  // words in a title, user message, provider reply or command must not change.
  const transcript = await page.evaluate(() => {
    const c = current()
    Object.assign(c, {
      title: 'Новый чат',
      live: true, agentChat: true, hasProgress: false, status: 1, question: '',
      messages: [
        { role: 'user', text: 'Чтение файла' },
        { role: 'tool', text: 'Ошибка · Чтение файла' },
        { role: 'notice', text: 'Контекст сокращён' },
        { role: 'assistant', text: 'Контекст сокращён\n\n~~~text\nСпрашивать\n~~~' },
      ],
      permission: {
        id: 'preserve-id', tool: 'Выполнить команду',
        detail: JSON.stringify({command: 'echo "Выполнить команду"'}),
      },
    })
    draw()
    return [c.messages,c.permission]
  })
  const thread = page.locator('.real-thread')
  await frame.getByText('No plan yet',{exact:true}).waitFor()
  assert.match(await thread.innerText(), /Error · Read file/)
  assert.match(await thread.innerText(), /Context compacted/)
  assert.equal(await thread.locator('[data-a="copy-snippet"]').getAttribute('aria-label'), 'Copy code')
  assert.match(await thread.innerText(), /Чтение файла/)
  assert.match(await thread.innerText(), /Контекст сокращён/)
  const card = page.locator('.permission-request')
  assert.match(await card.innerText(), /Run a command/)
  assert.match(await card.innerText(), /echo "Выполнить команду"/)
  await select('auto')
  assert.equal(await lang(), 'ru')
  await frame.getByText('План пока не создан',{exact:true}).waitFor()
  assert.doesNotMatch(await thread.innerText(), /Error · Read file|Context compacted/)
  assert.equal(await thread.locator('[data-a="copy-snippet"]').getAttribute('aria-label'), 'Скопировать код')
  assert.deepEqual(await page.evaluate(() => [current().messages,current().permission]), transcript)
  assert.equal(await page.evaluate(() => current().title), 'Новый чат')
  console.log(engine, '· language switch, panel, access, effort, draft and original content')
})

await pilot(engine, async ({ page, goto, click, a }) => {
  const language = page.locator('#app-language')
  const lang = () => page.locator('html').getAttribute('lang')
  await page.setViewportSize({width: 360, height: 738})
  await page.route('**/native?*', async route => {
    const response = await route.fetch()
    const html = (await response.text()).replace('<head>',
      '<head><meta name="cove-native" content="probe"><meta name="riff-system" content="en">')
    await route.fulfill({response,body:html})
  })
  await page.addInitScript(() => {
    if (window !== window.top) return
    window.choices = []
    window.CoveAndroid = {
      language(auth,value) { if (auth === 'probe') window.choices.push(value) },
      appearance() {},
      send(auth,id) {
        setTimeout(() => window.coveReply(id, JSON.stringify({data:[]})), 0)
      },
    }
  })
  await goto('', 'native')
  await a('menu:settings').waitFor()
  assert.equal(await lang(),'en')
  await click('menu:settings')
  await language.selectOption('ru')
  assert.equal(await lang(),'ru')
  assert.deepEqual(await page.evaluate(() => window.choices), ['auto','ru'])
  assert(await page.locator('.interface-language').evaluate(el => el.scrollWidth <= el.clientWidth))
  await page.reload()
  await a('menu:settings').waitFor()
  assert.equal(await lang(),'ru')
  await click('menu:settings')
  await language.selectOption('auto')
  assert.equal(await lang(),'en')
  await page.evaluate(() => window.riffSystemLanguage('ru'))
  assert.equal(await lang(),'ru')
  await language.selectOption('en')
  await page.evaluate(() => window.riffSystemLanguage('en'))
  await page.evaluate(() => window.riffSystemLanguage('ru'))
  assert.equal(await lang(),'en')
  await page.evaluate(() => {
    localStorage.setItem('cove.language','"unknown"')
    localStorage.setItem('cove.speech-language','"unknown"')
  })
  await goto('nav')
  assert.equal(await lang(),'en')
  assert.deepEqual(await page.evaluate(() => [languageSetting,voiceLanguage()]),['auto','system'])
  assert.doesNotMatch(await page.locator('body').innerText(), /[а-яё]/i)
  console.log(engine, '· small screen, device preferences, OS language, fallback and fresh install')
}, { locale: 'fr-FR' })
