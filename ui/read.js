const markupCache = new Map()
let markupSize = 0
function markupFits(size) {
  return markupCache.size < historyRows && markupSize + size <= 750000
}
// A sequential scan must not evict the next answer it is about to read.
// Only collect the window's keys on pressure, once per paint. If the window
// itself exceeds the budget, render the excess without displacing its peers.
function pruneOnOverflow(visibleTexts) {
  let pruned = false
  return () => {
    if (pruned) return
    pruned = true
    const visible = new Set(visibleTexts())
    for (const [text, markup] of markupCache) {
      if (visible.has(text)) continue
      markupSize -= text.length + markup.length
      markupCache.delete(text)
    }
  }
}
function agentText(text, c, prune) {
  if (!text) return ''
  if (text.includes(':codex-file-citation{'))
    return '<div class="agent-text formatted">' + answers.render(text, resultList(c)) + '</div>'
  let markup = markupCache.get(text)
  if (!markup) {
    markup = '<div class="agent-text formatted">' + answers.render(text) + '</div>'
    const size = markup.length + text.length
    if (size >= 260000) return markup
    if (!markupFits(size)) {
      // A stream delta has no view of its peers. Only a full paint can evict.
      prune?.()
      if (!markupFits(size)) return markup
    }
    markupCache.set(text, markup)
    markupSize += size
  }
  return markup
}
async function readURL(anchor) {
  const url = answers.web(anchor?.dataset.url)
  if (!url) return
  if (appleClient() || android()) {
    try {
      await bridge({ op: 'open_url', url })
    } catch {
      toast(tr("Не удалось открыть ссылку в браузере"))
    }
  } else window.open(url, '_blank', 'noopener,noreferrer')
}
function exampleAnswer() {
  return agentText(
    [
      tr("**Воспроизведение продолжается** при переходе с внешнего экрана на внутренний. Проблема была в том, что плеер создавался заново при каждом изменении ширины."),
      '',
      tr("Сохранил сессию в `PlayerViewModel`. Теперь при раскрытии Fold меняется только расположение элементов."),
      '',
      '```kotlin',
      'val state = player.state.collectAsStateWithLifecycle()',
      'PlayerScreen(state.value, onAction = player::dispatch)',
      '```',
      '',
      tr("| Экран | Проверки | Результат |"),
      '|---|---|---|',
      tr("| Внешний | 8 из 8 | Без пауз |"),
      tr("| Внутренний | 10 из 10 | Без пауз |"),
      '',
      tr("Поворот во время звонка стоит проверить на устройстве. В эмуляторе доступны только [сценарии смены экрана](https://developer.android.com/develop/ui/compose/layouts/adaptive/foldables/learn-about-foldables)."),
    ].join('\n'),
  )
}
