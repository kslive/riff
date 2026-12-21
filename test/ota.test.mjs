import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../ui/ota.js', import.meta.url), 'utf8')
function client() {
  let now = 1000000000
  const calls = []
  const env = {
    edition: 'native',
    s: { live: true },
    desktop: () => true,
    tr: String,
    appLanguage: 'ru',
    esc: String,
    icon: () => '',
    window: {},
    document: { body: { classList: { toggle() {} } } },
    $: () => null,
    Date: { now: () => now },
    bridge: async ({ refresh }) => {
      calls.push(refresh)
      return { current: 17, version: '0.1.7', ...(refresh && { source: env.status }) }
    },
    status: 'unavailable',
  }
  runInNewContext(source, env)
  return { env, calls, advance: (seconds) => (now += seconds * 1000) }
}

test('a failed GitHub check stays visible on local polls and retries after five minutes', async () => {
  const { env, calls, advance } = client()
  await env.checkAppUpdate()
  advance(120)
  await env.checkAppUpdate()
  assert.match(env.appUpdateRow(), /проверить GitHub/)
  env.status = 'checked'
  advance(180)
  await env.checkAppUpdate()
  assert.match(env.appUpdateRow(), /актуальная/)
  advance(600)
  await env.checkAppUpdate()
  await env.checkAppUpdate(true)
  assert.deepEqual(calls, [true, false, true, false, true])
})

test('a local feed without a remote cannot claim to be up to date', async () => {
  const { env } = client()
  env.status = 'local'
  await env.checkAppUpdate()
  assert.match(env.appUpdateRow(), /локальной папки/)
  assert.doesNotMatch(env.appUpdateRow(), /актуальная/)
})

test('ignore disabled, current and invalid update offers in both views', async () => {
  const { env } = client()
  for (const [build, disabled] of [[17, false], [16, false], [18, true], ['18', false]]) {
    env.bridge = async () => ({
      current: 17,
      version: '0.1.7',
      disabled,
      available: { version: '0.1.8', build, size: 4194304 },
    })
    await env.checkAppUpdate(true)
    assert.equal(env.updateBanner(), '')
    assert.doesNotMatch(env.appUpdateRow(), /ota-install/)
  }
})

test('an installed copy ahead of the channel asks for a manual restart without a downgrade', async () => {
  const { env } = client()
  env.bridge = async () => ({
    current: 17, version: '0.1.7', installedAhead: true, source: 'checked',
  })
  await env.checkAppUpdate(true)
  assert.equal(env.updateBanner(), '')
  assert.match(env.appUpdateRow(), /⌘Q/)
  assert.doesNotMatch(env.appUpdateRow(), /ota-install|актуальная/)
})
