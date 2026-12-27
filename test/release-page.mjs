// Run after release:art and release:page. No credentials or external requests.
import { strict as assert } from 'node:assert'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, webkit } from 'playwright'
import { marked } from 'marked'

const read = (f) => readFileSync(f, 'utf8')
const headlines = {
  en: 'Coding agents in one workspace.',
  ru: 'Агенты для разработки в одном окне.',
}
const oldDescription = /Orca\s+clone|клон\s+Orca/i
const releases = JSON.parse(read('docs/release/versions.json'))
const github = 'https://github.com/kslive/riff'
const filename = process.env.RIFF_RELEASE_PAGE || 'out/releases/Riff-Releases.html'
const url = pathToFileURL(filename).href
const fileLinks = new Set()
const downloads = (r) => github + '/releases/download/' + (r.tag || 'v' + r.version) + '/'
for (const r of releases) {
  const base = downloads(r)
  for (const name of ['SHA256SUMS', ...Object.values(r.packages).map((p) => p.file)])
    fileLinks.add(base + name)
}
const current = downloads(releases[0])
fileLinks.add(current + 'Riff-Releases.html')
fileLinks.add(current + 'tinyasr-cli-source.tar.gz')

for (const l of ['en', 'ru']) {
  const ext = l === 'ru' ? '.ru' : ''
  for (const stem of [
    'README',
    'CONTRIBUTING',
    'docs/releases',
    'docs/guide',
    'docs/compute',
    'docs/notices',
    'docs/updates',
  ]) {
    const file = stem + ext + '.md'
    const md = read(file)
    const html = marked.parse(md)
    for (const [, href] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (href.startsWith(github + '/releases/download/'))
        assert.ok(fileLinks.has(href), file + ' → ' + href)
      if (!href.startsWith('http') && !href.startsWith('#'))
        assert.ok(existsSync(resolve(dirname(file), href.split('#')[0])), file + ' → ' + href)
    }
    assert.doesNotMatch(md, oldDescription, file)
    if (stem === 'README') {
      assert.match(md, l === 'ru' ? /Запускай агентов на Mac\..*Android\./ : /Run coding agents on your Mac\..*Android\./)
      assert.match(md, /\bRust\b/)
      assert.doesNotMatch(md, /\bOrca\b/i)
      assert.doesNotMatch(md, /\/Users\/|(?:^|\s)\w+@\w+[.]|across your Macs|все маки/i)
      const screenshots = [...md.matchAll(/^!\[([^\]]+)\]\(([^)]+)\)$/gm)]
      const expected = ['hero', 'assistant', 'agents', 'tabs', 'board', 'mobile']
      assert.deepEqual(screenshots.map((m) => m[2]), expected.map((name) => `docs/readme/${name}.${l}.png`))
      for (const [, alt] of screenshots) assert.ok(alt.trim(), file + ' needs descriptive alt text')
    }
    if (stem === 'docs/releases')
      for (const href of fileLinks)
        if (!href.endsWith('.gz')) assert.ok(md.includes(href), file + ' → ' + href)
  }
}
const notes = read('out/releases/notes.md')
assert.match(notes, /hero[.]en[.]png/)
assert.match(notes, /hero[.]ru[.]png/)
assert.match(notes, /assistant[.]en[.]png/)
assert.match(notes, /assistant[.]ru[.]png/)
if (releases[0].build === 42) {
  for (const l of ['en', 'ru']) {
    assert.ok(notes.includes('/docs/release/compute.' + l + '.png'))
    assert.ok(notes.includes('/docs/compute' + (l === 'ru' ? '.ru' : '') + '.md'))
  }
}
assert.match(notes, /MIT/)
assert.doesNotMatch(notes, oldDescription)
for (const headline of Object.values(headlines)) assert.ok(notes.includes(headline))
assert.doesNotMatch(
  notes,
  /private repository|приватному репозиторию|All rights reserved|Все права защищены/i,
)
for (const href of fileLinks) if (href.startsWith(current)) assert.ok(notes.includes(href), href)
console.log('PASS bilingual documentation, package links and release notes')

for (const engine of [chromium, webkit]) {
  const browser = await engine.launch(
    engine === chromium && process.env.COVE_BROWSER_PATH
      ? { executablePath: process.env.COVE_BROWSER_PATH }
      : {},
  )
  try {
    for (const [locale, width] of [
      ['ru-RU', 1360],
      ['en-US', 1100],
      ['ru-RU', 390],
      ['en-US', 320],
    ]) {
      const ctx = await browser.newContext({
        locale,
        viewport: { width, height: 844 },
        reducedMotion: 'reduce',
      })
      const errors = []
      await ctx.route(/^https?:/, (route) => {
        errors.push(route.request().url())
        return route.abort()
      })
      const p = await ctx.newPage()
      p.setDefaultTimeout(5000)
      p.on('pageerror', (err) => errors.push(err.message))
      p.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text())
      })
      await p.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async (value) => {
              if (window.failCopy) throw new Error('test denied')
              window.lastCopied = value
            },
          },
        })
      })
      const el = (s) => p.locator(s)
      await p.goto(url)
      const lang = locale.slice(0, 2)
      assert.equal(await el('html').getAttribute('lang'), lang)
      assert.equal(await el('h1').textContent(), headlines[lang])
      assert.equal(await el('.cta .get').count(), 2)
      const checkWidth = async () => {
        const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
        assert.ok(overflow <= 1, locale + ' ' + width + 'px has ' + overflow + 'px overflow')
      }
      await checkWidth()
      const a = await el('.cta a').evaluateAll((nodes) => nodes.map((el) => el.href))
      assert.deepEqual(
        a,
        ['mac', 'android'].map((k) => current + releases[0].packages[k].file),
      )
      const links = await el('a').evaluateAll((nodes) => nodes.map((el) => el.href))
      for (const href of links) {
        assert.ok(href.startsWith(github + '/') || href.startsWith(url + '#'), href)
        if (href.includes('/releases/download/')) assert.ok(fileLinks.has(href), href)
      }
      for (const l of ['en', 'ru']) {
        await el('[data-lang="' + l + '"]').click()
        await checkWidth()
        const text = await el('body').innerText()
        if (l === 'en') assert.doesNotMatch(text, /[а-яё]/i)
        assert.equal(await el('h1').textContent(), headlines[l])
        assert.doesNotMatch(text, oldDescription)
        assert.equal(await el('figure [data-index]').count(), 6)
        assert.match(text, /MIT/)
        const captions = new Set()
        for (let i = 0; i < 6; i++) {
          await el('figure [data-index="' + i + '"]').click()
          await p.evaluate(() => document.querySelector('#shot').decode())
          captions.add(await el('.caption').innerText())
          await checkWidth()
          assert.equal(
            await p.evaluate(
              ({ l, i }) => {
                const img = document.querySelector('#shot')
                return (
                  img.naturalWidth === 1320 &&
                  img.src === JSON.parse(document.querySelector('#data').textContent).artwork[l][i]
                )
              },
              { l, i },
            ),
            true,
          )
        }
        assert.equal(captions.size, 6)
        await el('.cover').click()
        assert.ok(await el('dialog').isVisible())
        await p.keyboard.press('ArrowRight')
        assert.equal(await el('dialog [data-index="0"]').getAttribute('aria-pressed'), 'true')
        await p.keyboard.press('Escape')
        await el('dialog').waitFor({ state: 'hidden' })
        await el('.assistant-preview').click()
        assert.equal(await el('dialog [data-index="1"]').getAttribute('aria-pressed'), 'true')
        await p.keyboard.press('Escape')
        await el('dialog').waitFor({ state: 'hidden' })
      }
      for (const k of ['android', 'server', 'mac', 'all']) {
        await el('[data-platform="' + k + '"]').click()
        const matching = releases.filter((r) => k === 'all' || r.packages[k])
        assert.deepEqual(
          await el('.release').evaluateAll((els) => els.map((e) => e.dataset.version)),
          matching.map((r) => r.version),
        )
        assert.ok((await el('.release').first().getAttribute('open')) !== null)
      }
      const expected = releases.flatMap((r) => Object.values(r.packages).map((p) => p.sha256))
      assert.deepEqual(await el('.hash code').allTextContents(), expected)
      await el('.hash summary').first().click()
      await el('.copy').first().click()
      assert.equal(await p.evaluate(() => window.lastCopied), expected[0])
      await p.evaluate(() => (window.failCopy = true))
      await el('.copy').first().click()
      assert.equal(await p.evaluate(() => getSelection().toString()), expected[0])
      await checkWidth()
      await el('.release > summary').last().click()
      assert.ok((await el('.release').last().getAttribute('open')) !== null)
      await checkWidth()
      assert.deepEqual(errors, [])
      await ctx.close()
      console.log(
        'PASS',
        engine.name(),
        locale,
        width,
        'gallery, languages, platforms, checksums, clipboard fallback, offline',
      )
    }
  } finally {
    await browser.close()
  }
}
