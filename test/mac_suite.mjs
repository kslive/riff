// The Mac release suite uses the real browser engine against isolated fixtures.
// No phone bridge, emulator, external model requests or live user workspace.
import { spawnSync } from 'node:child_process'
const suites = [
  'welcome',
  'workspace-flow',
  'language',
  'sharing',
  'mac_layout',
  'mac_transitions',
  'mac_sections',
  'folder_activity',
  'mac_popovers',
  'mac_general',
  'mac_wake',
  'mac_agents',
  'mac_icons',
  'mac_present',
  'power',
  'myness_access',
  'mac_files',
  'html_scroll',
  'mac_visuals',
  'effort',
  'permissions',
  'voice',
  'streaming',
  'mac_stream',
  'mac_chat_spacing',
  'chat_history',
  'progress_layout',
  'update_banner',
  'continuity',
  'extensions',
  'plugin_metrics',
  'flows',
  'live',
]
const failures = []
for (const engine of ['webkit', 'chromium']) {
  for (const name of suites) {
    console.log(`\n[${engine}] ${name}`)
    const result = spawnSync(process.execPath, [`test/${name}.mjs`, engine], {
      env: { ...process.env, COVE_DESKTOP_ONLY: '1' },
      stdio: 'inherit',
    })
    if (result.error) throw result.error
    if (result.status !== 0) failures.push(engine + '/' + name)
  }
}
if (failures.length) throw Error('Failed suites: ' + failures.join(', '))
console.log('Passed ' + suites.length + ' desktop suites in both engines')
