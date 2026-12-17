// Read archive metadata and a bounded subset of document content, never extract files.
// XML text is always inserted as text. External relationships, macros and scripts are ignored.
const archiveTypes = new Set(['zip', 'tar', 'gz', 'apk', 'xlsx', 'docx', 'pptx', 'pages', 'numbers'])
async function boundedInflate(blob, format, limit) {
  const stream = blob.stream().pipeThrough(new DecompressionStream(format))
  const reader = stream.getReader(),
    blocks = []
  let total = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > limit) throw Error(tr("Слишком большой документ"))
      blocks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  return new Blob(blocks)
}
async function archiveIndex(blob) {
  const tail = new DataView(await blob.slice(Math.max(blob.size - 65557, 0)).arrayBuffer())
  let end = tail.byteLength - 22
  while (
    end >= 0 &&
    (tail.getUint32(end, true) !== 0x06054b50 ||
      end + 22 + tail.getUint16(end + 20, true) !== tail.byteLength)
  )
    end--
  if (end < 0) throw Error()
  const count = tail.getUint16(end + 10, true),
    length = tail.getUint32(end + 12, true),
    offset = tail.getUint32(end + 16, true)
  if (offset + length > blob.size || count > 12000 || length > 4 * 1024 * 1024) throw Error()
  const bytes = await blob.slice(offset, offset + length).arrayBuffer()
  const entries = new Map(),
    table = new DataView(bytes),
    text = new TextDecoder()
  let pos = 0,
    remaining = 6 * 1024 * 1024
  for (let i = 0; i < count; i++) {
    if (table.getUint32(pos, true) !== 0x02014b50) throw Error()
    const size = table.getUint32(pos + 24, true),
      packed = table.getUint32(pos + 20, true),
      method = table.getUint16(pos + 10, true)
    const flags = table.getUint16(pos + 8, true),
      start = table.getUint32(pos + 42, true),
      len = table.getUint16(pos + 28, true)
    const path = text.decode(new Uint8Array(bytes, pos + 46, len))
    pos += 46 + len + table.getUint16(pos + 30, true) + table.getUint16(pos + 32, true)
    if (pos > length || path.length > 2048 || start + 30 > offset) throw Error()
    if (!path.endsWith('/')) entries.set(path, { size, packed, start, method, flags })
  }
  async function read(path) {
    const entry = entries.get(path)
    if (!entry) throw Error()
    const { size, packed, start, method, flags } = entry
    if (flags & 1 || size > remaining || packed > 6 * 1024 * 1024 || ![0, 8].includes(method))
      throw Error()
    remaining -= size
    const header = new DataView(await blob.slice(start, start + 30).arrayBuffer())
    const body = start + 30 + header.getUint16(26, true) + header.getUint16(28, true)
    if (header.getUint32(0, true) !== 0x04034b50 || body + packed > offset) throw Error()
    const part = blob.slice(body, body + packed)
    const result = method === 8 ? await boundedInflate(part, 'deflate-raw', size) : part
    if (result.size !== size) throw Error()
    return result
  }
  async function xml(path) {
    const markup = await (await read(path)).text()
    if (/<!DOCTYPE|<!ENTITY/i.test(markup) || !markup.trimStart().startsWith('<')) throw Error()
    const xml = new DOMParser().parseFromString(markup, 'application/xml')
    if (xml.querySelector('parsererror')) throw Error()
    return xml
  }
  return { entries, read, xml }
}
const tagNodes = (el, name) => Array.from(el.getElementsByTagNameNS('*', name))
const documentText = (el) =>
  tagNodes(el, 't')
    .map((node) => node.textContent)
    .join('')
async function officePreview(z, ext, container) {
  const heading = (name, element = 'h3') => {
    const text = document.createElement(element)
    text.textContent = name
    container.append(text)
  }
  if (ext === 'xlsx') {
    const wb = await z.xml('xl/workbook.xml')
    const rels = await z.xml('xl/_rels/workbook.xml.rels')
    const links = new Map(
      tagNodes(rels, 'Relationship').map((el) => [el.getAttribute('Id'), el.getAttribute('Target')]),
    )
    const shared = z.entries.has('xl/sharedStrings.xml')
      ? tagNodes(await z.xml('xl/sharedStrings.xml'), 'si').map(documentText)
      : []
    let left = 10000
    for (const sheet of tagNodes(wb, 'sheet').slice(0, 30)) {
      const target = links.get(sheet.getAttribute('r:id'))
      if (!target || !/^((\/)?xl\/)?worksheets\/[^/]+\.xml$/.test(target)) continue
      const path = target.startsWith('/')
        ? target.slice(1)
        : target.startsWith('xl/')
          ? target
          : 'xl/' + target
      const doc = await z.xml(path)
      heading(sheet.getAttribute('name'))
      const rows = []
      for (const row of tagNodes(doc, 'row')) {
        const cells = []
        for (const cell of tagNodes(row, 'c')) {
          const ref = cell.getAttribute('r')?.match(/^[A-Z]{1,3}/)?.[0]
          const col = ref
            ? [...ref].reduce((n, c) => 26 * n + c.charCodeAt(0) - 64, 0) - 1
            : cells.length
          if (col >= 150 || left <= 0) throw Error()
          while (cells.length < col) cells.push('')
          const value = tagNodes(cell, 'v')[0]?.textContent ?? ''
          const type = cell.getAttribute('t')
          cells[col] =
            type === 's'
              ? (shared[Number(value)] ?? '')
              : type === 'inlineStr'
                ? documentText(cell)
                : value || tagNodes(cell, 'f')[0]?.textContent || ''
        }
        left -= Math.max(1, cells.length)
        if (left < 0) throw Error()
        if (cells.length) rows.push(cells)
      }
      container.append(docTable(rows, false))
    }
  } else {
    const slides = ext === 'pptx'
    const list = slides
      ? [...z.entries.keys()]
          .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
          .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
      : ['word/document.xml']
    let count = 0
    for (const [i, name] of list.slice(0, 100).entries()) {
      const doc = await z.xml(name)
      if (slides) heading(tr("Слайд ") + (i + 1))
      for (const para of tagNodes(doc, 'p')) {
        const line = documentText(para)
        if (++count > 5000) throw Error()
        if (line) heading(line, 'p')
      }
    }
  }
  if (!container.textContent) throw Error()
}
function fileSizeLabel(n) {
  const unit = Math.min(3, Math.floor(Math.log(Math.max(n, 1)) / Math.log(1024)))
  return (
    (n / 1024 ** unit).toLocaleString(appLocale(), { maximumFractionDigits: 1 }) +
    ' ' +
    [tr("Б"), tr("КБ"), tr("МБ"), tr("ГБ")][unit]
  )
}
async function tarIndex(blob) {
  const list = [],
    decoder = new TextDecoder()
  for (let offset = 0, steps = 0; offset + 512 <= blob.size && list.length < 1000 && steps++ < 1600;) {
    const h = new Uint8Array(await blob.slice(offset, offset + 512).arrayBuffer())
    const field = (i, n) => decoder.decode(h.subarray(i, i + n)).split('\0')[0]
    const path = field(0, 100),
      size = parseInt(field(124, 12).trim(), 8)
    if (!path) break
    if (!Number.isSafeInteger(size) || size < 0 || offset + 512 + size > blob.size) throw Error()
    if (h[156] === 0 || h[156] === 48) list.push([path, fileSizeLabel(size)])
    offset += 512 + Math.ceil(size / 512) * 512
    if (steps === 1600) throw Error()
  }
  return list
}
async function openArchive(n, d) {
  const ext = docExt(d),
    blob = d.blob
  const body = document.createElement('div')
  body.className = 'doc-sheet preview-scroll'
  try {
    let rows, z
    if (ext === 'tar') rows = await tarIndex(blob)
    else if (ext === 'gz') {
      const data = await boundedInflate(blob, 'gzip', 6 * 1024 * 1024)
      rows = /\.tar\.gz$/i.test(d.name)
        ? await tarIndex(data)
        : [[d.name.slice(0, -3), fileSizeLabel(data.size)]]
    } else {
      z = await archiveIndex(blob)
      rows = [...z.entries].slice(0, 1000).map(([path, item]) => [path, fileSizeLabel(item.size)])
    }
    if (d.disposed || d.blob !== blob) return
    if (['docx', 'pptx', 'xlsx'].includes(ext)) {
      try {
        await officePreview(z, ext, body)
        if (d.disposed || d.blob !== blob) return
        if (ext !== 'xlsx') body.className = 'formatted doc-article preview-scroll'
        docNote(
          n,
          ext === 'xlsx'
            ? tr("Предпросмотр значений ячеек · оригинал доступен при скачивании")
            : tr("Текст документа · оригинал с оформлением доступен при скачивании"),
        )
        n.append(body)
        return
      } catch {
        body.replaceChildren()
      }
    }
    if (['pages', 'numbers'].includes(ext) && z.entries.has('preview.jpg')) {
      const jpg = await z.read('preview.jpg')
      if (d.disposed || d.blob !== blob) return
      const img = new Image()
      img.alt = d.name
      img.src = 'data:image/jpeg;base64,' + fileBytes(new Uint8Array(await jpg.arrayBuffer()))
      docNote(n, tr("Миниатюра документа · оригинал доступен при скачивании"))
      n.append(img)
      return
    }
    if (!rows.length) throw Error()
    docNote(
      n,
      (['zip', 'apk', 'gz', 'tar'].includes(ext) ? tr("Содержимое архива") : tr("Файлы документа")) +
        (rows.length >= 1000 ? tr(" · первые 1 000 записей") : ''),
    )
    body.append(docTable([[tr("Имя"), tr("Размер")], ...rows]))
    n.append(body)
  } catch {
    if (!d.disposed) n.innerHTML = docFallback(d, tr("Предпросмотр недоступен. Можно скачать оригинал."))
  }
}
