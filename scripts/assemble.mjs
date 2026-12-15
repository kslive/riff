import fs from 'node:fs'
import {landscape} from '../ui/scene.mjs'
import {createHash} from 'node:crypto'
import {Script} from 'node:vm'
const read=f=>fs.readFileSync(f,'utf8')
const uri=(b,k='image/svg+xml')=>'data:'+k+';base64,'+Buffer.from(b).toString('base64')
const names=read('ui/icons.txt').trim().split(/\s+/)
const icons=Object.fromEntries(names.map(k=>[k,read('node_modules/lucide-static/icons/'+k+'.svg').split('>\n').slice(2).join('>\n').replace(/<\/svg>\s*$/,'').trim()]))
const body=Object.entries(icons).map(([k,v])=>`<symbol id="i-${k}" viewBox="0 0 24 24">${v}</symbol>`).join('')
const font=['latin','cyrillic'].map((name,i)=>`@font-face{font-family:Geist;src:url(${uri(fs.readFileSync('node_modules/@fontsource-variable/geist/files/geist-'+name+'-wght-normal.woff2'),'font/woff2')});font-weight:100 900;font-display:swap;unicode-range:${i?'U+0400-052F,U+2116':'U+0000-03FF,U+1E00-1EFF,U+2000-206F,U+20AC,U+2190-21FF,U+2212'}}`).join('\n')
const style=font+`:root{--logo:url(${uri(read('ui/mark.svg'))});--scene:url(${uri(landscape())})}`+read('ui/ui.css')+read('ui/panels.css')+read('ui/mobile.css')
const source=['model','views','tools','actions','native'].map(k=>read('ui/'+k+'.js')).join('\n')
const license=['@fontsource-variable/geist','lucide-static','@xterm/xterm','@xterm/addon-fit'].map(s=>s+'\n'+read('node_modules/'+s+'/LICENSE')).join('\n\n')
const hash=t=>"'sha256-"+createHash('sha256').update(t).digest('base64')+"'"
function render(kind){
  const js=`'use strict';\nconst edition='${kind}';\n${source}\nstart();`
  new Script(js)
  const term=kind==='native'?['xterm/lib/xterm','addon-fit/lib/addon-fit'].map(n=>read('node_modules/@xterm/'+n+'.js').replace(/^\/\/# sourceMappingURL=.*/gm,'')):[]
  const scripts=[...term,js]
  const csp=`default-src 'none'; script-src ${scripts.map(hash).join(' ')}; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'`
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta http-equiv="Content-Security-Policy" content="${csp}"><title>Cove · ${kind==='design'?'Студия и Доска':'Workspace'}</title><link rel="icon" href="${uri(read('ui/mark.svg'))}"><style>${term.length?read('node_modules/@xterm/xterm/css/xterm.css'):''}${style}</style></head>
<body><svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${body}</defs></svg><div id="lab"></div><div id="surface"><main id="app"></main></div>
<template id="licenses">${license.replaceAll('&','&amp;').replaceAll('<','&lt;')}</template>
${scripts.map(code=>'<script>'+code+'</script>').join('')}</body></html>`
}
fs.mkdirSync('out',{recursive:true})
for (const kind of ['native','design','demo']) fs.writeFileSync('out/'+kind+'.html',render(kind))
fs.writeFileSync('out/NOTICE.txt',license)
fs.writeFileSync('out/scene.svg',landscape())
console.log('Cove · built native, design and demo with '+names.length+' icons')
