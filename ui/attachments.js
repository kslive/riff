// The host and the older clients share a single limit on decoded bytes.
// Keep file handles and pending work out of the peer snapshot and local storage.
const inputBudget = 2200000
const attachmentJobs = new Map()
const readingFiles = (c) => attachmentJobs.has(c?.id)
function attachments(c) {
  const pending = attachmentJobs.get(c.id)
  if (!c.files?.length && !pending) return ''
  const ready = (c.files || []).map((file, i) =>
    act(
      'file-remove:' + i,
      (file.preview ? '<img src="' + esc(file.preview) + '" alt="">' : icon('file-text', 17)) +
        '<span class="grow">' +
        esc(file.name) +
        '</span>' +
        icon('x', 14),
      'draft-file',
      tr('Убрать ') + file.name,
    ),
  )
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
    r.onerror = r.onabort = () => reject(new Error())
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
  if (!kind) return name
  const matches = kind === 'jpeg' ? /\.jpe?g$/i.test(name) : name.toLowerCase().endsWith('.' + kind)
  if (!matches)
    name =
      name.replace(/\.(?:jpe?g|png|webp|heic|heif|avif|bmp|tiff?)$/i, '') +
      '.' +
      (kind === 'jpeg' ? 'jpg' : kind)
  // The host checks a UTF-8 byte limit. Keep the suffix when a provider
  // supplies a long Unicode label or the conversion adds an extension.
  const encoder = new TextEncoder()
  if (encoder.encode(name).length <= 240) return name
  const suffix = name.slice(name.lastIndexOf('.'))
  const bytes = new Uint8Array(240 - suffix.length)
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
    return {
      name: uploadName(file.name, kind),
      size: data.size,
      body: (await readUpload(data)).split(',')[1],
      preview,
      kind,
    }
  } finally {
    image.removeAttribute('src')
    URL.revokeObjectURL(url)
  }
}

// A later selection may need some of the first image's allowance. Original
// multi-megabyte camera files are released as soon as processing is done.
function draftBlob(item) {
  const bytes = Uint8Array.from(atob(item.body), (ch) => ch.charCodeAt(0))
  return new File([bytes], item.name, { type: 'image/' + item.kind })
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
  let room = inputBudget - original.reduce((n, v) => n + (v.kind ? 0 : v.size || 0), 0)
  let error = ''
  const problem = (e, name) =>
    e instanceof RangeError
      ? tr('На один запрос доступно 2,2 МБ')
      : tr('Не удалось прочитать файл «{0}»', name)
  for (const file of selected) {
    if (items.length >= 6) {
      error = tr('До шести файлов за один запрос')
      break
    }
    try {
      const kind = await uploadKind(file)
      if (!kind && file.size > room) throw new RangeError()
      if (!kind) room -= file.size
      items.push({ file, size: file.size, kind })
    } catch (e) {
      error = problem(e, file.name)
    }
  }
  const limits = imageBudgets(
    items.filter((v) => v.kind),
    room,
  )
  const result = []
  for (const item of items) {
    if (!active()) return
    const cap = limits.get(item)
    if (!item.file && (!item.kind || item.size <= cap)) {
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
        result.push(await preparePhoto(item.file || draftBlob(item), item.kind, cap))
      } else {
        const body = (await readUpload(item.file)).split(',')[1]
        result.push({ name: uploadName(name, ''), size: item.size, body })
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
