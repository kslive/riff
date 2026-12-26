import assert from 'node:assert/strict'
import { pilot } from './pilot.mjs'

const engine = process.argv[2] || 'webkit'
await pilot(engine, async ({ page, goto }) => {
  await goto('dark')
  await page.evaluate(() => {
    document.body.classList.add('mac-mode')
    closePanel()
    s.nav = false
    Object.assign(current(), {
      live: true,
      agentChat: true,
      local: false,
      loaded: 1,
      permission: null,
      question: '',
      draft: '',
    })
  })
  for (const width of [1240, 770, 360]) {
    await page.setViewportSize({ width, height: 820 })
    for (const rows of [1, 2, 45]) {
      const result = await page.evaluate((rows) => {
        const c = current()
        c.messages = Array.from({ length: rows }, (_, i) => ({
          role: i % 2 && i !== rows - 1 ? 'user' : 'assistant',
          text: '**Item** ' + i,
        }))
        Object.assign(c, { working: false, status: 3, activeCommands: [] })
        draw()
        const view = $('.transcript')
        const rect = (selector) => $(selector).getBoundingClientRect()
        const gap = () => Math.round(rect('.composer').top - rect('.real-thread > :last-child').bottom)
        view.scrollTop = 0
        const firstVisible = rect('.real-thread > :first-child').top >= rect('.transcript').top
        view.scrollTop = view.scrollHeight
        const done = gap()
        Object.assign(c, { working: true, status: 1 })
        liveMessages(c)
        const working = gap()
        const statusGap = Math.round(rect('.working-note').top -
          rect('.agent-text:has(+ .working-note)').bottom)
        c.activeCommands = [{ id: 22, title: 'Build', started: Date.now() - 15000 }]
        updateJobs(c)
        const dock = rect('.job-list summary')
        // The dock floats in the existing gap between the status and Stop.
        const space = rect('.working-note .spacer')
        const clear = dock.left >= space.left && dock.right <= space.right &&
          dock.top > rect('.agent-text:has(+ .working-note)').bottom &&
          dock.bottom < rect('.composer').top && gap() === working
        c.activeCommands = []
        updateJobs(c)
        const restored = gap()
        Object.assign(c, { working: false, status: 3 })
        liveMessages(c)
        return { firstVisible, done, working, statusGap, clear, restored, finished: gap() }
      }, rows)
      assert.deepEqual(result, {
        firstVisible: true, done: 12, working: 12, statusGap: 10, clear: true,
        restored: 12, finished: 12,
      }, JSON.stringify({ width, rows, result }))
    }
  }
  console.log(engine, '· Mac chat spacing, short and long history, live status and background commands')
})
