// Content belongs to the published result. Never interpret a filename as a local path.
function docExt(d) {
  return d.name.split('.').pop().toLowerCase()
}
const textLimit = 1024 * 1024
const docSource = (d) =>
  d?.blob &&
  (docExt(d) === 'svg' ||
    (d.mime === 'text/html' && d.blob.size <= textLimit) ||
    (d.blob.size <= 192 * 1024 && ['md', 'markdown', 'csv', 'tsv', 'json'].includes(docExt(d))))
const docSourceLabel = (d) =>
  d.source ? (d.mime === 'text/html' ? tr("Просмотр страницы") : tr("Просмотр")) : tr("Исходный код")
function docNote(n, text) {
  const note = document.createElement('div')
  note.className = 'doc-note'
  note.textContent = text
  n.prepend(note)
}
function textPreview(n, d) {
  if (!d.source) {
    switch (docExt(d)) {
      case 'md':
      case 'markdown': {
        if (d.text.length > 100000) {
          docNote(n, tr("Большой документ показан без форматирования"))
          break
        }
        const article = document.createElement('article')
        article.className = 'formatted doc-article preview-scroll'
        article.innerHTML = answers.render(d.text)
        n.append(article)
        return
      }
      case 'tsv':
      case 'csv': {
        const { rows, cut } = readDelimited(d.text, docExt(d) === 'tsv' ? '\t' : undefined)
        if (!rows.length) break
        const pane = document.createElement('div')
        pane.className = 'doc-sheet preview-scroll'
        pane.append(docTable(rows))
        n.append(pane)
        if (cut)
          docNote(
            n,
            tr("Показано строк · ") + rows.length + tr("   /   Полная таблица доступна при скачивании"),
          )
        return
      }
    }
  }
  const pre = document.createElement('pre')
  pre.className = 'preview-scroll'
  let value = d.text
  if (!d.source && d.mime === 'application/json' && value.length < 500000) {
    // Pretty-print tokens without coercing large integers or dropping duplicate keys.
    try {
      JSON.parse(value)
      let depth = 0,
        spaces = 0
      const line = () => {
        spaces += 2 * depth
        if (depth > 100 || spaces > 1000000) throw Error()
        return '\n' + '  '.repeat(depth)
      }
      value = value.replace(/"(?:\\.|[^"\\])*"|[\s]+|[\[\{]\s*[\]\}]|[\[\]\{\},:]/g, (token) => {
        if (token[0] === '"') return token
        if (token.length > 1) return token.replace(/\s+/g, '')
        if (token === '{' || token === '[') {
          depth++
          return token + line()
        }
        if (token === '}' || token === ']') {
          depth--
          return line() + token
        }
        return token === ',' ? ',' + line() : token === ':' ? ': ' : ''
      })
    } catch {}
  }
  pre.textContent = value
  n.append(pre)
}
// A bounded, read-only view. Quoted cells can include delimiters, line breaks and escaped quotes.
function readDelimited(text, delimiter) {
  text = text.replace(/^\uFEFF/, '')
  if (!delimiter) {
    const sample = text
      .slice(0, 4096)
      .split(/\r?\n/)[0]
      .replace(/"(?:[^"]|"")*"/g, '')
    delimiter = [',', ';', '\t'].sort((a, b) => sample.split(b).length - sample.split(a).length)[0]
  }
  let row = [],
    cell = '',
    quoted = false,
    cut = false,
    count = 0
  const rows = []
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"' && (quoted || !cell)) {
      if (quoted && text[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && (c === delimiter || c === '\r' || c === '\n')) {
      row.push(cell)
      cell = ''
      count++
      if (c !== delimiter) {
        if (c === '\r' && text[i + 1] === '\n') i++
        rows.push(row)
        row = []
      }
      if (rows.length >= 1500 || row.length >= 150 || count >= 12000) {
        cut = i + 1 < text.length
        break
      }
    } else cell += c
  }
  if (row.length || cell) rows.push([...row, cell])
  return { rows, cut }
}
function docTable(rows, headers = true) {
  const table = document.createElement('table')
  rows.forEach((row, i) => {
    const tr = table.insertRow()
    row.forEach((value) => {
      const cell = document.createElement(!i && headers ? 'th' : 'td')
      cell.textContent = value
      tr.append(cell)
    })
  })
  return table
}
async function stageNativeBlob(blob, name, key, alive = () => true) {
  await bridge({ op: 'file_begin', key, size: blob.size, name, mime: blob.type })
  for (let i = 0; i < blob.size; i += 262144) {
    if (!alive()) throw Error(tr("Загрузка отменена"))
    const bytes = new Uint8Array(await blob.slice(i, i + 262144).arrayBuffer())
    if (!alive()) throw Error(tr("Загрузка отменена"))
    await bridge({ op: 'file_append', key, offset: i, body: fileBytes(bytes) })
  }
}
function releaseNativeDoc(d) {
  if (!d?.pdf) return
  const { key } = d.pdf
  d.pdf = null
  bridge({ op: 'file_abort', key }).catch(() => {})
}
function pdfControls(d) {
  const { bar, busy } = d.pdf
  bar.innerHTML =
    btn('doc-prev:' + d.ref, 'chevron-left', tr("Предыдущая страница"), '', 15) +
    '<span aria-live="polite">' +
    d.page +
    ' / ' +
    (d.pages || '…') +
    '</span>' +
    btn('doc-next:' + d.ref, 'chevron-right', tr("Следующая страница"), '', 15) +
    btn(
      'doc-zoom:' + d.ref,
      d.zoom ? 'minus' : 'plus',
      d.zoom ? tr("По размеру окна") : tr("По ширине"),
      '',
      15,
    )
  bar.children[0].disabled = busy || d.page <= 1
  bar.children[2].disabled = busy || !(d.page < d.pages)
  bar.children[3].disabled = busy
}
async function showPdfPage(d, step = 0) {
  const ctx = d.pdf
  if (!ctx || ctx.busy) return
  const alive = () => d.pdf === ctx && !d.disposed
  const { key, n, image, pane } = ctx
  const page = d.page + step
  if (page < 1 || (d.pages && page > d.pages)) return
  ctx.busy = true
  pane.setAttribute('aria-busy', 'true')
  pdfControls(d)
  try {
    if (!ctx.ready) {
      await stageNativeBlob(d.blob, d.name, key, alive)
      if (!alive()) return
      ctx.ready = true
    }
    const result = await bridge({ op: 'file_page', key, page })
    if (!alive()) return
    if (!result.jpg || result.page !== page || !(result.pages >= page)) throw Error()
    d.page = page
    d.pages = result.pages
    image.alt = d.name + ' · ' + page
    image.src = 'data:image/jpeg;base64,' + result.jpg
    pane.scrollTop = step ? 0 : d.scroll || 0
    pane.classList.toggle('page-width', !!d.zoom)
    pane.removeAttribute('aria-busy')
    ctx.busy = false
    pdfControls(d)
  } catch {
    if (!alive()) return
    releaseNativeDoc(d)
    n.innerHTML = docFallback(d, tr("Не удалось показать PDF. Файл может быть защищён паролем."))
  }
}
function startPDF(n, d) {
  const bar = document.createElement('div'),
    pane = document.createElement('div'),
    image = new Image()
  pane.className = 'doc-paper preview-scroll'
  bar.className = 'doc-pages'
  pane.append(image)
  n.replaceChildren(bar, pane)
  d.pdf = { key: randomId(), bar, pane, n, image }
  d.page ||= 1
  showPdfPage(d)
}
function pdfAction(d, k) {
  if (!d?.pdf || d.pdf.busy) return
  if (k === 'doc-zoom') {
    d.zoom = !d.zoom
    d.pdf.pane.classList.toggle('page-width', d.zoom)
    pdfControls(d)
  } else showPdfPage(d, k === 'doc-next' ? 1 : -1)
}
// Render a bounded page in WebKit. A single multi-megabyte line can otherwise
// stall layout for seconds. Use identical UTF-8 boundaries on adjacent pages.
const textStepBytes = 32 * 1024
function pagedText(d) {
  if (docExt(d) === 'svg' && !d.source) return false
  if (!/^(text\/|application\/json)/.test(d.mime) && docExt(d) !== 'svg') return false
  if (!d.source && d.mime === 'text/html' && d.blob.size <= textLimit) return false
  return d.blob.size > 192 * 1024
}
async function textBoundary(blob, pos) {
  if (pos <= 0 || pos >= blob.size) return Math.min(pos, blob.size)
  // Split before a code point that straddles the boundary. Even a single
  // trailing byte must keep the last page non-empty.
  const data = new Uint8Array(await blob.slice(Math.max(0, pos - 3), pos + 1).arrayBuffer())
  let i = data.length - 1
  while (i > 0 && (data[i] & 192) === 128) i--
  return pos - (data.length - 1 - i)
}
async function renderTextPage(d, ctx, page) {
  const { blob, pre, bar } = ctx
  if (page < 1 || page > ctx.pages) return
  const serial = ++ctx.serial
  const [start, end] = await Promise.all([
    textBoundary(blob, (page - 1) * textStepBytes),
    textBoundary(blob, page * textStepBytes),
  ])
  const bytes = await blob.slice(start, end).arrayBuffer()
  if (d.disposed || d.chunk !== ctx || serial !== ctx.serial) return
  pre.textContent = new TextDecoder('utf-8', { ignoreBOM: page > 1 }).decode(bytes)
  pre.scrollTop = page === d.textPage ? d.scroll || 0 : 0
  d.textPage = page
  bar.innerHTML =
    btn('doc-text-first:' + d.ref, 'skip-back', tr("В начало"), '', 14) +
    btn('doc-text-prev:' + d.ref, 'chevron-left', tr("Предыдущая часть"), '', 15) +
    '<span aria-live="polite">' +
    page +
    ' / ' +
    ctx.pages +
    '</span>' +
    btn('doc-text-next:' + d.ref, 'chevron-right', tr("Следующая часть"), '', 15) +
    btn('doc-text-last:' + d.ref, 'skip-forward', tr("В конец"), '', 14)
  bar.children[0].disabled = bar.children[1].disabled = page === 1
  bar.children[3].disabled = bar.children[4].disabled = page === ctx.pages
}
function textStep(d, k) {
  if (!d?.chunk) return
  const next = {
    'doc-text-first': 1,
    'doc-text-last': d.chunk.pages,
    'doc-text-prev': d.textPage - 1,
    'doc-text-next': d.textPage + 1,
  }
  renderTextPage(d, d.chunk, next[k]).catch(() => toast(tr("Не удалось открыть часть файла")))
}
function startTextPages(n, d) {
  const bar = document.createElement('div'),
    pre = document.createElement('pre')
  pre.className = 'preview-scroll'
  bar.className = 'doc-pages'
  if (!d.source && docSource(d)) docNote(n, tr("Большой файл · исходный текст по частям"))
  n.append(bar, pre)
  d.chunk = { blob: d.blob, pages: Math.ceil(d.blob.size / textStepBytes), serial: 0, bar, pre }
  renderTextPage(d, d.chunk, d.textPage || 1).catch(() => {
    n.innerHTML = docFallback(d, tr("Не удалось показать файл"))
  })
}
