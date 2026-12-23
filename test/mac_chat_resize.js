// Native WebKit, synthetic history only. No live sessions or host transport.
(() => {
  const c = demos[0], host = demoMacs[0]
  const paragraphs = (i) => ('Line ' + i + ' with several words that should wrap at different widths. ').repeat(6)
  const table = '| Item | Details |\n| --- | --- |\n' +
    Array.from({ length: 20 }, (_, i) => '| ' + i + ' | ' + paragraphs(i) + ' |').join('\n')
  Object.assign(host, {
    local: false,
    snapshot: { chats: [], runs: [], placements: { progress: { place: 'right' } } },
  })
  Object.assign(c, {
    live: true, local: false, agentChat: true, remote: 'chat-resize',
    working: true, status: 1, loaded: 1, turnRev: 1, page: 0, draft: '',
    permission: null, question: '',
    activeCommands: [1, 2].map((id) => ({ id, title: 'Command ' + id, started: Date.now() - 4000 })),
    messages: Array.from({ length: 600 }, (_, i) => ({
      role: i % 12 === 0 ? 'user' : i % 4 === 0 ? 'tool' : 'assistant',
      text: i === 451 ? table : i % 4 === 0 ? 'Check ' + i : paragraphs(i),
      item: i,
    })),
  })
  Object.assign(ls, { peers: [host], runs: [c], starting: false })
  Object.assign(s, {
    live: true, id: c.id, enterChat: c.id, hostId: host.host, panel: '',
    left: false, view: 'solo', dark: true, scale: 13 / 12,
  })
  refreshAll = () => {}
  rpc = async () => ({ same: true })
  draw()
  const view = $('.transcript'), body = $('.real-thread')
  const row = body.querySelectorAll('tbody tr')[12]
  const offset = () => row.getBoundingClientRect().top - view.getBoundingClientRect().top
  let reading, paragraph
  window.readTable = () => {
    view.scrollTop += offset() + 8
    reading = offset()
  }
  window.readParagraph = () => {
    c.messages[465].text = paragraphs('continuous').repeat(180)
    liveMessages(c)
    const text = body.querySelector('[data-msg="' + c.id + '-465"] p').firstChild
    paragraph = () => {
      const range = document.createRange()
      range.setStart(text, 30000)
      range.collapse(true)
      return range.getBoundingClientRect().top - view.getBoundingClientRect().top
    }
    view.scrollTop += paragraph() - 3
  }
  window.checkChat = () => {
    const delta = ' next fragment'.repeat(12)
    c.messages.at(-1).text += delta
    liveMessages(c, true, delta)
    if (view !== $('.transcript') || body !== $('.real-thread') || !row.isConnected)
      return 'Replaced live conversation'
    if ($$('.job-row').length !== 2 || body.childElementCount > 301) return 'Lost dock or history window'
    if (view.clientHeight < 120 || view.scrollTop < 1 || view.scrollTop + view.clientHeight > view.scrollHeight + 1)
      return 'Invalid scroll bounds'
    if (paragraph) {
      if (Math.abs(paragraph()) > 60) return 'Lost paragraph by ' + paragraph()
    } else if (reading === undefined) {
      if (endDistance(view) > 2 || !$('[data-a="latest"]').hidden) return 'Lost tail by ' + endDistance(view)
    } else if (Math.abs(offset() - reading) > 3 || $('[data-a="latest"]').hidden)
      return 'Lost table row by ' + (offset() - reading)
    return ''
  }
})()
