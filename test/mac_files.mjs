import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
const engine = process.argv[2] || 'webkit'
const fixtures = JSON.parse(execFileSync('python3', ['test/file_samples.py'], { maxBuffer: 4000000 }))
await pilot(engine, async ({ page, goto, click }) => {
  await goto('dark')
  await page.evaluate((fixtures) => {
    closePanel()
    s.popup = ''
    document.body.classList.add('mac-mode')
    Object.defineProperty(window, 'webkit', {
      configurable: true,
      value: {
        messageHandlers: {
          host: { postMessage() {} },
          chrome: { postMessage() {} },
          cove: { postMessage() {} },
        },
      },
    })
    const t = {
      png: 'image/png',
      md: 'text/plain',
      txt: 'text/plain',
      tsv: 'text/plain',
      csv: 'text/plain',
      json: 'application/json',
      log: 'text/plain',
      html: 'text/html',
      pdf: 'application/pdf',
      wav: 'audio/wav',
    }
    const c = current()
    c.results = Object.keys(fixtures).map((ext, i) => ({
      id: 'D' + (i + 1),
      path: 'Файл 1.' + ext,
      title: ext,
    }))
    const active = new Map()
    window.held = active
    bridge = async (args) => {
      if (args.op === 'file_begin') active.set(args.key, 0)
      if (args.op === 'file_append')
        active.set(args.key, active.get(args.key) + baseBytes(args.body).length)
      if (args.op === 'file_abort') active.delete(args.key)
      if (args.op === 'file_page') {
        if (active.get(args.key) !== baseBytes(fixtures.pdf).length) throw Error('short PDF')
        return { jpg: fixtures.png, pages: 2, page: args.page }
      }
      return true
    }
    loadPublished = async (c, e) =>
      new Blob([baseBytes(fixtures[e.title])], { type: t[e.title] || 'application/octet-stream' })
    window.openResult = async (ext) => {
      const d = presentDoc(c, c.results.find((x) => x.title === ext).id)
      await d.loading
      return d.ref
    }
  }, fixtures)
  const open = (ext) => {
    if (process.env.RIFF_TRACE) console.log('open', ext)
    return page.evaluate((name) => openResult(name), ext)
  }
  const body = page.locator('#docslot')
  const has = async (part) => {
    await body.getByText(part, { exact: false }).first().waitFor()
  }
  const md = await open('md')
  await body.locator('article strong').waitFor()
  assert.equal(await body.locator('article script').count(), 0)
  await click('doc-code:' + md)
  assert.match(await body.locator('pre').textContent(), /^# Отчёт/)
  await click('doc-code:' + md)
  const html = await open('html')
  await body.frameLocator('iframe').getByText('example').waitFor()
  assert.equal(await body.locator('iframe').getAttribute('sandbox'), '')
  const pdf = await open('pdf')
  await has('1 / 2')
  await click('doc-next:' + pdf)
  await has('2 / 2')
  await click('doc-zoom:' + pdf)
  await body.locator('.doc-paper.page-width').waitFor()
  assert.equal(await page.evaluate(() => held.size), 1)
  await click('doc-focus:' + html)
  await body.frameLocator('iframe').getByText('example').waitFor()
  assert.equal(await page.evaluate(() => held.size), 0)
  await click('doc-focus:' + pdf)
  await has('2 / 2')
  await click('doc-prev:' + pdf)
  await has('1 / 2')
  await click('doc-close:' + pdf)
  assert.equal(await page.evaluate(() => held.size), 0)
  for (const name of ['png', 'svg']) {
    await open(name)
    await page.waitForFunction(() => document.querySelector('#docslot img')?.naturalWidth > 0)
    assert.equal(await body.locator('script').count(), 0)
  }
  await open('json')
  assert.match(await body.locator('pre').textContent(), /98765432109876543210/)
  await open('csv')
  assert.deepEqual(await body.locator('td').allTextContents(), [
    'example',
    'Тест; 2',
    'цитата "тут"',
    'А\nБ',
  ])
  for (const ext of ['tsv', 'zip', 'tar', 'gz', 'docx', 'pptx', 'xlsx']) {
    await open(ext)
    try {
      if (ext === 'gz') await has('Файл 1')
      else await has('example')
    } catch (error) {
      console.log(ext, (await body.textContent()).slice(0, 200))
      throw error
    }
    if (ext === 'xlsx')
      assert.deepEqual(await body.locator('td').allTextContents(), ['example', '', '22'])
    if (ext === 'zip') assert.equal(await body.locator('td b').count(), 0)
  }
  assert.ok(await page.evaluate(() => recentDocs.size <= 8))
  await click('doc-focus:' + md)
  await body.locator('article strong').waitFor()
  await open('txt')
  await click('doc-text-last:' + (await page.evaluate(() => selectedDoc().ref)))
  await has('Последняя строка')
  assert.match((await body.locator('pre').textContent()).slice(-40), /Последняя строка · example$/)
  await open('log')
  assert.equal(await body.locator('pre').textContent(), '')
  await open('wav')
  await page.waitForFunction(() => document.querySelector('#docslot audio')?.duration === 1)
  // Page boundary within the final multibyte character must not yield
  // an empty last page or an incomplete UTF-8 code point.
  assert.deepEqual(
    await page.evaluate(async () => {
      const b = new Blob(['a'.repeat(textStepBytes - 2) + '🎼'])
      const edge = await textBoundary(b, textStepBytes)
      return [edge, await b.slice(edge).text(), (await b.slice(0, edge).text()).endsWith('a')]
    }),
    [32766, '🎼', true],
  )
  if (process.env.RIFF_TRACE) console.log('large file')
  await page.evaluate(async () => {
    loadPublished = async () =>
      new Blob(['#'.repeat(6 * 1024 * 1024) + 'Итог 7'], { type: 'text/plain' })
    await openResult('log')
    action('doc-close:' + selectedDoc().ref)
    await openResult('log')
  })
  await body.locator('.doc-pages').waitFor()
  const logRef = await page.evaluate(() => selectedDoc().ref)
  await click('doc-text-last:' + logRef)
  await has('Итог 7')
  assert.equal(await page.evaluate(() => selectedDoc().text), undefined)
  console.log(
    engine,
    '· previews, source, table values, safe HTML/SVG, paging, empty and multi-part files, native cleanup',
  )
})
