// Client → primary → secondary, real vault and Riff MCP, synthetic accounts.
import assert from 'node:assert/strict'

export async function verifySkills({ page, a, click, mobile = false }) {
  const size = mobile ? 'android' : 'mac'
  const field = (name) => page.locator('[data-skill-field="' + name + '"]')
  const draft = page.locator('#draft')
  const send = async (text, reply) => {
    if (text) await draft.fill(text)
    await click('send')
    await page.locator('.real-thread').getByText(reply, { exact: true }).last().waitFor()
    await page.waitForFunction(() => !current().running && !current().sending)
  }
  async function checkLayout(view) {
    await page.waitForSelector('.skill-content[aria-busy=false]')
    assert.equal(
      await page
        .locator('.preferences-body')
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      true,
    )
    if (process.env.RIFF_SKILLS_SHOTS)
      await page.screenshot({
        path: 'out/skills-' + size + '-' + view + '.png',
      })
  }
  await send('local-check-create', 'Draft created')
  await click('skill-review')
  await field('instruction').waitFor()
  assert.equal(await field('instruction').inputValue(), 'Check legibility at 2 m. <tag> & details')
  assert.equal(await page.locator('.preferences tag').count(), 0)
  assert.equal(await field('scope').inputValue(), 'mac')
  await checkLayout('draft')
  await click('skill-save')
  await page.waitForSelector('.preferences', { state: 'hidden' })
  await draft.fill('/ski')
  await click('command:skill')
  await a('skill-use:poster-proof').waitFor()
  await checkLayout('catalog')
  await click('skill-use:poster-proof')
  assert.equal(await draft.inputValue(), '/skill poster-proof ')
  await send('/skill poster-proof first', 'Rule received')
  await send('local-check-update', 'Review changes')
  await page.locator('[data-a="skill-review"]').last().click()
  await field('instruction').waitFor()
  assert.equal(await field('instruction').inputValue(), 'Check the date first.')
  await page.locator('.skill-editor summary').click()
  assert.match(await page.locator('.skill-editor pre').innerText(), /legibility/)
  await click('skill-save')
  await page.waitForSelector('.preferences', { state: 'hidden' })
  await send('Review concert poster edited', 'Rule received again')
  await draft.fill('keep this draft')
  await page.evaluate(() => action('menu:settings'))
  await click('skill-open')
  await click('skill-toggle:poster-proof')
  await page.waitForSelector('[data-a="skill-toggle:poster-proof"][aria-checked=false]')
  assert.equal(await a('skill-use:poster-proof').count(), 0)
  await click('skill-toggle:poster-proof')
  await a('skill-use:poster-proof').waitFor()
  await click('skill-new')
  await field('name').fill('daily-note')
  await field('description').fill('Write a short summary')
  await field('instruction').fill('Line one\nLine two </textarea><i>text</i>')
  await field('scope').selectOption('project')
  await click('skill-save')
  await a('skill-view:daily-note').waitFor()
  await checkLayout('scopes')
  await click('skill-view:daily-note')
  await field('instruction').waitFor()
  assert.equal(await field('instruction').inputValue(), 'Line one\nLine two </textarea><i>text</i>')
  assert.equal(await field('scope').inputValue(), 'project')
  await field('instruction').fill('Revised')
  await click('skill-save')
  await click('skill-view:daily-note')
  await field('instruction').waitFor()
  assert.equal(await field('instruction').inputValue(), 'Revised')
  await click('skill-confirm')
  await click('skill-delete')
  await a('skill-use:poster-proof').waitFor()
  assert.equal(await a('skill-view:daily-note').count(), 0)
  await click('skill-use:poster-proof')
  assert.equal(await draft.inputValue(), '/skill poster-proof keep this draft')
  console.log(
    'PASS',
    size,
    'draft review, command picker, revision, toggles, scope, escaping, deletion and draft preservation',
  )
}
