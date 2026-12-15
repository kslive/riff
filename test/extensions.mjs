import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
const engine = process.argv[2] || 'chromium'
await pilot(engine, async ({ page, goto }) => {
  const external = []
  page.on('request', (req) => {
    if (req.url().startsWith('https:')) external.push(req.url())
  })
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text().slice(0, 200))
  })
  await goto()
  const script = `
  if(typeof document!=='undefined'||typeof window!=='undefined'||typeof CoveAndroid!=='undefined') throw Error('not in a worker')
  let n=0
  Riff.onState((state,theme)=>{
      n=state?.counter||0
      Riff.render('<h2>'+theme+' '+n+'</h2><button data-action="up">Увеличить</button><input type="file"><a href="https://invalid.invalid/">fake</a><script>1</'+'script>')
  })
  Riff.onAction(name=>{if(name==='up')Riff.save({counter:n+1})})
  `
  await page.evaluate((script) => {
    const p = activeMac()
    p.samplePlugins = [
      {
        id: 'custom-qa',
        title: 'Пример',
        rows: [],
        interactive: true,
        version: 1,
        example: { view: { script }, version: 1, state: { revision: 0, value: null } },
      },
    ]
    s.panel = 'ext.custom-qa'
    s.dark = false
    draw()
  }, script)
  const frame = page.frameLocator('#plugslot iframe')
  await frame.getByText('light 0', { exact: true }).waitFor()
  assert.equal(await frame.locator('a,input[type=file],main script').count(), 0)
  await frame.getByText('Увеличить').click()
  await frame.getByText('light 1', { exact: true }).waitFor()
  await page.evaluate(() => {
    s.dark = true
    draw()
  })
  await frame.getByText('dark 1', { exact: true }).waitFor()
  await page.evaluate(() => {
    const v = activeMac().samplePlugins[0]
    v.version = 2
    v.example.version = 2
    // A saved panel from an earlier release uses the original global.
    v.example.view = { script: 'Cove.onState((s)=>Cove.render("<h2>Версия 2 · "+s.counter+"</h2>"))' }
    draw()
  })
  await frame.getByText('Версия 2 · 1', { exact: true }).waitFor()
  await frame
    .locator('h2')
    .evaluate(() => parent.postMessage({ covePanel: 1, op: 'open', id: 'unknown' }, '*'))
  assert.equal(await page.evaluate(() => s.panel), 'ext.custom-qa')
  await page.evaluate(() => {
    s.panel = 'progress'
    draw()
  })
  await frame.getByText('Результаты', { exact: false }).first().waitFor()
  assert.deepEqual(external, [])
  console.log(
    engine,
    '· sandbox worker, renderer filtering, shared state, live version change, Progress restoration',
  )
})
