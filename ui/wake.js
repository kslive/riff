// Native state belongs to this Mac, including while its window is closed.
const wakeModes = {
  get always(){return [tr("Включено"), tr("Не давать этому Маку засыпать, пока открыт Riff")]},
  get agent(){return [tr("Агент"), tr("Пока на этом Маке работает агент")]},
  get off(){return [tr("Выключено"), tr("Использовать настройки сна macOS")]},
}
let wakeState = { mode: 'off', active: false, failed: false }
function wakeLabel() {
  const { mode, active, failed } = wakeState
  if (failed) return tr("Ошибка")
  if (mode === 'off') return tr("Выключено")
  return active ? tr("Активно") : tr("Ожидание")
}
function wakeButton() {
  if (!macLayout()) return ''
  const { mode, active, failed } = wakeState
  const title =
    tr("Не давать этому Маку спать · ") +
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
  return `<header><b>${tr("Не давать Маку спать")}</b><span role="status">${wakeLabel()}</span></header>
   <div role="radiogroup" aria-label="${tr("Режим сна этого Мака")}">${Object.entries(wakeModes)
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
  if (failed) toast(tr("Не удалось изменить режим сна. Повтори попытку."))
}
