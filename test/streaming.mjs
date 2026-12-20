import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
const engine = process.argv[2] || 'webkit'
await pilot(engine, async ({ page, goto, click }) => {
  for (const hash of ['', 'dark']) {
    await goto(hash)
    await page.waitForFunction(() => frameLoaded)
    await page.evaluate(() => {
      const c = current()
      const m = []
      for (let i = 0; i < 48; i++) {
        m.push({
          role: i % 3 === 0 ? 'user' : 'assistant',
          text: 'Сообщение ' + (i + 1) + ' · ' + 'Данные проверки в реальном времени. '.repeat(4),
        })
        if (i === 46)
          for (let j = 0; j < 23; j++)
            m.push({
              role: 'tool',
              text: j === 4 ? 'Команда не выполнена' : 'Выполнена команда на Маке',
            })
      }
      Object.assign(c, {
        live: true,
        agentChat: true,
        messages: m,
        working: true,
        status: 1,
        question: '',
        hasProgress: true,
        draft: '',
      })
      draw()
      $('.tool-group').open = true
    })
    const test = await page.evaluate(() => {
      const view = $('.transcript'),
        draft = $('#draft'),
        slot = $('#plugslot iframe')
      const c = current()
      view.scrollTop = Math.floor((view.scrollHeight - view.clientHeight) * 0.43)
      const top = view.scrollTop
      draft.focus({ preventScroll: true })
      draft.value = 'Напиши мне позже'
      draft.dispatchEvent(new Event('input', { bubbles: true }))
      draft.setSelectionRange(7, 10)
      for (let i = 0; i < 18; i++) {
        c.activeCommands = i % 2 ? [{ id: 7, title: 'cargo test', started: Date.now() - 4000 }] : []
        updateJobs(c)
        c.messages.at(-1).text += ' ещё строка\n'.repeat(12)
        liveMessages(c, true)
        if (!$$('.real-thread .agent-text').at(-1).textContent.includes('ещё строка'))
          throw Error('Missing stream')
        draw()
      }
      const result = {
        jobs: $('.job-list')?.innerText.includes('1 фоновая команда') && !$('.job-interrupt'),
        stable: Math.abs(top - view.scrollTop) < 2 && view === $('.transcript') && top > 500,
        caret:
          document.activeElement === draft &&
          draft.selectionStart === 7 &&
          draft.selectionEnd === 10 &&
          draft.value === 'Напиши мне позже',
        grouped:
          $('.tool-group').open &&
          $('.step-count').textContent === '23' &&
          !!$('.tool-group .step-failed') &&
          $$('.tool-group .action-note').length === 2,
        canJump: !$('[data-a="latest"]').hidden,
      }
      s.voice = true
      draw()
      s.voice = false
      draw()
      window.coveVoice('про сборку')
      result.dictation =
        $('#draft').value === 'Напиши мне позже про сборку' &&
        s.panel === 'progress' &&
        slot === $('#plugslot iframe')
      result.afterVoice = Math.abs(top - view.scrollTop) < 2
      return result
    })
    assert(Object.values(test).every(Boolean), JSON.stringify(test))
    await click('latest')
    await page.waitForFunction(() => endDistance($('.transcript')) < 2)
    const result = await page.evaluate(() => {
      const view = $('.transcript')
      const c = current()
      const before = view.scrollTop
      $('#draft').blur()
      c.messages.push({ role: 'assistant', text: 'Финальная проверка. '.repeat(50) })
      liveMessages(c)
      const atBottom = endDistance(view) < 3 && view.scrollTop > before
      const top = view.scrollTop
      $('#draft').focus({ preventScroll: true })
      c.messages.push({ role: 'assistant', text: 'Изменение ответа. '.repeat(50) })
      liveMessages(c)
      return { atBottom, typing: Math.abs(top - view.scrollTop) < 2 }
    })
    assert(result.atBottom && result.typing, JSON.stringify(result))
    const gaps = await page.evaluate(() => {
      const c = current()
      const view = $('.transcript')
      view.scrollTop = view.scrollHeight
      const gap = () => Math.round($('.composer').getBoundingClientRect().top -
        $('.working-note').getBoundingClientRect().bottom)
      const active = c.activeCommands
      c.activeCommands = []
      updateJobs(c)
      const empty = gap()
      c.activeCommands = active
      updateJobs(c)
      const clear = $('.job-list').getBoundingClientRect().top >= $('.working-note').getBoundingClientRect().bottom
      const atEnd = endDistance(view) < 2
      c.activeCommands = []
      updateJobs(c)
      return [empty, clear, atEnd, gap()]
    })
    assert(gaps[1] && gaps[2] && [gaps[0], gaps[3]].every((px) => Math.abs(px - 12) <= 1),
      JSON.stringify(gaps))
    console.log(
      engine,
      hash || 'light',
      '· stream, reading anchor, caret, grouped actions, dictation and jump',
    )
  }
})
