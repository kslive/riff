import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'

const engine = process.argv[2] || 'webkit'
await pilot(engine, async ({ page, goto, click }) => {
  for (const phone of [false, true]) {
    await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1250, height: 840 })
    await goto(phone ? '' : 'dark')
    await page.evaluate(() => {
      s.popup = ''
      s.nav = false
      closePanel()
      const c = current()
      const mock = (title, model, provider = 'Codex') => ({
        native: true, title, model, provider, status: 1, note: 'В работе',
      })
      Object.assign(c, {
        sessionModel: 'gpt-5.4',
        model: 'gpt-9.9',
        nativeWorkers: [
          mock('Проверка экрана', 'gpt-5.4-mini'),
          mock('Поиск примеров', 'gpt-5.4-mini'),
          mock('Сверка отчёта', ''),
        ],
      })
      const add = (id, extra) => demos.push({
        ...c, id, remote: id, parent: c.id, provider: 'Claude', profile: 'claude',
        title: 'Ревью изменений', status: 1, failed: false, lastPublic: '',
        permission: null, questionPending: false, sessionModel: 'claude-opus-4-6',
        note: 'Проверяет интерфейс', nativeWorkers: [], ...extra,
      })
      add('first', { nativeWorkers: [mock('Проверка экрана', 'sonnet', 'Claude')] })
      add('second', { status: 0, note: '', title: 'Подготовка тестов' })
      add('done', { status: 3, nativeWorkers: [mock('Устаревший', 'sonnet', 'Claude')] })
      add('elsewhere', { hostId: 'other-host' })
      draw()
    })
    await click('menu:workers')
    const menu = page.locator('.menu-workers')
    const counts = async (riff, native) => {
      const total = String(riff + native)
      assert.equal(await menu.locator('header span b').textContent(), total)
      assert.equal(await page.locator('.worker-pill span').last().textContent(), total)
      assert.deepEqual(await menu.locator('.worker-section:not(.past-workers) .worker-heading b').allTextContents(), [String(riff), String(native)])
      assert.equal(await menu.locator('.worker-section:not(.past-workers) .worker-row').count(), riff + native)
    }
    await counts(2, 4)
    assert.deepEqual(await menu.locator('.worker-model-heading b').allTextContents(), ['2', '2', '1', '1'])
    assert.match(await menu.innerText(), /Сессия · .*5\.4/i)
    assert.match(await menu.innerText(), /sonnet/i)
    assert.doesNotMatch(await menu.innerText(), /9\.9|Устаревший/)
    assert.match(await menu.locator('.worker-row small').innerText(), /Ревью изменений/)
    assert.equal(await menu.locator('.worker-stop').count(), 1)
    assert.equal(await menu.evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight && el.scrollWidth <= el.clientWidth
    }), true)
    if (process.env.RIFF_CAPTURE_WORKERS)
      await menu.screenshot({ path: `${process.env.RIFF_CAPTURE_WORKERS}/workers-${phone ? 'phone' : 'mac'}.png` })
    await page.evaluate(() => {
      current().nativeWorkers = []
      workersOf(current()).find((m) => m.id === 'second').permission = { id: 'example' }
      refreshWorkers(current())
    })
    await counts(2, 1)
    assert.match(await menu.innerText(), /Ждёт разрешения/)
    await click('team-stop:first')
    if (!(await menu.isVisible())) await click('menu:workers')
    await counts(1, 0)
    await page.evaluate(() => {
      Object.assign(workersOf(current()).find((m) => m.id === 'second'), { status: 3, permission: null })
      refreshWorkers(current())
    })
    assert.equal(await page.locator('.worker-pill').count(), 0)
    await page.locator('.worker-recent').waitFor()
    if (!(await menu.isVisible())) await click('menu:workers')
    assert((await menu.locator('.past-workers .worker-row').count()) >= 2)
    assert.equal(await menu.locator('.worker-stop').count(), 0)
    await page.evaluate(() => {
      current().recentWorkers = [{ title: 'Проверка экрана', provider: 'Claude', model: 'sonnet', at: Date.now(), outcome: 'unknown' }]
      refreshWorkers(current())
    })
    assert.match(await menu.innerText(), /Результат не подтверждён/)
  }
})
