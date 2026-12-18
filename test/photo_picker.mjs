import assert from 'node:assert/strict'

// The live harness runs the real clients, an encrypted two-Mac route and a
// provider fixture that verifies every --image path and reads the actual bytes.
export async function verifyPhotos({ page, click, mobile = false }) {
  const pick = async (files, gallery = true) => {
    const opening = page.waitForEvent('filechooser')
    await click('file-choose')
    if (mobile) await click(gallery ? 'file-gallery' : 'file-open')
    const chooser = await opening
    assert(chooser.isMultiple())
    assert(await chooser.element().evaluate((el) => el.isConnected && !el.closest('#shell')))
    // Both clients poll while a native dialog is open.
    await page.evaluate(async () => {
      await refreshOne(peer())
      draw()
    })
    await chooser.setFiles(files)
  }
  const finished = () =>
    page.waitForFunction(() => !readingFiles(current()) && !$('#chat-file-picker'))
  const source = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 700
    c.height = 420
    const g = c.getContext('2d')
    g.fillStyle = '#224b95'
    g.fillRect(0, 0, c.width, c.height)
    g.fillStyle = '#fff'
    g.font = '58px sans-serif'
    g.fillText('Riff', 140, 230)
    return c.toDataURL('image/jpeg', 0.88).split(',')[1]
  })
  const sample = Buffer.from(source, 'base64')
  const small = { name: 'Фото 1.JPG', mimeType: 'image/jpeg', buffer: sample }
  const large = {
    ...small,
    name: 'Camera.jpg',
    buffer: Buffer.concat([sample, Buffer.alloc(2500000)]),
  }
  const draft = page.locator('#draft')
  await draft.fill('with-photos')
  await pick([])
  await finished()
  assert.equal(await draft.inputValue(), 'with-photos')
  assert.equal(await page.locator('.draft-file').count(), 0)
  assert(
    await page.evaluate(() => {
      const name = uploadName('Фото 📷'.repeat(60) + '.HEIC', 'jpeg')
      return (
        new TextEncoder().encode(name).length <= 240 && name.endsWith('.jpg') && !name.includes('�')
      )
    }),
  )
  await page.evaluate(() => {
    const read = readUpload
    readUpload = async (file) => {
      readUpload = read
      await new Promise((ok) => {
        window.completeRead = ok
      })
      return read(file)
    }
  })
  await pick([small, large])
  await page.waitForFunction(() => !!window.completeRead)
  assert(await page.locator('.draft-reading').isVisible())
  assert(await page.locator('.composer [data-a="send"]').isDisabled())
  await draft.press('Enter')
  assert.equal(await draft.inputValue(), 'with-photos')
  await page.evaluate(() => {
    switchChat(chats().find((c) => c.remote === 'chat-main').id)
    draw()
    window.completeRead()
  })
  await page.waitForFunction(() => current()?.remote === 'chat-main' && !$('#chat-file-picker'))
  assert.equal(await page.locator('.draft-file').count(), 0)
  await page.evaluate(() => {
    switchChat(chats().find((c) => c.remote === 'chat-shared').id)
    draw()
  })
  await page.waitForFunction(() => current()?.remote === 'chat-shared' && !readingFiles(current()))
  assert.equal(await page.locator('.draft-file img').count(), 2)
  assert.equal(await draft.inputValue(), 'with-photos')
  await pick([{ ...small, name: 'Camera', mimeType: 'application/octet-stream' }], false)
  await finished()
  assert.equal(await page.locator('.draft-file img').count(), 3)
  const info = await page.evaluate(() => {
    const files = current().files
    return [
      files[0].body,
      files[1].size,
      files[2].name,
      files.map((v) => v.inlineSize === atob(v.body).length),
    ]
  })
  assert.equal(info[0], source)
  assert.equal(info[1], large.buffer.length)
  assert.equal(info[2], 'Camera.jpg')
  assert.deepEqual(info[3], [true, true, true])
  await click('send')
  await page.locator('.real-thread').getByText('ok-with-photos', { exact: true }).waitFor()
  assert.equal(await page.locator('.draft-file').count(), 0)
  assert.equal(await draft.inputValue(), '')
  await pick([{ ...small, buffer: Buffer.from('not an image') }, small])
  await finished()
  assert.equal(await page.locator('.draft-file img').count(), 1)
  assert.match(await page.locator('#toast').innerText(), /Не удалось|Couldn’t/)
  await click('file-remove:0')
  await page.evaluate((data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
    const transfer = new DataTransfer()
    transfer.items.add(new File([bytes], 'paste.png', { type: 'image/png' }))
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: transfer })
    $('#draft').dispatchEvent(event)
  }, source)
  await finished()
  assert.equal(await page.locator('.draft-file img').count(), 1)
  assert.equal(await page.evaluate(() => current().files[0].name), 'paste.jpg')
  await click('file-remove:0')
  await pick([small])
  await finished()
  assert.equal(await page.locator('.draft-file img').count(), 1)
  assert.equal(await page.locator('.composer [data-a="send"]').isEnabled(), true)
  await click('file-remove:0')
  await page.evaluate(async (data) => {
    const jpeg = new Uint8Array([...atob(data)].map((s) => s.charCodeAt(0)))
    const inputs = Array.from(
      { length: 7 },
      (_, i) =>
        new File([jpeg, new Uint8Array(570000)], 'photo-' + i + '.jpg', { type: 'image/jpeg' }),
    )
    await attachFiles(current(), inputs.slice(0, 3))
    await attachFiles(current(), inputs.slice(3))
  }, source)
  assert.equal(await page.locator('.draft-file img').count(), 6)
  assert(
    await page.evaluate(() => current().files.reduce((n, f) => n + f.inlineSize, 0) <= 2200000),
  )
  assert(await page.evaluate(() => current().files.reduce((n, f) => n + f.size, 0) > 3400000))
  console.log(
    mobile ? 'Android' : 'Mac',
    '· picker, resize, busy state, six files, encrypted photo delivery',
  )
  if (!process.env.RIFF_LARGE_CHECK) return
  for (let n = 0; n < 6; n++) await click('file-remove:0')
  await draft.fill('with-large')
  await page.evaluate(async () => {
    const blocks = Array.from({ length: 100 }, (_, i) => new Uint8Array(1024 * 1024).fill(i))
    await attachFiles(current(), [new File(blocks, '100 MiB.bin')])
    await attachFiles(current(), [new File(['!'], 'too-much.txt')])
  })
  assert.match(await page.locator('#toast').innerText(), /100/)
  assert.equal(await page.locator('.draft-file').count(), 1)
  assert(
    await page.evaluate(() => current().files[0].size === 104857600 && !current().files[0].body),
  )
  await click('send')
  await page.locator('.draft-upload').waitFor()
  await click('file-cancel')
  await page.waitForFunction(() => !current().submitting && !attachmentTransfers.size)
  assert.equal(await draft.inputValue(), 'with-large')
  assert.equal(await page.locator('.draft-file').count(), 1)
  await click('send')
  await page.waitForFunction(
    () => document.querySelector('.draft-upload progress')?.value > 0,
    null,
    { timeout: 30000 },
  )
  await page
    .locator('.real-thread')
    .getByText('ok-with-large', { exact: true })
    .waitFor({ timeout: 240000 })
  assert.equal(await page.locator('.draft-file, .draft-upload').count(), 0)
  assert.equal(await draft.inputValue(), '')
  console.log(
    mobile ? 'Android' : 'Mac',
    '· 100 MiB exact data through paired Macs, limit +1, cancel and retry',
  )
}
