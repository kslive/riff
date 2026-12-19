import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
await pilot(process.argv[2] || 'webkit', async ({ page, goto, click }) => {
  await goto('')
  await page.evaluate(
    "(()=>{const c=current(), f=profileOf(c); c.model='gpt-6.3-astra';f.capabilities={'gpt-6.3-astra':{efforts:['low','medium','high','xhigh','max','ultra','persistent'],defaultEffort:'medium',fast:true},other:{efforts:['low','high'],fast:false}}; c.effort='persistent';draw();action('menu:models')})()",
  )
  const slider = page.locator('#effort-range')
  assert.equal(await slider.inputValue(), '6')
  await slider.press('Home')
  assert.equal(await slider.getAttribute('aria-valuetext'), 'Низкая')
  await slider.press('End')
  await click('model-fast')
  assert.deepEqual(await page.evaluate(() => turnSettings(current())), {
    effort: 'persistent',
    serviceTier: 'priority',
  })
  await page.evaluate(() => {
    const c = current()
    chooseModel(c, 'other')
    overlay()
  })
  assert.equal(await page.locator('.fast-mode').count(), 0)
  assert.equal(await slider.getAttribute('max'), '1')
  assert.equal(await slider.getAttribute('aria-valuetext'), 'Авто')
  assert.deepEqual(await page.evaluate(() => turnSettings(current())), { effort: '', serviceTier: '' })
  await page.evaluate(() => chooseModel(current(), 'gpt-6.3-astra'))
  assert.deepEqual(await page.evaluate(() => turnSettings(current())), {
    effort: 'persistent', serviceTier: 'priority',
  })
  await page.evaluate(() => {
    const c = current(), f = profileOf(c)
    f.capabilities.batch = { efforts: ['medium', 'high'], defaultEffort: 'high', fast: true,
      serviceTiers: [{ id: 'priority', name: 'Fast' }, { id: 'ultrafast', name: 'Ultrafast' }] }
    f.capabilities['gpt-6.3-astra'].serviceTiers = [{ id: 'priority', name: 'Fast' }]
    chooseModel(c, 'batch')
    overlay()
  })
  const speeds = page.locator('.speed-options button')
  assert.deepEqual(await speeds.allTextContents(), ['Обычная', 'Быстро', 'Ультрабыстро'])
  await click('model-speed:ultrafast')
  assert.equal(await page.evaluate(() => turnSettings(current()).serviceTier), 'ultrafast')
  const change = (name) => page.evaluate((name) => { chooseModel(current(), name); overlay() }, name)
  await change('gpt-6.3-astra')
  assert.equal(await speeds.count(), 2)
  assert.equal(await page.evaluate(() => turnSettings(current()).serviceTier), 'priority')
  await change('batch')
  assert.equal(await page.evaluate(() => turnSettings(current()).serviceTier), 'ultrafast')
  await click('model-speed:default')
  assert.equal(await page.evaluate(() => turnSettings(current()).serviceTier), 'default')
  console.log('PASS model effort, Fast, Ultrafast, explicit Standard and model change')
})
