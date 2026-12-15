import { pilot } from './pilot.mjs'
import assert from 'node:assert/strict'
const engine = process.argv[2] || 'webkit'
await pilot(engine, async ({ page, goto }) => {
  await goto('')
  const result = await page.evaluate(async () => {
    // Only mock descriptors here. No hardware capture, ADB, simulator or provider.
    const chat = current(),
      p = hostOf(chat)
    const result = {}
    const remote = desktopOn(p)
    window.webkit = { messageHandlers: { host: { postMessage() {} }, chrome: { postMessage() {} } } }
    const original = draw
    const requests = []
    const sim = { id: 'ios-a', name: 'iPhone Test', detail: 'iOS', control: false }
    p.snapshot = {
      runs: [],
      simulators: [sim],
      panels: [{ id: 'p1', title: 'Ревью', version: 1 }],
      revision: '1',
    }
    p.local = true
    p.devices = true
    p.desktop = remote
    Object.assign(ls, { peers: [p], runs: [chat] })
    s.live = true
    const oldRpc = rpc
    rpc = async (_, args) => {
      requests.push(args)
      return { same: true }
    }
    draw = () => {}
    openPanel('myness')
    const local = myness()
    result.onlySimulators =
      !local.includes('Весь экран') &&
      !local.includes('app-filter') &&
      !local.includes('app-tile') &&
      !local.includes('Загружаю приложения')
    await refreshOne(p)
    result.noLocalApps = requests[0]?.surfaces === false && !p.desktop
    p.local = false
    p.desktop = remote
    const other = myness()
    result.remoteHasApps =
      other.includes('app-tile') && other.includes('app-filter') && other.includes('Весь экран')
    p.local = true
    closePanel()
    const msg = {
      role: 'notice',
      nonce: 'request-1',
      panel: { key: 'myness', focus: true, platform: 'ios' },
      text: 'Myness',
    }
    chat.messages = [msg]
    chat.draft = ''
    rememberPanelIntent(chat, 'request-1', 'Открой симулятор на этом Маке')
    acceptPanel(chat)
    result.direct =
      s.panel === 'myness' &&
      s.preview &&
      ls.activeDevice?.id === sim.id &&
      ls.activeDevice?.host === p.host
    closePanel()
    acceptPanel(chat)
    result.consumed = !s.panel
    rememberPanelIntent(chat, 'request-2', 'Открой симулятор')
    acceptPanel(chat)
    result.noReplay = !s.panel
    rememberPanelIntent(chat, 'request-1', 'Не открывай симулятор')
    acceptPanel(chat)
    result.noNegatedIntent = !s.panel
    p.snapshot.simulators.push({ ...sim, id: 'ios-b', name: 'iPad' })
    followPanel(chat, '0')
    result.multiple = s.panel === 'myness' && !s.preview
    msg.panel.target = 'iPad'
    followPanel(chat, '0')
    result.byName = s.preview && ls.activeDevice?.id === 'ios-b'
    closePanel()
    p.snapshot.simulators = null
    rpc = async (_, args) =>
      args.type === 'devices' ? [{ ...sim, name: 'iPad', id: 'ios-c' }] : { same: true }
    await followPanel(chat, '0')
    result.coldCatalog = s.preview && ls.activeDevice?.id === 'ios-c'
    closePanel()
    p.snapshot.simulators = null
    const late = followPanel(chat, '0')
    closePanel()
    await late
    result.noStealing = !s.panel && !s.preview
    msg.panel = { key: 'ext.p1', focus: true }
    rememberPanelIntent(chat, 'request-1', 'Покажи плагин Ревью')
    acceptPanel(chat)
    result.customPanel = s.panel === 'ext.p1'
    closePanel()
    msg.panel.key = 'ext.unknown'
    followPanel(chat, '0')
    result.noOtherHost = !s.panel
    draw = original
    rpc = oldRpc
    s.live = false
    return result
  })
  assert(Object.values(result).every(Boolean), JSON.stringify(result))
  console.log(engine, '· local picker, matching, nonce, no replay, panels and Mac scope')
})
