import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { Script } from 'node:vm'
import { buildSync, build } from 'esbuild'
import { panelCopy } from './panel-copy.mjs'
const read = (f) => fs.readFileSync(f, 'utf8')
const uri = (b, k = 'image/svg+xml') => 'data:' + k + ';base64,' + Buffer.from(b).toString('base64')
const hash = (t) => "'sha256-" + createHash('sha256').update(t).digest('base64') + "'"
const json = (t) => JSON.stringify(t).replaceAll('<', '\\u003c')
const names = read('ui/icons.txt').trim().split(/\s+/)
const icons = Object.fromEntries(
  names.map((k) => [
    k,
    read('node_modules/lucide-static/icons/' + k + '.svg')
      .split('>\n')
      .slice(2)
      .join('>\n')
      .replace(/<\/svg>\s*$/, '')
      .trim(),
  ]),
)
const body = Object.entries(icons)
  .map(([k, v]) => `<symbol id="i-${k}" viewBox="0 0 24 24">${v}</symbol>`)
  .join('')
const font = ['latin', 'cyrillic']
  .map(
    (name, i) =>
      `@font-face{font-family:Geist;src:url(${uri(fs.readFileSync('node_modules/@fontsource-variable/geist/files/geist-' + name + '-wght-normal.woff2'), 'font/woff2')});font-weight:100 900;font-display:swap;unicode-range:${i ? 'U+0400-052F,U+2116' : 'U+0000-03FF,U+1E00-1EFF,U+2000-206F,U+20AC,U+2190-21FF,U+2212'}}`,
  )
  .join('\n')
const themes = ['light', 'dark']
const termThemes = Object.fromEntries(
  themes.map((t) => [t, JSON.parse(read('vendor/oled/terminal/' + t + '.json')).terminal]),
)
function theme(prefix = '') {
  return themes
    .map(
      (t) =>
        (t === 'dark' ? ':root.dark' : ':root') +
        '{color-scheme:' +
        t +
        ';' +
        Object.entries(JSON.parse(read('vendor/oled/' + t + '.json')))
          .map(([k, v]) => '--' + prefix + k.slice(2) + ':' + v)
          .join(';') +
        '}',
    )
    .join('\n')
}
const extensionScript = read('ui/extension-frame.js')
const extensionApi = read('ui/extension-worker.js')
const extensionFrame = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${hash(extensionScript)}; worker-src blob:; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; connect-src 'none'"><style>${read('ui/extension.css')}</style><style id="theme"></style></head><body><main></main><script>${extensionScript}</script></body></html>`
const hashes = [hash(extensionScript)]
const panels = Object.fromEntries(
  await Promise.all(
    [
      ['progress', 'view'],
      ['tasks', 'panel'],
    ].map(async ([name, folder]) => {
      const dir = 'vendor/' + name + '/src/' + folder + '/'
      const built = await build({
        plugins: [panelCopy],
        stdin: {
          contents: `import './ui/panel-runtime.js'; import './${dir}main.ts'`,
          resolveDir: process.cwd(),
        },
        bundle: true,
        format: 'iife',
        target: 'es2021',
        write: false,
        minify: true,
        legalComments: 'none',
      })
      const script = built.outputFiles[0].text
      if (/<\/script/i.test(script)) throw Error('Inline script closing tag')
      hashes.push(hash(script))
      const css =
        theme('orca-') +
        read(dir + 'ui/orca-ui.css').replace(
          '../Geist-Variable.woff2',
          uri(fs.readFileSync(dir + 'Geist-Variable.woff2'), 'font/woff2'),
        ) +
        read(dir + folder + '.css') +
        (name === 'progress' ? read('ui/progress-shell.css') : '') +
        read('ui/panel-density.css') +
        read('ui/scroll.css')
      const html = read(dir + 'index.html')
        .replace(
          '<head>',
          '<head><style>html{background:#fff;color-scheme:light}html.dark{background:#000;color-scheme:dark}</style>',
        )
        .replace(/<link [^>]+>/g, '')
        .replace('</head>', () => '<style>' + css + '</style></head>')
        .replace(/<script [^>]+><\/script>/, () => '<script>' + script + '</script>')
      return [name, html]
    }),
  ),
)
// Panel builds finish in arbitrary order. Both clients ship the same HTML.
hashes.sort()
const style =
  font +
  theme() +
  `:root{--logo:url(${uri(read('ui/mark.svg'))})}` +
  [
    'ui',
    'panels',
    'focus',
    'mobile',
    'native',
    'sharing',
    'workspace',
    'skills',
    'signals',
    'visuals',
    'commands',
    'agent-picker',
    'team',
    'chat-queue',
    'chat-photos',
    'paths',
    'myness',
    'tabs',
    'assistant',
    'voice',
    'read',
    'replies',
    'flow',
  ]
    .map((k) => read('ui/' + k + '.css'))
    .join('\n') +
  read('node_modules/@xterm/xterm/css/xterm.css') +
  read('ui/scroll.css')
const panelMetrics = buildSync({
  entryPoints: ['ui/progress-data.js'],
  format: 'iife',
  globalName: 'runMetrics',
  bundle: true,
  write: false,
  minify: true,
}).outputFiles[0].text
const reconcile = buildSync({
  entryPoints: ['ui/reconcile.js'],
  format: 'iife',
  globalName: 'uiTree',
  bundle: true,
  write: false,
  minify: true,
}).outputFiles[0].text
const markdown = buildSync({
  entryPoints: ['ui/markdown.js'],
  format: 'iife',
  globalName: 'answers',
  bundle: true,
  write: false,
  minify: true,
}).outputFiles[0].text.replaceAll('</script', '<\\/script')
const powerStyles = buildSync({
  stdin: { contents: read('ui/power/panel.css'), loader: 'css' },
  minify: true,
  write: false,
}).outputFiles[0].text
const englishStrings = JSON.parse(read('ui/en.json'))
const hostStrings = {
  en: JSON.parse(read('ui/host.en.json')),
  ru: JSON.parse(read('ui/host.ru.json')),
}
const source = [
  'i18n',
  'model',
  'read',
  'host-form',
  'wake',
  'flow',
  'timeline',
  'replies',
  'outgoing',
  'unread',
  'history',
  'stream',
  'activity',
  'signals',
  'art',
  'usage',
  'focus',
  'workspace',
  'power/visibility',
  'power/devices',
  'power/view',
  'power/client',
  'preferences',
  'skills',
  'folder-state',
  'library',
  'updates',
  'ota',
  'commands',
  'compose',
  'attachments',
  'chat-photos',
  'chat-queue',
  'chat-choice',
  'agent-picker',
  'omp-groups',
  'team',
  'paths',
  'myness',
  'tabs',
  'documents',
  'archives',
  'assistant',
  'voice',
  'views',
  'extensions',
  'visuals',
  'tools',
  'actions',
  'connections',
  'restore',
  'native',
  'terminal',
]
  .map((k) => read('ui/' + k + '.js'))
  .join('\n')
const licenses = [
  '@fontsource-variable/geist',
  'lucide-static',
  'marked',
  'morphdom',
  '@xterm/xterm',
  '@xterm/addon-fit',
].map((s) => s + '\n' + read('node_modules/' + s + '/LICENSE'))
for (const d of ['progress', 'tasks', 'oled']) {
  const dir = 'vendor/' + d
  licenses.push(d + '\n' + read(dir + '/LICENSE'))
  if (fs.existsSync(dir + '/licenses'))
    for (const f of fs.readdirSync(dir + '/licenses'))
      licenses.push(f + '\n' + read(dir + '/licenses/' + f))
}
const license = [read('LICENSE').trim(), ...licenses].join('\n\n')
// Keep the same mark and animated dots while WebKit/WebView parses the bundle
// and while the native store is opening. No extra spinner before startup.
const restoreMark = '<div class="restore-mark" data-keep="opening-mark" aria-hidden="true"><span class="logo"></span><span class="restore-trail"><i></i><i></i><i></i></span></div>'
function render(kind) {
  const js = `'use strict';\nconst restoreMark=${json(restoreMark)}, powerStyles=${json(powerStyles)}, englishStrings=${json(englishStrings)}, hostStrings=${json(hostStrings)}; const sampleClip=${json(kind === 'native' ? '' : fs.readFileSync('ui/demo-transition.mp4').toString('base64'))}; const edition='${kind}', originalPanels=${json(panels)}, extensionFrame=${json(extensionFrame)}, extensionApi=${json(extensionApi)}, termThemes=${json(termThemes)};\n${reconcile}\n${panelMetrics}\n${markdown}\n${source}\nstart();`
  new Script(js)
  const term = ['xterm/lib/xterm', 'addon-fit/lib/addon-fit'].map((n) =>
    read('node_modules/@xterm/' + n + '.js').replace(/^\/\/# sourceMappingURL=.*/gm, ''),
  )
  const scripts = [...term, js]
  const boot =
    kind === 'native'
      ? `(()=>{let dark=matchMedia('(prefers-color-scheme: dark)').matches;try{dark=JSON.parse(localStorage.getItem('cove.dark'))??dark}catch{}document.documentElement.classList.toggle('dark',dark);document.documentElement.style.colorScheme=dark?'dark':'light'})()`
      : ''

  const csp = `default-src 'none'; script-src ${[...scripts.map(hash), ...hashes, ...(boot ? [hash(boot)] : [])].join(' ')}; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; media-src data: blob:; base-uri 'none'; form-action 'none'; worker-src blob:; frame-src 'self' about:; object-src 'none'`
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta http-equiv="Content-Security-Policy" content="${csp}">${boot ? '<style>html{background:#fff}html.dark{background:#000}</style><script>' + boot + '</script>' : ''}<title>Riff</title><link rel="icon" href="${uri(read('ui/mark.svg'))}"><style>${style}</style></head>
<body><svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${body}</defs></svg><div id="lab"></div><div id="surface"><main id="app"><div id="shell">${boot ? '<div class="restoring" role="status" aria-label="Riff">' + restoreMark + '<div class="restore-label"></div></div>' : ''}</div><div id="plugslot" hidden></div><div id="docslot" hidden></div><div id="tty" hidden></div><div id="overlay"></div><div id="toast" role="status"></div></main></div>
<template id="licenses">${license.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</template>
${scripts.map((code) => '<script>' + code + '</script>').join('')}</body></html>`
}
fs.mkdirSync('out/web', { recursive: true })
for (const kind of ['native', 'design', 'demo']) {
  const html = render(kind)
  fs.writeFileSync('out/' + kind + '.html', html)
  if (kind !== 'native') fs.writeFileSync('out/web/' + kind + '.html', html)
}
fs.writeFileSync('out/NOTICE.txt', license)
console.log('Riff · built native, design and demo with bundled panels')
