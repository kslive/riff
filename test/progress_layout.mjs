import assert from 'node:assert/strict'
import { pilot } from './pilot.mjs'
const engine = process.argv[2] || 'webkit'
const phone = process.env.RIFF_ANDROID === '1'
await pilot(engine, async ({ page, goto }) => {
  await page.addInitScript((phone) => {
    if (window !== window.top) return
    if (phone) window.CoveAndroid = { appearance() {}, send() {} }
    else {
      const noop = { postMessage() {} }
      Object.defineProperty(window, 'webkit', {
        configurable: true,
        value: { messageHandlers: { host: noop, chrome: noop } },
      })
    }
  }, phone)
  await page.setViewportSize({ width: phone ? 390 : 1280, height: 840 })
  await goto('dark')
  await page.evaluate(() => {
    closePanel()
    const c = current(),
      host = hostOf(c)
    host.local = false
    host.profiles = [{ id: 'codex', label: 'Codex', tools: 'codex', models: ['demo'] }]
    host.snapshot = { assistant: { sessions: [], rooms: [] }, chats: [], runs: [] }
    ls.peers = [host]
    const ms = Date.now() - 960000
    const events = [
      {
        type: 'run.start',
        at: ms,
        title: 'Мобильное приложение · Проверка экранов',
        subtitle: 'Сверка с прототипом, исправления, ревью и тестирование сборки.',
        itemLabel: 'Задача',
      },
    ]
    for (let i = 1; i <= 204; i++) {
      const id = 'T' + String(i).padStart(2, '0')
      const title =
        [
          'Проверить экраны и переходы по всем сценариям',
          'Сверить изменения с таблицей и проверить сборку',
          'Сравнить контрольные кадры с прототипом',
        ][i - 202] || 'Проверка экрана ' + i
      events.push({
        type: 'ticket.add',
        id,
        at: ms,
        title,
        status: i < 198 ? 'done' : i < 202 ? 'skipped' : 'not_started',
        estimateMin: i === 1 ? 830 : i < 202 ? 451 : [7185, 60, 1470][i - 202],
      })
      if (i >= 202)
        events.push({
          type: 'ticket.update',
          at: ms,
          id,
          note: 'Работа приостановлена. Последняя запись сохранена в истории задачи.',
          ...(i === 202 ? { progress: 47 } : {}),
        })
    }
    for (let i = 1; i <= 24; i++) {
      events.push({
        type: 'question.ask',
        id: 'Q' + i,
        title: 'Решение ' + i,
        question: 'Какие версии использовать?',
        at: ms,
        options: [{ letter: 'A', label: 'Обе' }],
      })
      events.push({ type: 'question.answer', id: 'Q' + i, choice: 'A', at: ms })
    }
    for (let i = 1; i <= 579; i++)
      events.push({
        type: 'deliverable.add',
        id: 'D0' + i,
        title: 'Экран ' + i,
        kind: 'report',
        path: 'screen-' + i + '.md',
        at: ms,
      })
    for (let i = 1; i <= 541; i++)
      events.push({
        type: 'activity.add',
        id: 'A' + i,
        text: 'Проверены изменения на тестовой сборке. Подготовлены контрольные кадры и отчёт.',
        at: ms,
        ticket: 'T202',
      })
    Object.assign(c, {
      live: true,
      local: false,
      agentChat: true,
      remote: 'chat-in-orca-example',
      title: 'design',
      status: 3,
      progressStatus: 3,
      hasProgress: true,
      working: false,
      profile: 'codex',
      offer: null,
      permission: null,
      question: '',
      loaded: 1,
      turnRev: 1,
      rev: 3197,
      firstPage: 1,
      page: 0,
      archived: 0,
      older: [],
      messages: [
        { role: 'user', text: 'Сравни экраны с макетом' },
        { role: 'assistant', text: 'Проверю контрольные кадры.' },
        ...Array.from({ length: 78 }, () => ({ role: 'assistant', text: 'Viewed image' })),
        { role: 'assistant', text: 'Сверка завершена. Все результаты доступны в панели.' },
      ],
      draft: '',
      events,
      updated: ms,
    })
    ls.runs = [c]
    Object.assign(s, {
      panel: 'progress',
      live: true,
      popup: '',
      rightSize: 657,
      left: true,
      dark: true,
      full: false,
      all: false,
      ask: false,
    })
    refreshAll = () => {}
    draw()
    sendState(true)
  })
  const frame = page.frameLocator('#plugslot iframe')
  await frame
    .locator('[data-act="history-tab"][data-id="deliverables"]')
    .filter({ hasText: '579' })
    .waitFor({ state: 'attached' })
  const pane = frame.locator('body')
  const meter = frame.locator('.meter[role="progressbar"]')
  const fit = async () => {
    const box = await pane.evaluate(() => {
      window.scrollTo(999, window.scrollY)
      const track = document.querySelector('[role="progressbar"]')
      const pct = document.querySelector('.hero-pct').getBoundingClientRect()
      const foot = document.querySelector('.foot').getBoundingClientRect()
      const view = document.documentElement.clientWidth
      return {
        view,
        scroll: document.scrollingElement.scrollWidth,
        x: scrollX,
        left: pct.left,
        right: pct.right,
        foot: foot.left,
        track: track.clientWidth,
        content: track.scrollWidth,
      }
    })
    assert.deepEqual(
      [box.x, box.foot, box.scroll, box.content],
      [0, 0, box.view, box.track],
      JSON.stringify(box),
    )
    assert.ok(box.left > 0 && box.right <= box.view)
    return box.view
  }
  for (const w of phone ? [390, 320, 412] : [657, 280, 390, 540]) {
    if (phone) await page.setViewportSize({ width: w, height: 820 })
    else
      await page.evaluate((w) => {
        s.rightSize = w
        draw()
        sendState(true)
      }, w)
    await meter.waitFor()
    const width = await fit()
    assert.ok(Math.abs(width - w) <= 2, JSON.stringify({ width, w }))
    assert.equal(await meter.locator('i').count(), 1)
    const stats = frame.locator('.hero-stats')
    assert.match(await stats.innerText(), /осталось ~88 ч 59 мин|~88 hr 59 min left/i)
    assert.ok(await stats.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight))
    assert.equal(await meter.getAttribute('aria-valuenow'), '95')
    await meter.evaluate(async () => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    })
    const pct = await meter.evaluate(
      (el) => (100 * el.querySelector('b').getBoundingClientRect().width) / el.getBoundingClientRect().width,
    )
    assert.ok(Math.abs(pct - 95) < 0.6, 'Weighted completion: ' + pct)
  }
  assert.match(await frame.locator('.hero-stats').innerText(), /197 .*200/)
  if (phone) {
    const isolated = await frame.locator('[data-key="history"]').evaluate((el) => {
      const style = getComputedStyle(el)
      return style.isolation === 'isolate' && style.backgroundColor !== 'rgba(0, 0, 0, 0)'
    })
    assert.ok(isolated, 'Repaint history on its own opaque background in Android WebView')
  }
  assert.equal(await frame.locator('[data-act="toggle-finished"]').getAttribute('aria-expanded'), 'false')
  for (const [id, n, label] of [
    ['deliverables', 579, 'Экран 579'],
    ['answered', 24, 'Решение'],
    ['activity', 541, 'Проверены изменения'],
  ]) {
    const tab = frame.locator('[data-act="history-tab"][data-id="' + id + '"]')
    assert.equal(await tab.locator('.n').textContent(), String(n))
    await tab.click()
    await frame.locator('[data-act="history-tab"][aria-selected="true"][data-id="' + id + '"]').waitFor()
    await frame.getByText(label, { exact: false }).first().waitFor()
    await fit()
  }
  await frame.locator('[data-act="toggle-finished"]').click()
  await frame.locator('[data-act="toggle-finished"][aria-expanded="true"]').waitFor()
  await frame.getByText('Проверка экрана 1', { exact: true }).first().waitFor()
  await fit()
  // Keep the fill in sync for a new plan and switch back to per-ticket
  // segments in the same frame at the threshold.
  for (const [n, status, pct, segments] of [
    [33, 'not_started', 0, 1],
    [33, 'done', 100, 1],
    [32, 'done', 100, 32],
    [4, 'done', 100, 4],
  ]) {
    await page.evaluate(
      ({ n, status }) => {
        const c = current()
        c.events = c.events.slice(0, n + 1).map((e) => (e.type === 'ticket.add' ? { ...e, status } : e))
        c.rev++
        sendState(true)
      },
      { n, status },
    )
    const bar = frame.locator('[role="progressbar"][aria-valuenow="' + pct + '"]')
    if (segments === 1) await bar.locator('b[data-w="' + pct + '"]').waitFor({ state: 'attached' })
    else await bar.locator('i.done:nth-child(' + segments + '):last-child').waitFor()
    assert.equal(await bar.locator('i').count(), segments)
    await fit()
  }
  // A failed turn has no running step or stale warning, even after 15 min.
  await page.evaluate(() => {
    const c = current()
    const at = Date.now() - 3600000
    c.status = 2
    c.progressStatus = 2
    c.failed = true
    c.events = c.events.map((e) => e.id === 'T04' ? { ...e, status: 'working' } : e)
    const text = 'Пауза · проверка безопасности Codex'
    const interruption = 'cyberPolicy'
    c.events.push(
      { type: 'ticket.update', at, id: 'T04', status: 'blocked', note: text, interruption },
      { type: 'ticker.set', at, text, interruption },
    )
    sendState(true)
  })
  await frame.locator('.meter i.blocked').waitFor()
  await frame.locator('.hero-status .ticker').filter({ hasText: 'Пауза' }).waitFor()
  assert.equal(await frame.getByText('Возможно, работа встала').count(), 0)
  assert.equal(await frame.locator('.meter i.work').count(), 0)
  assert.equal(await frame.locator('.meter i.done').count(), 3)
  await fit()
  // Two real active steps, followed by a revision without rebuilding the run.
  await page.evaluate(() => {
    const c = current()
    Object.assign(c, { remote: 'chat-batch', status: 1, progressStatus: 1, working: true, failed: false })
    c.events = c.events.slice(0, 5).map((e, i) => i ? {
      ...e, at: Date.now() - 120000, status: i < 3 ? 'done' : 'working', estimateMin: 15,
    } : e)
    c.rev++
    sendState(true)
  })
  await frame.locator('.hero-stats').filter({ hasText: /нужна оценка|estimate needed/ }).waitFor()
  assert.equal(await frame.locator('.meter i.work').count(), 2)
  assert.equal(await frame.locator('.meter i.work b[data-w="0"]').count(), 2)
  assert.equal(await frame.getByText(/15 мин|15 min/).count(), 0)
  await page.evaluate(() => {
    const c = current()
    c.events.push(
      { type: 'ticket.update', id: 'T03', at: Date.now(), estimateMin: 22 },
      { type: 'ticket.update', id: 'T04', at: Date.now(), estimateMin: 35, progress: 20 },
    )
    c.rev++
    sendState(true)
  })
  await frame.locator('.hero-stats').filter({ hasText: /~48 (мин работы|min of work)/ }).waitFor()
  const summary = frame.locator('.hero-stats')
  assert.match(await summary.innerText(), /осталось ~28 мин|~28 min left/i)
  assert.equal(await frame.locator('.meter i.work b[data-w="20"]').count(), 1)
  if (phone) await page.setViewportSize({ width: 320, height: 820 })
  else await page.evaluate(() => {
    s.rightSize = 280
    draw()
    sendState(true)
  })
  await summary.locator('.hero-detail').waitFor()
  assert.ok(await summary.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight))
  await fit()
  // Future work follows the longest active branch. A third simultaneous
  // branch changes the clock without changing the amount of work.
  const revise = async (event) => {
    await page.evaluate((event) => {
      const c = current()
      c.events.push({ type: 'ticket.update', at: Date.now(), ...event })
      c.rev++
      sendState(true)
    }, event)
  }
  await revise({ type: 'ticket.add', id: 'T05', title: 'Verify', estimateMin: 10, status: 'not_started' })
  await summary.filter({ hasText: /осталось ~38 мин|~38 min left/i }).waitFor()
  assert.match(await summary.innerText(), /~58 (мин работы|min of work)/)
  await revise({ id: 'T05', status: 'working' })
  await summary.filter({ hasText: /осталось ~28 мин|~28 min left/i }).waitFor()
  assert.match(await summary.innerText(), /~58 (мин работы|min of work)/)
  await fit()
  // One exhausted estimate must not erase the other two. Avoid reporting
  // a partial forecast as the time to finish the whole plan.
  await revise({ id: 'T03', estimateMin: 1 })
  await summary.filter({ hasText: /обновить оценку|estimate overdue/ }).waitFor()
  assert.match(await summary.innerText(), /по части шагов ~28 мин|estimated steps ~28 min/)
  assert.match(await summary.innerText(), /~38 (мин работы|min of work)/)
  assert.doesNotMatch(await summary.innerText(), /осталось| min left/i)
  await revise({ id: 'T03', estimateMin: 22 })
  await summary.filter({ hasText: /осталось ~28 мин|~28 min left/i }).waitFor()
  await revise({ id: 'T05', status: 'blocked' })
  await summary.filter({ hasText: /без ожидания ~38 мин|excluding waits ~38 min/ }).waitFor()
  await revise({ id: 'T05', status: 'skipped' })
  await revise({ id: 'T04', status: 'done' })
  await summary.filter({ hasText: /осталось ~20 мин|~20 min left/i }).waitFor()
  assert.doesNotMatch(await summary.innerText(), /мин работы|min of work/)
  await fit()
  if (phone) await page.setViewportSize({ width: 412, height: 820 })
  else await page.evaluate(() => {
    s.rightSize = 540
    draw()
    sendState(true)
  })
  // A page boundary through a batch of image actions must preserve the
  // scroll anchor and original message indices. User text is always literal.
  const checks = await page.evaluate(() => {
    const c = { ...current(), remote: 'chat-in-orca-example' }
    const marker = c.messages[2]
    const render = () => {
      const el = document.createElement('div')
      el.innerHTML = messageHistory(c, new Map())
      return {
        counts: [...el.querySelectorAll('.image-actions .step-count')].map((e) => Number(e.textContent)),
        keys: [...el.querySelectorAll('[data-msg]')].map((e) => Number(e.dataset.msg.split('-').pop())),
        raw: el.textContent.split('Viewed image').length - 1,
      }
    }
    const before = render()
    c.archived = 4
    c.messages = [
      marker,
      { role: 'user', text: marker.text },
      marker,
      { ...marker, item: 7 },
      { ...marker, text: 'Viewed image yesterday' },
    ]
    c.older = []
    const first = render()
    c.older = [marker, marker, marker]
    const next = render()
    c.remote = 'chat-ordinary'
    return { before, first, next, regular: render() }
  })
  assert.deepEqual(checks.before, { counts: [78], keys: [0, 1, 79, 80], raw: 0 })
  assert.deepEqual(checks.first, { counts: [1, 1], keys: [4, 5, 6, 7, 8], raw: 3 })
  assert.deepEqual(checks.next, { ...checks.first, counts: [4, 1] })
  assert.deepEqual(checks.regular.counts, [])
  assert.equal(checks.regular.raw, 8)
  // A local progress update can arrive after an interruption. Keep the
  // transcript unchanged and open its results without issuing another turn.
  await page.evaluate(() => {
    closePanel()
    const c = current()
    const p = hostOf(c)
    const at = Date.now() - 600000
    const row = { id: c.remote, profile: 'codex', status: 'error', rev: c.loaded, updated: at }
    const report = {
      id: c.remote, status: 'paused', updated: at + 1000, rev: c.rev + 1,
      events: [
        ...c.events,
        { type: 'deliverable.add', at: at + 900, id: 'D4', title: 'Сравнение', path: 'report.html', kind: 'report' },
        { type: 'activity.add', at: at + 1000, id: 'A4', text: 'Сравнение D4 сохранено. Проверки <7/7>.' },
      ],
    }
    const source = { ...p, snapshot: { ...p.snapshot, chats: [row], runs: [report] } }
    const mapped = liveChats(source, new Map())[0]
    Object.assign(c, {
      events: report.events, rev: report.rev, afterStop: mapped.afterStop,
      failed: mapped.failed, progressStatus: mapped.progressStatus, status: mapped.status,
      messages: [
        { role: 'user', text: 'Проверь макет' },
        { role: 'notice', text: 'Контекст сокращён' },
        { role: 'assistant', text: 'Проверил макет и подготовил сравнение.' },
        { role: 'notice', text: 'Codex остановил запрос при проверке кибербезопасности. Проверь последние действия и границы задачи.' },
      ],
    })
    draw()
    liveMessages(c)
  })
  const notice = page.locator('.paused-turn')
  await notice.waitFor()
  assert.match(await notice.innerText(), /Сравнение D4 сохранено\. Проверки <7\/7>\./)
  assert.equal(await notice.evaluate((el) => el.scrollWidth <= el.clientWidth), true)
  if (process.env.RIFF_PAUSE_SCREEN) await notice.screenshot({ path: process.env.RIFF_PAUSE_SCREEN })
  await notice.locator('button').click()
  await frame.locator('[data-id="deliverables"][aria-selected="true"]').waitFor()
  await frame.getByText('Сравнение', { exact: false }).first().waitFor()
  assert.equal(await page.evaluate(() => current().messages.length), 4)
  // A choice can end with the condition that determines whether it is safe
  // to send. Show the complete label on both surfaces before any click.
  if (phone) await page.setViewportSize({ width: 320, height: 660 })
  const label = 'Сверить изменения и сохранить отчёт в проекте. Продолжить только после проверки всех страниц.'
  await page.evaluate((label) => {
    const c = current()
    const at = Date.now()
    const options = ['Проверить', label, 'Project' + 'x'.repeat(122)]
    s.rightSize = 280
    s.ask = false
    Object.assign(c, {
      status: 0, progressStatus: 0, failed: false, rev: c.rev + 1, updated: at,
      questionPending: true, qid: 'Q25', question: 'Как продолжить?', options, answer: '',
      events: [
        { type: 'run.start', at, title: 'Проверка', itemLabel: 'Шаг' },
        { type: 'question.ask', id: 'Q25', at, title: 'Варианты', question: 'Как продолжить?',
          recommend: 'B', options: options.map((text, i) => ({ letter: 'ABC'[i], label: text })) },
      ],
    })
    draw()
    sendState(true)
  }, label)
  const readable = async (target) => {
    await target.first().waitFor()
    assert.ok(await target.evaluateAll((els) => els.every((el) =>
      el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1 &&
      el.getBoundingClientRect().right <= innerWidth + 1 && el.getBoundingClientRect().left >= 0,
    )))
  }
  await readable(frame.locator('.quick .qa-label'))
  await frame.locator('[data-to="question"][data-id="Q25"]').click()
  await readable(frame.locator('.s-question .opt .name'))
  const option = frame.locator('.s-question .opt.rec')
  assert.ok((await option.locator('.name').textContent()).includes(label))
  assert.equal(await option.locator('[data-act="copy-choice"][data-letter="B"]').count(), 1)
  assert.equal(await option.locator('[data-act="send-choice"][data-letter="B"]').count(), 1)
  await frame.locator('[data-act="send-own"]').scrollIntoViewIfNeeded()
  assert.ok(await pane.evaluate(() => document.scrollingElement.scrollWidth <= innerWidth))

  // The badge abbreviates large counts, but every decision must remain reachable.
  await frame.locator('[data-act="back"]').first().click()
  await page.evaluate(() => {
    const c = current()
    const asked = Date.now()
    c.rev++
    c.updated = asked
    c.pendingQuestions = Array.from({ length: 101 }, (_, i) => ({
      id: 'Q' + (i + 26), asked, questionRev: c.rev, question: 'Экран ' + (i + 1) + '?',
      options: i === 100 ? ['A', 'B', 'C', 'D', 'E'] : ['A', 'B'],
    }))
    const last = c.pendingQuestions.at(-1)
    Object.assign(c, { qid: last.id, asked, question: last.question, options: last.options })
    c.events = [c.events[0], ...c.pendingQuestions.map((q) => ({
      type: 'question.ask', id: q.id, at: q.asked, title: 'Проверка', question: q.question,
      options: q.options.map((label) => ({ letter: label, label })),
    }))]
    draw()
    sendState(true)
  })
  const links = frame.locator('[data-key="questions"] [data-to="question"]')
  await links.nth(100).waitFor()
  assert.equal(await links.count(), 101)
  assert.equal(await page.locator('.decision-count[data-count="101"]:visible').first().textContent(), '99+')
  await links.nth(100).click()
  await frame.locator('[data-act="send-choice"][data-id="Q126"][data-letter="E"]').waitFor()
  assert.ok(await pane.evaluate(() => document.scrollingElement.scrollWidth <= innerWidth))

  // The coordinator and a worker can both have Q1, even in the same millisecond.
  await goto('team&folded')
  await page.evaluate(() => {
    const parent = current()
    const child = workersOf(parent).find((c) => c.status === 0 && c.question)
    Object.assign(parent, {
      status: 0, question: 'Какой экран проверить?', options: ['Первый', 'Второй'],
      asked: child.asked || child.updated,
    })
    draw()
  })
  assert.equal(await page.locator('.worker-question:not(.permission-request),.question-link').count(), 0)
  assert.equal(await page.evaluate(() => runSignal().questions), 2)
  await page.evaluate(() => { openPanel('progress'); draw() })
  const childLink = frame.locator('[data-key="worker-questions"] [data-act="open-run"]')
  await childLink.click()
  await frame.getByText('Только обложка', { exact: true }).first().waitFor()
  await frame.locator('.quick [data-act="send-choice"][data-id="Q1"][data-letter="B"]').click()
  await page.waitForFunction(() => workersOf(current()).some((c) => c.answer === 'Только обложка'))
  assert.equal(await page.evaluate(() => runSignal().questions), 1)
  await frame.locator('[data-act="follow"]').click()
  await frame.getByText('Какой экран проверить?', { exact: true }).first().waitFor()
  assert.equal(await childLink.count(), 0)
  assert.equal(await page.evaluate(() => !!current().answer), false)
  assert.deepEqual(await page.evaluate(() => {
    const text = 'mcp__cove__progress_question'
    return transcriptRows([
      {role: 'tool', text}, {role: 'tool', text: 'Ошибка · ' + text},
      {role: 'user', text}, {role: 'tool', text, command: 4}, {role: 'assistant', text},
    ]).map(Boolean)
  }), [false, true, true, true, true])
  await page.evaluate(() => {
    const child = workersOf(current()).find((c) => c.answer === 'Только обложка')
    Object.assign(child, { status: 0, answer: '', rev: child.rev + 1 })
    Object.assign(current(), { status: 1, hasProgress: false, question: '', tickets: [] })
    draw()
    sendState(true)
  })
  await childLink.click()
  await frame.getByText('Только обложка', { exact: true }).first().waitFor()
  console.log(
    'PASS',
    engine,
    phone ? 'Android' : 'Mac',
    'long plan, parallel estimates, paused and overdue steps, resize, history, paged image actions and paused results',
  )
})
