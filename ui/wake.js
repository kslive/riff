// Native state belongs to this Mac, including while its window is closed.
const wakeModes = {
  always: ['Включено', 'Не давать этому Маку засыпать, пока открыт Riff'],
  agent: ['Агент', 'Пока на этом Маке работает агент'],
  off: ['Выключено', 'Использовать настройки сна macOS'],
}
let wakeState = { mode: 'off', active: false, failed: false }
function wakeLabel() {
  const { mode, active, failed } = wakeState
  if (failed) return 'Ошибка'
  if (mode === 'off') return 'Выключено'
  return active ? 'Активно' : 'Ожидание'
}
function wakeButton() {
  if (!macLayout()) return ''
  const { mode, active, failed } = wakeState
  const title =
    'Не давать этому Маку спать · ' +
    wakeModes[mode][0] +
    (mode === 'off' && !failed ? '' : ' · ' + wakeLabel())
  return btn(
    'menu:wake',
    'coffee',
    title,
    'wake-button' +
      (active ? ' is-awake' : mode === 'agent' ? ' is-auto' : '') +
      (failed ? ' failed' : ''),
    14,
  )
}
function wakeMenu() {
  return `<header><b>Не давать Маку спать</b><span role="status">${wakeLabel()}</span></header>
   <div role="radiogroup" aria-label="Режим сна этого Мака">${Object.entries(wakeModes)
     .map(
       ([key, [title, description]]) =>
         `<button role="radio" aria-checked="${key === wakeState.mode}" data-a="wake-mode:${key}"><span></span><div>${title}<small>${description}</small></div></button>`,
     )
     .join('')}</div>`
}
function setWakeMode(mode) {
  if (!Object.hasOwn(wakeModes, mode) || !macLayout()) return
  hidePopup()
  if (desktop()) window.webkit.messageHandlers.chrome.postMessage('wake:' + mode)
  else
    window.riffWakeState(
      mode,
      mode === 'always' || (mode === 'agent' && demos.some((c) => c.status === 0)),
      false,
    )
}
window.riffWakeState = (mode, active, failed) => {
  if (!Object.hasOwn(wakeModes, mode)) return
  wakeState = { mode, active: !!active, failed: !!failed }
  if ($('.wake-button') || s.popup === 'wake') draw()
  if (failed) toast('Не удалось изменить режим сна. Повтори попытку.')
}
