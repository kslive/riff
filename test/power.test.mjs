import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = readFileSync('ui/power/visibility.js', 'utf8')
function setup() {
  const s = { live: true, panel: '', popup: '' }
  const peers = [{ host: 'a', snapshot: { revision: 'r', power: 1 } }]
  const current = () => peers[0]
  return runInNewContext(source + '\n;({s,peers,powerVisible,syncPowerVisibility})', {
    s,
    peers,
    macs: () => peers,
    activeMac: current,
    popupMac: current,
    closePanel: () => {
      s.panel = ''
    },
  })
}
test('Compute requires two distinct connected Macs, never discovery or stored offline entries', () => {
  const { s, peers, powerVisible } = setup()
  assert.equal(powerVisible(), false)
  for (const p of [
    { host: 'b' },
    { host: 'b', snapshot: { runs: [], panels: [] } },
    { host: 'b', snapshot: { revision: 'r' }, offline: true },
    { host: 'b', snapshot: { revision: 'r' }, retrying: true },
    { host: 'b', snapshot: { revision: 'r' }, via: 'gone' },
    { host: 'b', snapshot: { revision: 'r' }, disconnecting: true },
    { ...peers[0] },
  ]) {
    peers.push(p)
    assert.equal(powerVisible(), false)
    peers.pop()
  }
  peers.push({ host: 'b', snapshot: { revision: 'r' }, via: 'a' })
  assert.equal(powerVisible(), true)
  peers.push({ host: 'c', snapshot: { revision: 'r' }, via: 'a' })
  peers[1].offline = true
  assert.equal(powerVisible(), true)
  peers[0].offline = true
  assert.equal(powerVisible(), false)
  peers[0].offline = false
  s.live = false
  assert.equal(powerVisible(), false)
})
test('Drop an open Compute panel and placement menu on disconnection. Never reopen automatically', () => {
  const { s, peers, syncPowerVisibility } = setup()
  peers.push({ host: 'b', snapshot: { revision: 'r' } })
  s.panel = 'power'
  syncPowerVisibility()
  assert.equal(s.panel, 'power')
  peers.pop()
  syncPowerVisibility()
  assert.equal(s.panel, '')
  s.popup = 'placement'
  s.editingPlugin = 'power'
  syncPowerVisibility()
  assert.equal(s.popup, 'plugins')
  assert.equal(s.editingPlugin, '')
  peers.push({ host: 'b', snapshot: { revision: 'r' } })
  syncPowerVisibility()
  assert.equal(s.panel, '')
})
