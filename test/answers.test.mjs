import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
const { render, web, visibleAnswer, preview } = await import(
  'data:text/javascript;base64,' +
    Buffer.from(
      (await readFile('ui/markdown.js', 'utf8')).replace(
        "'marked'",
        JSON.stringify(import.meta.resolve('marked')),
      ),
    ).toString('base64')
)
test('Hide browser completion metadata only on standalone lines in replies', () => {
  const marker = '::browser-complete{title="Checked the page"}'
  assert.equal(visibleAnswer(marker), '')
  assert.equal(visibleAnswer('  ' + marker + '\r\n\n' + marker), '')
  assert.equal(visibleAnswer('First\n' + marker + '\nLast'), 'First\nLast')
  assert.equal(visibleAnswer('::browser-complete{title="Page \\"A\\""}'), '')
  for (const example of [
    '`' + marker + '`',
    '> ' + marker,
    'Example ' + marker,
    marker + ' plus text',
    '```text\n' + marker + '\n```',
    '~~~~\n~~~\n' + marker + '\n~~~~',
    '    ' + marker,
  ])
    assert.equal(visibleAnswer(example), example)
})
test('Plain chat previews preserve code but have no link targets, controls or formatting markers', () => {
  assert.equal(preview('**Ready.** [Open](https://example.com) or use `a ** b`.'), 'Ready. Open or use a ** b.')
  assert.equal(preview('## Status\n\n- One\n- *Two*'), 'Status\nOne\nTwo')
  assert.equal(preview('![Label](https://example.com/a.png)'), 'Label')
  assert.equal(preview('::browser-complete{title="Checked the page"}\n**Done**'), 'Done')
  assert.equal(preview('A | B\n--|--\n1 | 2'), 'A · B\n1 · 2')
  assert.equal(preview(undefined), '')
})
test('Safe agent formatting and links in the shell', () => {
  const markdown =
    '**Ready**  \n[docs](https://example.test/a?b=1&c=2)\n\n- Probe\n- `done`\n\n|A|B|\n|---|---|\n|2|3|'
  const output = render(markdown)
  for (const part of [
    '<strong>Ready</strong>',
    '<table>',
    '<code>done</code>',
    'data-a="read-url"',
    'https://example.test/a?b=1&amp;c=2',
    '<li>Probe</li>',
  ])
    assert.ok(output.includes(part), part)
  for (const input of [
    '<iframe src="http://example.test"></iframe>',
    '<svg onload="bad()">',
    '<details open><script>1</script>',
    '[x](file:///a)',
    '[x](javascript:alert(1))',
    '[user](https://u:p@example.test/)',
    '<button data-a="send">Yes</button>',
    '```html\n</code><img src=x>\n```',
  ]) {
    assert.doesNotMatch(
      render(input),
      /<(?:iframe|img|script|details|a |svg onload|button data-a="send")|data-url=/,
    )
  }
  assert.match(render('![Image](https://example.test/1.jpg)'), /data-a="read-url"/)
  for (const uri of [
    'file:///tmp',
    'javascript:1',
    '//example.org',
    'https:/example.org',
    'https://user@example.com',
    'https://example.com\n/',
    'https://example.com\\\\x',
  ])
    assert.equal(web(uri), '')
})
test('Fence handles mixed HTML, punctuation and 64k content', () => {
  assert.match(render('```rust\nlet a = "<script>";\n```'), /&lt;script&gt;/)
  assert.match(render('```rust\n' + 'a'.repeat(65000)), /a{65000}/)
})
