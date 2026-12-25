import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

// Count actual parser calls instead of measuring wall time on CI. Use the same
// message window, row keys and cache as the browser, with a cheap parser stub.
const source = ['read', 'history', 'timeline', 'assistant']
  .map(name => readFileSync('ui/' + name + '.js', 'utf8'))
  .join('\n')

function renderer() {
  let parsed = 0
  const view = runInNewContext(source + `
    ;({ historyRows, agentText, markupCache, size: () => markupSize,
      paint: c => messageHistory(c, new Map(), { previous: null, shift: 0 }),
      hub: c => assistantTimeline({}, {}, c)
    })`, {
    window: {},
    document: { addEventListener() {} },
    esc: String,
    reconcileOutgoing() {},
    outgoingBubbles: () => '',
    resultList: c => c?.results || [],
    answers: {
      visibleAnswer: text => text,
      render(text, results = []) {
        parsed++
        return '<p>' + text + results.join() + '</p>'
      },
    },
  })
  return { ...view, calls: () => parsed }
}

const chat = (length, width = 64) => ({
  id: 'test',
  messages: Array.from({ length }, (_, item) => ({
    role: 'assistant', item, text: String(item).padEnd(width, '.'),
  })),
})

test('warm redraw reuses the visible answers, including the 97th and the last row', () => {
  const ui = renderer()
  for (const n of [96, 97, 128, ui.historyRows]) {
    const c = chat(n)
    const html = ui.paint(c)
    assert.equal((html.match(/data-msg=/g) || []).length, n)
    const before = ui.calls()
    assert.equal(ui.paint(c), html)
    assert.equal(ui.calls() - before, 0, 'unnecessary parsing at ' + n + ' answers')
  }
})

test('a changing tail does not displace the rest of a full chat window', () => {
  const ui = renderer()
  const c = chat(ui.historyRows)
  ui.paint(c)
  for (let i = 0; i < 10; i++) {
    c.messages.at(-1).text += 'x'
    const before = ui.calls()
    assert.ok(ui.paint(c).includes(c.messages.at(-1).text))
    assert.equal(ui.calls() - before, 1)
    assert.ok(ui.markupCache.size <= ui.historyRows)
  }
})

test('shifting the visible window drops only the row that left it', () => {
  const ui = renderer()
  const c = chat(ui.historyRows)
  ui.paint(c)
  const size = ui.size()
  for (let i = 0; i < 10; i++) {
    const item = c.messages.length
    c.messages.push({ role: 'assistant', item, text: String(item).padEnd(64, '.') })
    const before = ui.calls()
    const html = ui.paint(c)
    assert.ok(!html.includes(c.messages[i].text))
    assert.ok(html.includes(c.messages.at(-1).text))
    assert.equal(ui.calls() - before, 1)
    assert.equal(ui.markupCache.has(c.messages[i].text), false)
    assert.equal(ui.markupCache.size, ui.historyRows)
    assert.equal(ui.size(), size)
  }
})

test('partial streamed Markdown must not flush a full window between paints', () => {
  const ui = renderer()
  const c = chat(ui.historyRows)
  ui.paint(c)
  for (let i = 0; i < 50; i++) ui.agentText('**delta** ' + i)
  c.messages.at(-1).text = '**delta** done'
  const before = ui.calls()
  assert.ok(ui.paint(c).includes('**delta** done'))
  assert.equal(ui.calls() - before, 1)
})

test('the assistant feed also keeps visible answers under size pressure', () => {
  const ui = renderer()
  const c = chat(24, 16000)
  const expected = ui.hub(c)
  const missing = c.messages.filter(row => !ui.markupCache.has(row.text)).length
  assert.ok(missing > 0 && missing < 3)
  const before = ui.calls()
  assert.ok(ui.hub(c) === expected)
  assert.equal(ui.calls() - before, missing)
  assert.ok(ui.size() <= 750000)
})

test('a scan just over the size budget only parses answers missing at its start', () => {
  const ui = renderer()
  const c = chat(200, 1900)
  const expected = ui.paint(c)
  for (let i = 0; i < 3; i++) {
    const missing = c.messages.filter(row => !ui.markupCache.has(row.text)).length
    assert.ok(missing > 0 && missing < 10)
    const before = ui.calls()
    assert.ok(ui.paint(c) === expected)
    assert.equal(ui.calls() - before, missing)
    const size = [...ui.markupCache].reduce((n, [text, html]) => n + text.length + html.length, 0)
    assert.equal(size, ui.size())
    assert.ok(size <= 750000)
  }
})

test('oversized answers and chat-specific file references never enter the shared cache', () => {
  const ui = renderer()
  const huge = 'A'.repeat(140000)
  assert.ok(ui.agentText(huge).includes(huge))
  const ref = ':codex-file-citation{path="demo.txt"}'
  assert.match(ui.agentText(ref, { results: ['D1'] }), /D1/)
  assert.match(ui.agentText(ref, { results: ['D2'] }), /D2/)
  assert.equal(ui.markupCache.size, 0)
  assert.equal(ui.size(), 0)
})
