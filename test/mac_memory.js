// Evaluated by the test-only WKWebView harness. No real messages or RPCs.
function sampleRoom(step) {
  const begin = performance.now()
  if (step === 'room') {
    variant('studio')
    closePanel()
    for (const [k, c] of demos.slice(0, 3).entries()) {
      const messages = []
      for (let i = 0; i < 36; i++) {
        messages.push({ role: 'user', text: 'Диалог ' + k + ' · Поручение №' + (i + 1) })
        for (let j = 0; j < 4; j++) messages.push({ role: 'tool', text: 'Выполнена команда на Маке' })
        messages.push({
          role: 'assistant',
          text:
            '**Проверка ' +
            (i + 1) +
            '**\n\n' +
            'Тестовое сообщение для проверки переключения вкладок. '.repeat(5) +
            '\n\n- Пункт А\n- Пункт Б\n\n`слово`',
        })
      }
      Object.assign(c, {
        live: true,
        agentChat: true,
        messages,
        working: true,
        status: 1,
        question: '',
        hasProgress: true,
        draft: '',
      })
    }
    draw()
  } else if (step === 'stream') {
    const c = current()
    for (let i = 0; i < 60; i++) {
      c.messages.at(-1).text += ' текст'
      if (typeof liveMessages === 'function') liveMessages(c, true)
      else draw()
      void document.querySelector('.transcript').scrollHeight
    }
  } else if (step === 'progress' || step.startsWith('read')) {
    switchChat(demos[(Number(step.slice(4)) || 0) % 3].id)
    openPanel('progress')
    draw()
  } else if (step.startsWith('tasks')) {
    openPanel('tasks')
    draw()
  } else if (step === 'closed') {
    closePanel()
    draw()
  }
  return {
    ms: Math.round((performance.now() - begin) * 10) / 10,
    dom: document.querySelectorAll('*').length,
    items: document.querySelectorAll('.real-thread>.bubble').length,
    frame: !!document.querySelector('#plugslot iframe'),
  }
}
