import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { parsers } from 'prettier/plugins/acorn'

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
const dictionary = JSON.parse(read('ui/en.json'))
const cyrillic = /\p{Script=Cyrillic}/u
const slots = (text) => (text.match(/\{\d+\}/g) || []).sort()

function visit(node, inspect, parent) {
  if (!node?.type) return
  inspect(node, parent)
  for (const [k,v] of Object.entries(node)) {
    if (['tokens','comments','loc'].includes(k)) continue
    if (Array.isArray(v)) v.forEach(child => visit(child,inspect,node))
    else if (v?.type) visit(v,inspect,node)
  }
}

test('every shell label has a translation, with the same arguments and no dynamic keys', () => {
  const keys = new Set()
  // Autonyms, voice command recognition and old wire identifiers are data.
  const literals = {
    'i18n.js': ['Русский'],
    'preferences.js': ['Русский'],
    'native.js': [' на ', 'все маки', 'запусти агента'],
    'team.js': ['Запрос MCP'],
    'timeline.js': ['Выполнена команда на Маке'],
  }
  const sources = ['', 'power/'].flatMap(dir =>
    readdirSync(new URL('../ui/' + dir, import.meta.url)).filter(f => f.endsWith('.js')).map(f => dir + f))
  for (const file of sources) {
    const source = read('ui/' + file)
    visit(parsers.acorn.parse(source), (node,parent) => {
      if (node.type === 'CallExpression' && node.callee?.name === 'tr') {
        const [key,...args] = node.arguments
        assert.equal(typeof key?.value,'string','Expected a literal label in ' + file)
        const label = key.value
        keys.add(label)
        const english = dictionary[label]
        assert.ok(english?.trim(),label)
        assert.doesNotMatch(english,cyrillic,label)
        assert.deepEqual(slots(label),slots(english),label)
        assert.deepEqual([...new Set(slots(label))], args.map((_,i) => '{'+i+'}'),label)
      }
      if (node.type === 'CallExpression' && node.callee?.name === 'uiLabel') {
        const [ru,en] = node.arguments
        assert.match(ru.value,cyrillic)
        assert.ok(en?.value?.trim(), 'Missing English label in ' + file)
        assert.doesNotMatch(en.value,cyrillic)
        assert.deepEqual(slots(ru.value),slots(en.value))
      }
      const value = node.type==='Literal' ? node.value : node.type==='TemplateElement' ? node.value.cooked : null
      if (typeof value !== 'string' || !cyrillic.test(value)) return
      if (['tr','uiLabel'].includes(parent.callee?.name)) return
      assert(literals[file]?.includes(value),file+' has untranslated copy: '+value.slice(0,100))
    })
  }
  assert.deepEqual(Object.keys(dictionary).filter(k=>!keys.has(k)),[])
})

test('localized host messages and Android resources are complete', () => {
  for (const lang of ['en','ru']) {
    const labels = JSON.parse(read('ui/host.'+lang+'.json'))
    for (const [key,label] of Object.entries(labels)) {
      assert.ok(label.trim(),key)
      if (lang==='en') assert.doesNotMatch(label,cyrillic,key)
      else assert.match(label,cyrillic,key)
    }
  }
  const android = (suffix) => {
    const source = read('android/res/values'+suffix+'/strings.xml')
    return [...source.matchAll(/<string name="(\w+)">([^<]+)<\/string>/g)].map(([,id,copy]) => {
      if (!suffix) assert.doesNotMatch(copy,cyrillic)
      else assert.match(copy,cyrillic)
      return id
    }).sort()
  }
  assert.ok(android('').length)
  assert.deepEqual(android(''),android('-ru'))
})

test('English guides use English controls, including the shield menu', () => {
  for (const file of ['README.md','docs/guide.md','docs/compute.md','docs/updates.md','docs/releases.md']) {
    const source=read(file).replaceAll('Русский','')
    assert.doesNotMatch(source,cyrillic,file)
  }
  assert.ok(read('README.md').includes('**'+dictionary['Спрашивать']+'**'))
  assert.ok(read('README.ru.md').includes('**Спрашивать**'))
})
