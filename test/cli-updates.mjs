import assert from 'node:assert/strict'

// Use the native menu and paired hosts, but keep all installation requests inside the page.
export async function verifyCliUpdates({ page, click }) {
  await page.waitForFunction(() => macs().length === 2 && macs().every((p) => p.snapshot))
  const wait = (fn) => page.waitForFunction(fn)
  const state = () => page.locator('.cli-state').allTextContents()
  const finish = (i, outcome = 'installing') =>
    page.evaluate(([i, outcome]) => window.cliTest.finish(i, outcome), [i, outcome])
  await page.evaluate(() => {
    const original = rpc
    const rows = [['claude', 'kimi', 'omp'], ['claude', 'kimi']].map((ids) =>
      ids.map((id) => ({ id, current: '2.0.0', latest: '2.0.1', status: 'ready' })),
    )
    const calls = []
    const inventory = (i) => rows[i].map((r) => ({ ...r }))
    rpc = async (p, req) => {
      const i = macs().indexOf(p)
      if (req.type === 'cli_update' || req.type === 'cli_check')
        return new Promise((ok, fail) => calls.push({ i, req, ok, fail }))
      const data = await original(p, req)
      if (req.type === 'snapshot') {
        if (data.same) p.snapshot.updates = inventory(i)
        else data.updates = inventory(i)
      }
      return data
    }
    window.cliTest = {
      calls,
      rows,
      finish(n, status) {
        const { i, req, ok, fail } = calls[n]
        if (status === 'error') return fail(new Error('offline'))
        if (req.type === 'cli_update') rows[i].find((r) => r.id === req.tool).status = status
        ok(req.type === 'cli_update' ? true : inventory(i))
      },
    }
    macs().forEach((p, i) => { p.snapshot.updates = inventory(i) })
    draw()
    if (small()) action('left')
  })
  await click('menu:updates')
  await click('cli-run:all')
  assert.equal(await page.evaluate(() => cliTest.calls.length), 0)
  assert.equal(await page.locator('.menu-updates header').evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true)
  await click('cli-cancel')
  await click('cli-run:1:kimi')
  assert.equal((await state()).at(-1), 'Запускаю…')
  await page.evaluate(() => { action('cli-run:1:kimi') })
  assert.equal(await page.evaluate(() => cliTest.calls.length), 1)
  await finish(0, 'error')
  await wait(() => $$('.cli-state').at(-1).classList.contains('fail') && !macs()[1].loading)
  await click('cli-run:all')
  await click('cli-install')
  assert.deepEqual(await state(), ['Запускаю…', 'В очереди', 'В очереди', 'Запускаю…', 'В очереди'])
  assert.equal(await page.locator('.menu-updates [data-a^="cli-run"]').count(), 0)
  await page.evaluate(async () => { await refreshAll(); refreshCliMenu() })
  assert.equal((await state()).filter((r) => r === 'В очереди').length, 3)
  await finish(1)
  await finish(2)
  await wait(() => cliTest.calls.length === 5)
  await finish(3)
  await finish(4)
  await wait(() => cliTest.calls.length === 6)
  await finish(5)
  await wait(() => macs().every((p) => !p.cliWork.size))
  assert.deepEqual(await state(), Array(5).fill('Установка…'))
  assert.deepEqual(
    await page.evaluate(() => cliTest.calls.slice(1).map(({ i, req }) =>
      [i, req.tool, req.version].join('/')).sort()),
    ['0/claude/2.0.1', '0/kimi/2.0.1', '0/omp/2.0.1', '1/claude/2.0.1', '1/kimi/2.0.1'],
  )
  await page.evaluate(() => {
    cliTest.rows.forEach((list, i) => {
      for (const r of list) { r.status = 'current'; r.current = r.latest }
      macs()[i].snapshot.updates = list
    })
    refreshCliMenu()
  })
  assert.equal(await page.locator('.cli-line').count(), 0)
  await click('cli-check')
  assert.deepEqual(await state(), Array(5).fill('Проверка…'))
  await finish(6)
  await finish(7)
  await wait(() => !$('.cli-line'))
  console.log('CLI · individual, failure, retry, confirmation, two Mac queues, stale poll and version check')
}
