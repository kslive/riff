import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
const engine = process.argv[2] || 'webkit'
await pilot(engine, async ({ page, goto, click }) => {
  for (const hash of ['', 'dark']) {
    await goto(hash, 'native')
    await page.evaluate(() => {
      window.webkit = {
        messageHandlers: {
          host: { postMessage() {} },
          chrome: { postMessage() {} },
          cove: {
            postMessage({ id, message }) {
              const cmd = JSON.parse(message)
              if (cmd.op === 'voice_start') {
                window.testId = id
                return
              }
              if (cmd.op === 'voice_finish' || cmd.op === 'voice_cancel') {
                window.coveReply(
                  testId,
                  JSON.stringify({
                    data: cmd.op === 'voice_cancel' ? 'Не вставлять' : 'Проверь календарь',
                  }),
                )
              }
              window.coveReply(id, JSON.stringify({ data: true }))
            },
          },
        },
      }
      document.body.classList.add('mac-mode')
      s.leftSize = 219
      variant('studio')
      s.dark = location.hash.includes('dark')
      current().draft = 'Черновик'
      draw()
      window.words = (text) => window.coveVoiceUpdate(testId, 'listening', text, 0.52, 8.48)
    })
    await page.waitForFunction(() => frameLoaded)
    await click('voice')
    const ok = await page.evaluate(() => {
      const view = $('[data-voice]')
      const frame = $('#plugslot iframe')
      words('Посмотри')
      draw()
      words('Скажи <b>привет</b>')
      window.coveVoiceUpdate(testId - 1, 'listening', 'Старые данные', 1, 1)
      return (
        view === $('[data-voice]') &&
        frame &&
        frame === $('#plugslot iframe') &&
        $('[data-voice-words]').textContent === 'Скажи <b>привет</b>' &&
        !$('[data-voice-words] b') &&
        $('[data-voice-time]').textContent === '00:08'
      )
    })
    assert(ok, 'partial updates should be live and scoped')
    const long = await page.evaluate(() => {
      words('Сравни результаты сборки. '.repeat(60))
      draw()
      const box = $('[data-voice-words]')
      return [box.scrollHeight > box.clientHeight, box.scrollHeight - box.clientHeight - box.scrollTop < 2,
        !$('.dictation-strip canvas'), $('.voice-done').getBoundingClientRect().bottom < innerHeight]
    })
    assert.deepEqual(long, [true, true, true, true])
    await page.evaluate(() => words('Проверь, какие тесты уже прошли, и покажи результат сборки.'))
    if (process.env.RIFF_VOICE_QA)
      await page.locator('.composer:has(.dictation-strip)').screenshot({ path: `out/mesh/voice-${engine}-${hash || 'light'}.png` })
    await click('voicecancel')
    assert.deepEqual(await page.evaluate(() => [$('#draft').value, s.panel]), ['Черновик', 'progress'])
    await click('voice')
    await page.evaluate(() => words('Проверь кален'))
    await click('voiceok')
    assert.deepEqual(await page.evaluate(() => [$('#draft').value, s.panel]), [
      'Черновик Проверь календарь',
      'progress',
    ])
    const chat = await page.evaluate(() => current().id)
    await click('hub-open')
    assert.equal(await page.evaluate(() => pluginData().active), chat)
    if (process.env.COVE_VOICE_SHOT)
      await page.screenshot({ path: process.env.COVE_VOICE_SHOT + '-home' + (hash || 'day') + '.png' })
    assert((await page.locator('.hub-live').count()) > 0)
    await page.locator('.hub-live').nth(1).click()
    const to = await page.evaluate(() => assistantRoom().target)
    assert.equal(await page.evaluate(() => pluginData().active), to.chat)
    await click('hub-record')
    await page.evaluate(() => {
      words('Посмотри, какие задачи ждут моего ответа, и собери их в одном чате.')
      for (let i = 0; i < 32; i++)
        window.coveVoiceUpdate(
          testId,
          'listening',
          recording.words,
          0.09 + 0.68 * Math.sin(i / 5) ** 2,
          9,
        )
    })
    assert((await page.locator('.voice-route').textContent()).includes(to.title))
    if (process.env.COVE_VOICE_SHOT) {
      await page.waitForTimeout(300)
      await page.screenshot({
        path: process.env.COVE_VOICE_SHOT + '-record' + (hash || 'day') + '.png',
      })
    }
    const stats = await page.evaluate(() => {
      const canvas = $('[data-voice-orb]')
      for (let i = 0; i < 36; i++) {
        words('Покажи активные задачи на моих Маках. '.repeat(5))
        draw()
      }
      const b = $('.voice-done').getBoundingClientRect()
      return [
        canvas === $('[data-voice-orb]'),
        $('[data-voice-words]').textContent.includes('задачи'),
        b.bottom < innerHeight,
        !!$('.assistant-feed'),
      ]
    })
    assert.deepEqual(stats, [true, true, true, false])
    await click('hub-transcript')
    assert.equal(await page.evaluate(() => $('#assistant-note').value), 'Проверь календарь')
    await click('hub-listen')
    await page.evaluate(() => words('Ничего не отправляй'))
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !recording)
    assert.equal(await page.evaluate(() => $('#assistant-note').value), 'Проверь календарь')
    await click('hub-back')
    assert.deepEqual(await page.evaluate(() => [current().id, s.panel, $('#draft').value]), [
      chat,
      'progress',
      'Черновик Проверь календарь',
    ])
    await click('hub-listen')
    await page.evaluate(() => {
      words('Проверь календарь')
      switchChat(demos[2].id)
      draw()
    })
    await page.waitForFunction(() => !recording)
    assert.equal(await page.evaluate(() => assistantRoom().text), 'Проверь календарь Проверь календарь')
    assert.equal(await page.evaluate(() => $('#draft').value.includes('Проверь календарь')), false)
    await page.evaluate(() => {
      window.sampleAt = (i, text, settled = true, level = 0.001) =>
        window.coveVoiceUpdate(testId, 'listening', text, level, i / 10, settled)
      current().draft = ''
      draw()
    })
    await click('voice')
    const sent = await page.evaluate(async () => {
      const c = current()
      const before = c.messages.length
      for (let i = 0; i < 32; i++) sampleAt(i, '')
      for (let i = 32; i < 52; i++) sampleAt(i, 'Проверь', false)
      for (let i = 52; i < 63; i++) sampleAt(i, 'Проверь')
      sampleAt(63, 'Проверь', true, 0.48)
      for (let i = 64; i < 73; i++) sampleAt(i, 'Проверь')
      if (!recording || recording.ending || c.messages.length !== before) return 'premature'
      for (let i = 73; i < 96; i++) sampleAt(i, 'Проверь календар')
      window.coveReply(testId, JSON.stringify({data: 'late'}))
      await Promise.resolve()
      return [!!recording, c.messages.slice(before), c.draft]
    })
    assert.deepEqual(sent, [false, ['Проверь календарь'], ''])
    await page.evaluate(() => remember('speech-auto-send', false))
    await click('voice')
    assert(await page.evaluate(() => {
      for (let i = 0; i < 37; i++) sampleAt(i, 'Черновик')
      return !!recording && !recording.ending
    }))
    await click('voiceok')
    assert.equal(await page.locator('#draft').inputValue(), 'Проверь календарь')
    await page.evaluate(() => remember('speech-auto-send', true))
    await click('voice')
    const switched = await page.evaluate(async () => {
      const original = current()
      const before = original.messages.length
      for (let i = 0; i < 20; i++) sampleAt(i, 'Текст')
      switchChat(demos[0].id)
      draw()
      await Promise.resolve()
      return [original.messages.length === before, original.draft, current().draft]
    })
    assert.deepEqual(switched, [true, 'Проверь календарь Проверь календарь', 'Черновик Проверь календарь'])
    console.log(engine, hash || 'light', '· speech pause, single auto-send, switch and edit')
    console.log(engine, hash || 'light', '· mic, updates, cancellation, draft, assistant and panel')
  }
})
