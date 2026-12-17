// Consume Markdown *tokens*, never the HTML that an agent sends. Escape
// every text leaf, and route only explicit clicks on web URLs to the OS.
import { lexer } from 'marked'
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
function tokens(items, depth = 0, linked = false) {
  if (!items?.length) return ''
  if (depth > 20) return html(items.map((t) => t.raw).join(''))
  const render = (list, link = linked) => tokens(list, depth + 1, link)
  return items
    .map((t) => {
      const content = () => (t.tokens ? render(t.tokens) : html(t.text))
      switch (t.type) {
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
    return plain(lexer(source, { gfm: true, breaks: true }), '\n').replace(/\n{2,}/g, '\n').trim()
  } catch {
    return source.trim()
  }
}
export function render(text) {
  if (typeof text !== 'string' || !text) return ''
  if (text.length > 100000) return '<p>' + html(text) + '</p>'
  try {
    return tokens(lexer(text, { gfm: true, breaks: true }))
  } catch {
    return '<p>' + html(text) + '</p>'
  }
}
