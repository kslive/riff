import { chromium, webkit } from 'playwright'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'

export async function pilot(name, test, { locale = 'ru-RU' } = {}) {
  const sources = {
    native: await readFile('out/native.html'),
    demo: await readFile('out/demo.html'),
    design: await readFile('out/design.html'),
  }
  const host = createServer((req, res) => {
    res.setHeader('content-type', 'text/html;charset=utf-8')
    res.end(
      req.url.startsWith('/native')
        ? sources.native
        : req.url.startsWith('/design')
          ? sources.design
          : sources.demo,
    )
  })
  host.listen(0, '127.0.0.1')
  await once(host, 'listening')
  const browserType = { chromium, webkit }[name]
  let browser
  try {
    browser = await browserType.launch({
      headless: true,
      executablePath: process.env.COVE_BROWSER_PATH || undefined,
    })
    const errors = []
    const page = await browser.newPage({
      viewport: { width: 1440, height: 920 },
      locale,
      reducedMotion: 'reduce',
    })
    page.on('pageerror', (ex) => errors.push(ex.message))
    const url = 'http://127.0.0.1:' + host.address().port
    let navigation = 0
    const goto = async (hash = '', design = false) => {
      await page.goto(
        url +
          (design === 'native' ? '/native' : design ? '/design' : '/demo') +
          '?test=' +
          ++navigation +
          (hash ? '#' + hash : ''),
      )
      await page.locator('#shell').waitFor()
    }
    const a = (action) => page.locator('[data-a="' + action + '"]:visible').first()
    const click = async (action) => await a(action).click()
    page.setDefaultTimeout(4500)
    try {
      await test({ page, goto, a, click })
      assert.deepEqual(errors, [])
    } catch (e) {
      await page.screenshot({ path: 'out/failed-' + name + '.png' }).catch(() => {})
      console.error(errors.slice(0, 6))
      throw e
    }
  } finally {
    if (browser) await browser.close()
    host.close()
  }
}
