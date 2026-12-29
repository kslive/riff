// Local echoes stay outside serializable room data. On acknowledgement a
// current host supplies its own references, including on a second device.
const localPhotos = new WeakMap()
const sendingPhotos = new WeakMap()
function rememberPhotos(item, files) {
  if (!files.length) return
  localPhotos.set(item, files.map(({ name, size, preview, width, height }) => ({ name, size, preview, width, height })))
  // Only an in-flight echo may retain the larger vision copies. They must
  // not follow the thumbnails into old-host history or a restored queue.
  if (!files.some((f) => f.preview)) return
  sendingPhotos.set(item, files.map(({ preview, body, kind, reduced }) => ({ preview, body, kind, reduced })))
}
function inheritPhotos(row, item) {
  if (!row.attachments?.length && localPhotos.has(item)) localPhotos.set(row, localPhotos.get(item))
}
function photoButton(c, file, index) {
  const name = esc(file.name)
  let content, ref
  if (file.photo) {
    const key = file.photo.key
    ref = `data-photo="${key}" data-host="${esc(c.hostId)}" data-chat="${esc(c.remote)}" data-independent data-keep="picture-${esc(c.id)}-${key}"`
    content = icon('image', 20)
  } else {
    ref = `data-index="${index}"`
    content = `<img alt="" src="${esc(file.preview)}">`
  }
  return `<button class="chat-photo" type="button" data-a="photo-open" ${ref} title="${name}" aria-label="${name}">${content}</button>`
}
// Before build 68, messages without photos had only a plain-text suffix.
// Narrow, inert styling for a document line in a sent message. Never create
// links, infer a size, or open a path from text.
function legacyFileLine(row, label) {
  if (!row.nonce || row.role !== 'user' || !label.includes('\n')) return
  const names = label.slice(label.lastIndexOf('\n') + 1).split(' · ')
  if (names.length <= 6 && names.every((name) =>
    /^[\p{L}\d_][\p{L}\d_.()+-]{0,192}\.(zip|7z|rar|tar|tgz|gz|pdf|docx?|xlsx?|pptx?|csv|apk|dmg)$/iu.test(name)))
    return names.map((name) => ({ name }))
}
function chatFileCard(file) {
  const name = esc(file.name)
  const ext = /\.([a-z0-9]{1,9})$/i.exec(file.name)?.[1].toUpperCase() || ''
  const archive = /^(ZIP|RAR|7Z|GZ|TGZ|TAR|XZ|BZ2)$/.test(ext)
  const glyph = archive ? 'file-archive' : /^(JS|JSON|CSS|HTML|RS|SWIFT|TS|PY)$/.test(ext) ? 'file-code' : 'file-text'
  const meta = [ext, Number.isSafeInteger(file.size) && file.size >= 0 ? fileSizeLabel(file.size) : ''].filter(Boolean).join(' · ')
  return '<span class="sent-file' + (archive ? ' packed' : '') + '" title="' + name + '">' +
    '<span class="sent-glyph">' + icon(glyph, 21) + '</span><span class="sent-label"><bdi class="photo-file">' +
    name + '</bdi>' + (meta ? '<small>' + esc(meta) + '</small>' : '') + '</span></span>'
}
function photoGroup(c, row, label) {
  const local = localPhotos.get(row)
  const entries = local || (row.attachments?.length ? row.attachments : legacyFileLine(row, label))
  if (!Array.isArray(entries) || !entries.length || entries.length > 6) return
  // Keep the legacy text intact unless the host associated these exact files
  // with the message. An old filename or a pasted path is never a picture.
  const suffix = entries.map((f) => f.name).join(' · ')
  if (label !== suffix && !label.endsWith('\n' + suffix)) return
  const caption = label === suffix ? '' : label.slice(0, -suffix.length - 1)
  const files = [],
    pictures = []
  for (const [index, file] of entries.entries()) {
    if (local ? file.preview : /^[a-f0-9]{32}$/.test(file.photo?.key))
      pictures.push(photoButton(c, file, index))
    else files.push(file)
  }
  if (!pictures.length) return { html: '', caption, files }
  const first = entries.find((f) => local ? f.preview : f.photo)
  const { width, height } = local ? first : first.photo
  const ratio = Math.min(2.4, Math.max(0.5, width / height || 1))
  const style = pictures.length === 1 ? ` style="--ratio:${ratio};--picture-width:${Math.min(320, Math.round(252 * ratio))}px"` : ''
  const layout = pictures.length === 3 && ratio > 1 ? ' wide-first' : ''
  const html = `<div class="message-photos photos-${pictures.length}${layout}"${style}>${pictures.join('')}</div>`
  return { html, caption, files }
}
function userContent(c, row, label) {
  const group = photoGroup(c, row, label)
  const quote = messageQuote(row.replyTo)
  if (!group) return quote + esc(label)
  const files = group.files.map(chatFileCard).join('')
  const caption = group.caption ? `<div class="photo-caption">${esc(group.caption)}</div>` : ''
  return quote + group.html + files + caption
}

async function fetchPhoto({ host, chat, photo }, full) {
  const p = macs().find((m) => m.host === host)
  if (!p || !s.live) throw Error()
  const { jpeg } = await rpc(p, { type: 'chat', id: chat, photo, full })
  if (typeof jpeg !== 'string' || jpeg.length > 720000 || !jpeg.startsWith('/9j/')) throw Error()
  return 'data:image/jpeg;base64,' + jpeg
}

// Bound background transfers even if a large archive is being scrolled.
const photoSlots = new Set(),
  photoRequests = new Set(),
  photoThumbs = new Map()
let photoObserver, photoTransfers = 0, photoRoom
async function loadThumb(button) {
  const { photo } = button.dataset
  try {
    const source = photoThumbs.get(photo) || await fetchPhoto(button.dataset, false)
    if (!button.isConnected || button.dataset.photo !== photo) return
    const img = new Image()
    img.alt = ''
    img.src = source
    await img.decode()
    if (!button.isConnected || button.dataset.photo !== photo) return
    button.replaceChildren(img)
    photoThumbs.set(photo, source)
    if (photoThumbs.size > 48) photoThumbs.delete(photoThumbs.keys().next().value)
  } catch {
    if (button.isConnected && button.dataset.photo === photo)
      button.innerHTML = icon('image', 18) + `<span>${esc(button.title)}</span>`
  }
}
function nextThumb() {
  while (photoTransfers < 3 && photoRequests.size) {
    const [button] = photoRequests
    photoRequests.delete(button)
    if (!button.isConnected) continue
    photoObserver.unobserve(button)
    photoTransfers++
    loadThumb(button).finally(() => {
      photoTransfers--
      nextThumb()
    })
  }
}
function syncPhotos() {
  if (photoRoom !== s.id) {
    photoRoom = s.id
    photoThumbs.clear()
  }
  for (const slot of photoSlots) {
    if (slot.isConnected) continue
    photoObserver.unobserve(slot)
    photoRequests.delete(slot)
    photoSlots.delete(slot)
  }
  for (const slot of $$('.chat-photo[data-photo]')) {
    if (photoSlots.has(slot)) continue
    photoObserver ??= new IntersectionObserver((entries) => {
      for (const row of entries) {
        if (row.isIntersecting) photoRequests.add(row.target)
        else photoRequests.delete(row.target)
      }
      nextThumb()
    }, { rootMargin: '240px 0px' })
    photoSlots.add(slot)
    photoObserver.observe(slot)
  }
}

function openPhoto(button) {
  const group = button.closest('.message-photos,.draft-files')
  if (!group) return
  const items = [...group.querySelectorAll('.chat-photo')]
  const echo = group.closest('.outgoing')?.dataset.keep
  const room = current()
  const files = echo
    ? sendingPhotos.get(room?.outgoing?.find((row) => 'sending-' + row.nonce === echo))
    : group.matches('.draft-files') ? room?.files : null
  let index = items.indexOf(button)
  const many = items.length > 1
  const viewer = document.createElement('dialog')
  viewer.className = 'photo-viewer'
  viewer.setAttribute('aria-label', tr("Фото"))
  const control = (op, glyph, title) =>
    `<button type="button" data-photo-op="${op}" aria-label="${esc(title)}" title="${esc(title)}">${icon(glyph, 20)}</button>`
  viewer.innerHTML = `<header><span class="grow" aria-live="polite"></span>${control('close', 'x', tr("Закрыть"))}</header>
    <div class="photo-stage"><img alt=""><span role="status"></span></div>
    ${many ? `<footer>${control('prev', 'chevron-left', tr("Предыдущее фото"))}<span></span>${control('next', 'chevron-right', tr("Следующее фото"))}</footer>` : ''}`
  const stage = viewer.querySelector('.photo-stage')
  const image = stage.querySelector('img')
  const status = stage.querySelector('span')
  let version = 0
  async function show(step) {
    const request = ++version
    index = (index + step + items.length) % items.length
    const item = items[index]
    viewer.querySelector('header span').textContent = image.alt = item.title
    if (many) viewer.querySelector('footer span').textContent = `${index + 1} / ${items.length}`
    stage.classList.remove('zoomed')
    image.title = tr("Увеличить фото")
    image.removeAttribute('src')
    status.innerHTML = icon('loader-circle', 24)
    const thumb = item.querySelector('img')?.src
    if (thumb) image.src = thumb
    try {
      if (item.dataset.photo) {
        const src = await fetchPhoto(item.dataset, true)
        if (request !== version || !viewer.open) return
        image.src = src
      } else if (files) {
        const file = files[item.dataset.index]
        if (file?.preview === thumb && file.body)
          image.src = `data:image/${file.reduced ? 'jpeg' : file.kind};base64,${file.body}`
      }
      await image.decode()
      if (request === version) status.textContent = ''
    } catch {
      if (request !== version || !viewer.open) return
      if (thumb) image.src = thumb
      status.textContent = tr("Не удалось загрузить фото")
    }
  }
  viewer.onclick = (e) => {
    const op = e.target.closest('[data-photo-op]')?.dataset.photoOp
    if (op === 'prev' || op === 'next') return show(op === 'prev' ? -1 : 1)
    if (e.target === image) {
      const bounds = image.getBoundingClientRect()
      const x = (e.clientX - bounds.left) / bounds.width
      const y = (e.clientY - bounds.top) / bounds.height
      stage.style.setProperty('--zoom-width', Math.max(image.naturalWidth, bounds.width * 2) + 'px')
      const zoomed = stage.classList.toggle('zoomed')
      image.title = zoomed ? tr("Уместить целиком") : tr("Увеличить фото")
      stage.scrollLeft = x * image.width - stage.clientWidth / 2
      stage.scrollTop = y * image.height - stage.clientHeight / 2
    } else if (op === 'close' || e.target === stage || e.target === viewer) viewer.close()
  }
  viewer.onkeydown = (e) => {
    e.stopPropagation()
    if (e.key === 'Escape') viewer.close()
    else if (many && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault()
      show(e.key === 'ArrowLeft' ? -1 : 1)
    }
  }
  viewer.onclose = () => {
    version++
    image.removeAttribute('src')
    viewer.remove()
  }
  document.body.append(viewer)
  viewer.showModal()
  show(0)
}
