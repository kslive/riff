// Consume Markdown *tokens*, never the HTML that an agent sends. Escape
// every text leaf, and route only explicit clicks on web URLs to the OS.
import { lexer, Marked } from 'marked'
const uiLabel = (ru, en) => globalThis.document?.documentElement?.lang === 'en' ? en : ru
const html = (value) =>
  String(value ?? '').replace(
    /[<>"'&]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
export function web(href) {
  if (
    typeof href !== 'string' ||
    href.length > 4096 ||
    !/^(https?):\/\//i.test(href) ||
    /[\s\\\u0000-\u001f\u007f]/.test(href)
  )
    return ''
  try {
    const u = new URL(href)
    if (!u.host || u.username || u.password) return ''
    return u.href
  } catch {
    return ''
  }
}

function codeBlock(t) {
  const lang = t.lang?.split(/\s+/)[0] || ''
  const name = /^[a-zA-Z0-9+.#_-]{1,28}$/.test(lang) ? lang : ''
  const highlight = /^(rust|rs|js|ts|swift|java|python|py|kotlin|kt|sh|bash|zsh|json|yaml)$/i.test(name)
  let body = html(t.text)
  if (highlight && t.text.length < 32000) {
    const parts = t.text.split(
      /("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\/\/[^\n]*|\b(?:use|pub|crate|let|mut|fn|func|impl|return|match|async|await|struct|class|type|enum|unsafe|trait|def|from|const|import|var|fun|val|in|new|if|else|for|while|throw|try|true|false|None|null|[0-9]+)\b)/g,
    )
    body = parts
      .map((p, i) =>
        i % 2 === 0
          ? html(p)
          : '<span class="' +
            (p.startsWith('//') ? 'comment' : /^["']/.test(p) ? 'str' : 'keyword') +
            '">' +
            html(p) +
            '</span>',
      )
      .join('')
  }
  return (
    '<div class="snippet"><header><span>' +
    html(name) +
    `</span><button type="button" class="btn" data-a="copy-snippet" aria-label="${uiLabel('Скопировать код','Copy code')}" title="${uiLabel('Скопировать код','Copy code')}"><svg class="icon" width="15" height="15" aria-hidden="true"><use href="#i-copy"/></svg></button></header><pre tabindex="0"><code>` +
    body +
    '</code></pre></div>'
  )
}
// Read the provider's directive as a Markdown token. Input is untrusted:
// never put a path in the DOM, open it, or let punctuation become Markdown.
const citationStart = /:{1,2}codex-file-citation\{/
function fileCitation(src) {
  if (!/^:{1,2}codex-file-citation\{/.test(src)) return
  const raw = /^:{1,2}codex-file-citation\{(?:[^}"\\\r\n]|\\.|"(?:[^"\\\r\n]|\\.)*")*\}/.exec(src)?.[0]
  // Both streaming deltas and short conversation excerpts can end mid-path.
  if (!raw) return { type: 'fileCitation', raw: src.split('\n', 1)[0], text: '' }
  const value = /(?:\{|\s)path\s*=\s*"((?:[^"\\]|\\.)*)"/.exec(raw)?.[1]
  const name = value?.replace(/\\(["\\/])/g, '$1').split(/[\\/]/).pop()
  const file = name?.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').trim() || ''
  const text = file.replace(/---[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?=\.[^.]+$)/i, '')
  return { type: 'fileCitation', raw, text, file }
}
const citations = new Marked({
  gfm: true,
  breaks: true,
  extensions: [{
    name: 'fileCitation',
    level: 'inline',
    start(src) { return src.search(citationStart) },
    tokenizer: fileCitation,
  }],
})
function lex(text) {
  return text.includes(':codex-file-citation{') ? citations.lexer(text) : lexer(text, { gfm: true, breaks: true })
}
// Markdown has size and recursion limits. Preserve the same filename-only
// fallback in plain text without tokenizing a potentially enormous reply.
function plainSources(text) {
  if (!text.includes(':codex-file-citation{')) return text
  const parts = []
  for (;;) {
    const at = text.search(citationStart)
    if (at < 0) break
    const token = fileCitation(text.slice(at))
    parts.push(text.slice(0, at), token.text)
    text = text.slice(at + token.raw.length)
  }
  return parts.join('') + text
}
function sourceChip({ file, text: label }, results) {
  if (!label) return ''
  const body = `<svg class="icon" width="14" height="14" aria-hidden="true"><use href="#i-file-text"/></svg><span>${html(label)}</span>`
  // Only a unique published result of this chat can be opened. Two
  // snapshots often have the same basename and different contents.
  const matches = results.filter((r) => r.path === file && /^D\d+$/.test(r.id))
  if (matches.length === 1) {
    const hint = uiLabel('Открыть в результатах', 'Open in results')
    return `<button type="button" class="file-citation" data-a="doc-focus:${matches[0].id}" title="${hint} · ${html(label)}">${body}</button>`
  }
  return `<span class="file-citation" title="${html(label)}">${body}</span>`
}
function tokens(items, depth = 0, linked = false, results = []) {
  if (!items?.length) return ''
  if (depth > 20) return html(plainSources(items.map((t) => t.raw).join('')))
  const render = (list, link = linked) => tokens(list, depth + 1, link, results)
  return items
    .map((t) => {
      const content = () => (t.tokens ? render(t.tokens) : html(t.text))
      switch (t.type) {
        case 'fileCitation':
          return sourceChip(t, linked ? [] : results)
        case 'space':
          return ''
        case 'paragraph':
          return '<p>' + content() + '</p>'
        case 'heading': {
          const tag = t.depth <= 2 ? 'h3' : 'h4'
          return '<' + tag + '>' + content() + '</' + tag + '>'
        }
        case 'text':
        case 'escape':
          return content()
        case 'strong':
        case 'em':
        case 'del':
        case 'blockquote':
          return '<' + t.type + '>' + content() + '</' + t.type + '>'
        case 'codespan':
          return '<code>' + html(t.text) + '</code>'
        case 'code':
          return codeBlock(t)
        case 'br':
          return '<br>'
        case 'hr':
          return '<hr>'
        case 'checkbox':
          return (
            '<span class="task-state" aria-label="' +
            (t.checked ? uiLabel('Выполнено', 'Done') : uiLabel('Ожидает', 'Pending')) +
            '">' +
            (t.checked ? '✓' : '○') +
            '</span>'
          )
        case 'list': {
          const tag = t.ordered ? 'ol' : 'ul'
          const start = t.ordered && Number.isSafeInteger(t.start) ? ' start="' + t.start + '"' : ''
          return (
            '<' +
            tag +
            start +
            '>' +
            t.items
              .map(
                (row) =>
                  '<li' +
                  (row.task ? ' class="checked-item"' : '') +
                  '>' +
                  render(row.tokens) +
                  '</li>',
              )
              .join('') +
            '</' +
            tag +
            '>'
          )
        }
        case 'table': {
          const cells = (row, tag) =>
            row.map((c) => '<' + tag + '>' + render(c.tokens) + '</' + tag + '>').join('')
          return (
            '<div class="answer-table" tabindex="0"><table><thead><tr>' +
            cells(t.header, 'th') +
            '</tr></thead><tbody>' +
            t.rows.map((r) => '<tr>' + cells(r, 'td') + '</tr>').join('') +
            '</tbody></table></div>'
          )
        }
        case 'image':
        case 'link': {
          const label = t.type === 'image' ? html(t.text) : render(t.tokens, true)
          const href = web(t.href)
          if (!href || linked) return label || html(t.href)
          return (
            '<button class="web-link" data-a="read-url" data-url="' +
            html(href) +
            '" title="' +
            html(href) +
            '">' +
            (label || html(new URL(href).host)) +
            '<svg class="icon" width="12" height="12" aria-hidden="true"><use href="#i-arrow-up-right"/></svg></button>'
          )
        }
        default:
          return html(t.raw)
      }
    })
    .join('')
}
// Completion directives are transport metadata. Only consume a whole
// unquoted line, never a user bubble, inline example or fenced code block.
export function visibleAnswer(text) {
  if (!text?.includes('::browser-complete')) return text
  let fence = ''
  const lines = text.split('\n').filter((line) => {
    const start = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (start) {
      if (!fence) fence = start[1]
      else if (start[1].startsWith(fence) && !start[2].trim()) fence = ''
      return true
    }
    return fence || !/^ {0,3}::browser-complete\{title="(?:[^"\\]|\\.)*"\}\s*$/.test(line)
  })
  const result = lines.join('\n')
  return result.trim() ? result : ''
}
// Small, untrusted snapshot excerpts need text only. Never insert links,
// rendered HTML, code controls or external media into the loading view.
export function preview(text) {
  if (typeof text !== 'string' || !text) return ''
  const source = visibleAnswer(text.slice(0, 700))
  if (!source) return ''
  const plain = (items, gap = '') =>
    items.map((t) => {
      if (t.type === 'list') return plain(t.items, '\n')
      if (t.type === 'table') return [t.header, ...t.rows].map((row) => plain(row, ' · ')).join('\n')
      if (t.type === 'br' || t.type === 'space' || t.type === 'hr') return '\n'
      return t.tokens ? plain(t.tokens) : t.text || ''
    }).join(gap)
  try {
    return plain(lex(source), '\n').replace(/\n{2,}/g, '\n').trim()
  } catch {
    return plainSources(source).trim()
  }
}
export function render(text, results = []) {
  if (typeof text !== 'string' || !text) return ''
  if (text.length > 100000) return '<p>' + html(plainSources(text)) + '</p>'
  try {
    return tokens(lex(text), 0, false, results)
  } catch {
    return '<p>' + html(plainSources(text)) + '</p>'
  }
}
