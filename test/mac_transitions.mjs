// Check the compositor output in addition to the child document's theme.
// Each switch creates or reuses a real opaque sandbox frame.
import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
await pilot(process.argv[2] || 'webkit', async ({ page, goto }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'light' })
  await goto('dark')
  await page.evaluate(() => {
    document.body.classList.add('mac-mode')
    closePanel()
    s.popup = ''
    draw()
    window.earlyPaints = []
    window.framesSeen = 0
    const inspect = () => {
      const f = document.querySelector('#plugslot:not([hidden]) iframe')
      if (f) {
        framesSeen++
        if (f.getAttribute('aria-busy') && getComputedStyle(f).opacity !== '0')
          earlyPaints.push('early')
        if (f.dataset.theme !== (s.dark ? 'dark' : 'light')) earlyPaints.push('theme')
      }
      requestAnimationFrame(inspect)
    }
    requestAnimationFrame(inspect)
  })
  const samples = []
  for (let n = 0; n < 3; n++)
    for (const type of ['tasks', 'progress']) {
      const dark = await page.evaluate((type) => {
        closePanel()
        s.dark = true
        draw()
        action('toggle:' + type)
        const frame = $('#plugslot iframe')
        return { busy: frame.inert, slot: getComputedStyle($('#plugslot')).backgroundColor }
      }, type)
      assert.equal(dark.busy, true)
      assert.equal(dark.slot, 'rgb(0, 0, 0)')
      for (let i = 0; i < 3; i++) {
        const buf = await page.screenshot({ clip: { x: 1090, y: 135, width: 280, height: 420 } })
        const ratio = await page.evaluate(async (png) => {
          const img = new Image()
          img.src = 'data:image/png;base64,' + png
          await img.decode()
          const canvas = document.createElement('canvas')
          canvas.width = img.width
          canvas.height = img.height
          const ctx = canvas.getContext('2d')
          ctx.drawImage(img, 0, 0)
          const pixels = ctx.getImageData(0, 0, img.width, img.height).data
          let white = 0
          for (let i = 0; i < pixels.length; i += 4)
            if (pixels[i] > 230 && pixels[i + 1] > 230 && pixels[i + 2] > 230) white++
          return (white * 4) / pixels.length
        }, buf.toString('base64'))
        samples.push(ratio)
        assert.ok(ratio < 0.24, 'white panel ' + type + ': ' + ratio)
      }
      const ready = async (theme) => {
        await page.waitForSelector('#plugslot iframe[data-theme="' + theme + '"]:not([aria-busy])')
        const frame = page.frameLocator('#plugslot iframe')
        await frame.locator('#app > *').first().waitFor({ state: 'attached' })
        assert.equal(
          await frame.locator('html').evaluate((h) => getComputedStyle(h).colorScheme),
          theme,
        )
      }
      await ready('dark')
      await page.evaluate(() => action('dark'))
      await ready('light')
      await page.evaluate(() => action('dark'))
      await ready('dark')
      await page.evaluate(() => {
        action('close')
        // Reopen the cached frame, then invalidate it before the next iteration.
        action('toggle:' + frameKind)
      })
      await ready('dark')
    }
  await page.evaluate(() => {
    for (let i = 0; i < 10; i++) action('toggle:' + (i % 2 ? 'progress' : 'tasks'))
  })
  await page.waitForSelector('#plugslot iframe:not([aria-busy])')
  const result = await page.evaluate(() => ({ framesSeen, earlyPaints }))
  assert.deepEqual(result.earlyPaints, [])
  assert.ok(result.framesSeen > 6)
  console.log(
    'PASS',
    result.framesSeen,
    'frames observed,',
    samples.length,
    'pixel checks, max white coverage',
    Math.round(Math.max(...samples) * 10000) / 100 + '%',
  )
})
