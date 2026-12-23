// Only small turns travel inside a single RPC. Keep large files as Blobs in
// the originating draft, never as a base64 string in WebView or local storage.
const inputBudget = 100 * 1024 * 1024
const inlineBudget = 2200000
const attachmentJobs = new Map()
const attachmentTransfers = new Map()
const readingFiles = (c) => attachmentJobs.has(c?.id)
function attachments(c) {
  const transfer = attachmentTransfers.get(c.id)
  if (transfer) {
    const label = transfer.cancelled ? tr('Отмена') : transfer.name
    return `<div class="draft-upload">
      <div class="grow"><div><span>${esc(label)}</span><b>${transfer.percent}%</b></div>
      <progress aria-label="${esc(tr('Отправка вложений'))}" max="100" value="${transfer.percent}"></progress></div>
      ${transfer.sent ? '' : btn('file-cancel', 'x', tr('Отменить отправку вложений'), '', 16)}
    </div>`
  }
  const pending = attachmentJobs.get(c.id)
  if (!c.files?.length && !pending) return ''
  const ready = (c.files || []).map((file, i) => {
    if (file.preview)
      return `<span class="draft-file draft-photo">${photoButton(c, file, i)}${btn('file-remove:' + i, 'x', tr('Убрать ') + file.name, 'photo-remove', 14)}</span>`
    return act(
      'file-remove:' + i,
      icon('file-text', 17) +
        '<span class="grow">' +
        esc(file.name) +
        '</span>' +
        (file.size ? '<small>' + esc(fileSizeLabel(file.size)) + '</small>' : '') +
        icon('x', 14),
      'draft-file',
      tr('Убрать ') + file.name,
    )
  })
  if (pending)
    ready.push(
      '<span class="draft-file draft-reading" role="status">' +
        icon('loader-circle', 16) +
        '<span class="grow">' +
        esc(tr('Подготовка · {0}', pending.name)) +
        '</span></span>',
    )
  return '<div class="draft-files">' + ready.join('') + '</div>'
}

function readUpload(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result)
    r.onerror = r.onabort = () => reject(new Error(tr('Не удалось передать вложение')))
    r.readAsDataURL(blob)
  })
}

// Android providers can omit a suffix or a MIME type. Recognize actual bytes,
// including a PNG renamed to JPEG. Never insert an arbitrary MIME in the DOM.
async function uploadKind(file) {
  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer())
  const head = String.fromCharCode(...bytes)
  if (head.startsWith('\xff\xd8\xff')) return 'jpeg'
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'png'
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'webp'
  if (/^....ftyp(hei[cfmx]|mif1|msf1|avi[fs])/.test(head)) return 'convert'
  if (
    /^image\/(heic|heif|avif|bmp|tiff)$/i.test(file.type) ||
    /\.(heic|heif|avif|bmp|tiff?)$/i.test(file.name)
  )
    return 'convert'
  if (/^image\/(jpeg|png|webp)$/i.test(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name))
    throw new Error()
  return ''
}

function uploadName(name, kind) {
  name = name.replace(/[\x00-\x1f\x7f-\x9f/\\]/g, '_').replace(/^\.+/, '') || 'image'
  const matches = kind === 'jpeg' ? /\.jpe?g$/i.test(name) : name.toLowerCase().endsWith('.' + kind)
  if (kind && !matches)
    name =
      name.replace(/\.(?:jpe?g|png|webp|heic|heif|avif|bmp|tiff?)$/i, '') +
      '.' +
      (kind === 'jpeg' ? 'jpg' : kind)
  // The host checks a UTF-8 byte limit. Keep the suffix when a provider
  // supplies a long Unicode label or the conversion adds an extension.
  const encoder = new TextEncoder()
  if (encoder.encode(name).length <= 240) return name
  const suffix = name.match(/\.[a-z0-9]{1,16}$/i)?.[0] || ''
  const bytes = new Uint8Array(240 - encoder.encode(suffix).length)
  const { read } = encoder.encodeInto(name, bytes)
  return name.slice(0, read) + suffix
}

function drawPhoto(source, side) {
  const canvas = document.createElement('canvas')
  const scale = Math.min(1, side / Math.max(source.width, source.height))
  canvas.width = Math.max(1, Math.round(source.width * scale))
  canvas.height = Math.max(1, Math.round(source.height * scale))
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}

async function preparePhoto(file, kind, budget) {
  const originalKind = kind
  const url = URL.createObjectURL(file)
  const image = new Image()
  try {
    image.src = url
    await image.decode()
    if (!image.width || !image.height) throw new Error()
    const preview = drawPhoto(image, 128).toDataURL('image/jpeg', 0.82)
    let data = file
    if (kind === 'convert' || file.size > budget) {
      kind = 'jpeg'
      let side = Math.min(2560, Math.max(image.width, image.height))
      for (let pass = 0; pass < 6; pass++) {
        const canvas = drawPhoto(image, side)
        const next = await new Promise((resolve) =>
          canvas.toBlob(resolve, 'image/jpeg', pass === 0 ? 0.9 : 0.83),
        )
        canvas.width = canvas.height = 0
        if (!next?.size) throw new Error()
        data = next
        if (next.size <= budget) break
        side = Math.max(1, Math.floor(side * Math.min(0.84, 0.92 * Math.sqrt(budget / next.size))))
      }
    }
    if (data.size > budget) throw new RangeError()
    // Keep an original JPEG/PNG/WebP for the agent to work on. Only the
    // inline vision copy needs to fit the model's small JSON envelope.
    const convert = originalKind === 'convert'
    const blob = convert ? new File([data], uploadName(file.name, kind), { type: data.type }) : file
    return {
      name: uploadName(file.name, convert ? kind : originalKind),
      size: blob.size,
      blob,
      reduced: blob !== data,
      inlineSize: data.size,
      body: (await readUpload(data)).split(',')[1],
      preview,
      width: image.width,
      height: image.height,
      kind: convert ? kind : originalKind,
    }
  } finally {
    image.removeAttribute('src')
    URL.revokeObjectURL(url)
  }
}

function imageBudgets(images, available) {
  const caps = new Map()
  // Keep small images unchanged, then share remaining space between large ones.
  const rest = [...images].sort((a, b) => a.size - b.size)
  for (const [i, item] of rest.entries()) {
    const fair = Math.floor(available / (rest.length - i))
    const cap = item.kind === 'convert' ? fair : Math.min(item.size, fair)
    caps.set(item, cap)
    available -= cap
  }
  return caps
}

async function prepareBatch(id, selected, status) {
  const active = () => chats().find((m) => m.id === id)
  const chat = active()
  if (!chat) return
  const original = [...(chat.files || [])]
  const items = [...original]
  let room = inputBudget - original.reduce((n, v) => n + (v.size || 0), 0)
  let error = ''
  const problem = (e, name) =>
    e instanceof RangeError
      ? tr('До 100 МБ вложений на сообщение')
      : tr('Не удалось прочитать файл «{0}»', name)
  for (const file of selected) {
    if (items.length >= 6) {
      error = tr('До шести файлов за один запрос')
      break
    }
    try {
      if (file.size > room) throw new RangeError()
      const kind = await uploadKind(file)
      room -= file.size
      items.push({ file, size: file.size, kind })
    } catch (e) {
      error = problem(e, file.name)
    }
  }
  const limits = imageBudgets(
    items.filter((v) => v.kind),
    inlineBudget,
  )
  const result = []
  for (const item of items) {
    if (!active()) return
    const cap = limits.get(item)
    if (!item.file && (!item.kind || item.inlineSize <= cap)) {
      result.push(item)
      continue
    }
    const name = item.file?.name || item.name
    if (status.name !== name) {
      status.name = name
      const line = current()?.id === id && $('.draft-reading .grow')
      if (line) line.textContent = tr('Подготовка · {0}', name)
    }
    try {
      if (item.kind) {
        if (!cap) throw new RangeError()
        const image = await preparePhoto(item.file || item.blob, item.kind, cap)
        if (image.size > item.size + room) throw new RangeError()
        room += item.size - image.size
        result.push(image)
      } else {
        result.push({ name: uploadName(name, ''), size: item.size, blob: item.file })
      }
    } catch (e) {
      error = problem(e, name)
      if (!item.file) return error
    }
  }
  const target = active()
  if (target && result.length > original.length) {
    // A snapshot can replace the chat object. Never resurrect files removed
    // or sent during the read, or overwrite a different room's draft.
    const retained = target.files || []
    target.files = result.filter((_, i) => i >= original.length || retained.includes(original[i]))
  }
  return error
}

async function attachFiles(c, files) {
  if (!c || !files?.length) return
  const id = c.id
  const prior = attachmentJobs.get(id)
  if (prior) {
    prior.batches.push(files)
    return prior.done
  }
  const job = { batches: [files], name: files[0].name }
  attachmentJobs.set(id, job)
  if (current()?.id === id) draw()
  job.done = (async () => {
    let error = ''
    try {
      while (job.batches.length) error = (await prepareBatch(id, job.batches.shift(), job)) || error
    } catch {
      error = tr('Не удалось прочитать файл «{0}»', job.name)
    } finally {
      attachmentJobs.delete(id)
      if (current()?.id === id && !s.assistant) {
        draw()
        if (!s.popup && !android()) $('#draft')?.focus({ preventScroll: true })
      }
      if (error) toast(error)
    }
  })()
  return job.done
}

// Send one bounded frame at a time so Android and WebKit never have to
// serialize an entire large attachment or keep a queue of base64 copies.
async function sendDraftFiles(p, c, files, request) {
  const local = files.filter((f) => !f.path)
  const total = local.reduce((n, f) => n + f.size, 0)
  const send = () => sendWithChoice(p, choiceRow(p, request.id), c, request)
  const old = tr('Для больших файлов обнови Riff на основном Маке и на Маке с этим чатом')
  if (total > inputBudget) throw Error(tr('До 100 МБ вложений на сообщение'))
  if (total <= inlineBudget) {
    request.files = []
    // Text, workspace paths and prepared photos are ready to dispatch immediately.
    for (const { name, path, body, blob, reduced } of files) {
      if (path) request.files.push({ name, path })
      else {
        const content = body && !reduced ? body : (await readUpload(blob)).split(',')[1]
        request.files.push({ name, body: content })
      }
    }
    return send()
  }
  if (!(p.snapshot?.attachmentLimit >= total)) throw Error(old)
  const transfer = { name: local[0].name, percent: 0 }
  attachmentTransfers.set(c.id, transfer)
  const redraw = () => {
    if (current()?.id === c.id && !s.assistant) draw()
  }
  const check = () => {
    if (transfer.cancelled || !chats().some((m) => m.id === c.id))
      throw new DOMException('Cancelled', 'AbortError')
    if (!ls.peers.includes(p) || p.offline) throw Error(tr('Мак не в сети'))
  }
  let upload
  let accepted = false
  try {
    redraw()
    const begin = await rpc(p, {
      type: 'upload_begin',
      id: request.id,
      nonce: request.nonce,
      files: local.map(({ name, size }) => ({ name, size })),
    })
    upload = begin.upload
    const part = begin.chunkSize
    if (!upload || !Number.isSafeInteger(part) || part <= 0 || part > 1024 * 1024)
      throw Error(tr('Не удалось передать вложение'))
    let sent = 0
    for (const [index, file] of local.entries()) {
      transfer.name = file.name
      for (let offset = 0; offset < file.size;) {
        check()
        const chunk = file.blob.slice(offset, offset + part)
        if (!chunk.size) throw Error(tr('Не удалось прочитать файл «{0}»', file.name))
        const body = (await readUpload(chunk)).split(',')[1]
        check()
        const ack = await rpc(p, { type: 'upload_chunk', upload, index, offset, body })
        offset += chunk.size
        if (ack.offset !== offset) throw Error(tr('Не удалось передать вложение'))
        sent += chunk.size
        transfer.percent = Math.floor((100 * sent) / total)
        const bar = current()?.id === c.id && $('.draft-upload')
        if (bar && !transfer.cancelled) {
          bar.querySelector('span').textContent = file.name
          bar.querySelector('b').textContent = transfer.percent + '%'
          bar.querySelector('progress').value = transfer.percent
        }
      }
    }
    check()
    transfer.sent = true
    redraw()
    request.upload = upload
    request.files = files.map(({ name, path, reduced, body }) => ({
      name,
      path,
      view: reduced ? body : undefined,
    }))
    await send()
    accepted = true
  } catch (e) {
    if (['operation unavailable', 'operation unavailable through primary'].includes(e.cause))
      throw Error(old)
    throw e
  } finally {
    attachmentTransfers.delete(c.id)
    if (upload && !accepted) rpc(p, { type: 'upload_cancel', upload }).catch(() => {})
    if (!accepted) redraw()
  }
}

function chooseFiles(c, photos) {
  // Keep the input alive outside the reconciled shell until the native dialog
  // closes. WebKit and Android may replace the active room during that time.
  $('#chat-file-picker')?.remove()
  const picker = document.createElement('input')
  picker.id = 'chat-file-picker'
  picker.type = 'file'
  picker.hidden = true
  picker.multiple = true
  if (photos) picker.accept = 'image/*'
  picker.oncancel = () => picker.remove()
  picker.onchange = async () => {
    try {
      const files = Array.from(picker.files || [])
      if (files.length) await attachFiles(c, files)
    } finally {
      picker.remove()
    }
  }
  document.body.append(picker)
  picker.click()
}
