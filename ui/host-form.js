// Only the app's main page can request a directory picker. The Swift owner
// retains the actual URL and invitation. The QR occupies a native image view.
const sharing = { page: '', tick: 0, observer: null, folder: false, busy: false }
function shareMessage(op, fields = {}) {
  window.webkit?.messageHandlers?.host?.postMessage({ op, ...fields })
}
function shareButton(label, id, cls = '') {
  return `<button type="button" class="${cls}" data-sharing="${id}">${label}</button>`
}
function shareToggle(key, mark, name, note) {
  return `<label class="host-toggle">${icon(mark, 17)}<span><b>${name}</b><small>${note}</small></span><input type="checkbox" role="switch" name="${key}" checked></label>`
}
function shareDialog(title, page, body) {
  let dlg = $('#sharing')
  if (!dlg) {
    dlg = document.createElement('dialog')
    dlg.id = 'sharing'
    dlg.setAttribute('aria-labelledby', 'sharing-title')
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault()
      closeShare()
    })
    dlg.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Escape') {
        e.preventDefault()
        closeShare()
      }
    })
    dlg.addEventListener('click', (e) => {
      const key = e.target.closest('[data-sharing]')?.dataset.sharing
      if (key) {
        e.preventDefault()
        shareAction(key)
      }
    })
    document.body.append(dlg)
  }
  clearInterval(sharing.tick)
  sharing.observer?.disconnect()
  s.popup = ''
  s.prefs = false
  s.nav = false
  overlay()
  sharing.page = page
  sharing.busy = false
  dlg.dataset.page = page
  dlg.innerHTML = `<header><h2 id="sharing-title" tabindex="-1" autofocus>${esc(title)}</h2>${shareButton(icon('x', 16) + `<span>${tr("Закрыть")}</span>`, 'close', 'share-close')}</header>${body}`
  if (!dlg.open) dlg.showModal()
  dlg.querySelector('h2').focus({ preventScroll: true })
  dlg.scrollTop = 0
  dlg.onanimationend = (e) => {
    if (e.target === dlg) alignShareQR()
  }
  return dlg
}
function closeShare() {
  if (sharing.busy) return
  clearInterval(sharing.tick)
  sharing.observer?.disconnect()
  delete window.riffComputePicked
  shareMessage('close')
  sharing.page = ''
  const dlg = $('#sharing')
  if (dlg) {
    dlg.close()
    dlg.replaceChildren()
  }
}
function shareReady() {
  const form = $('#share-setup')
  if (!form) return
  const local = form.elements.network.selectedOptions[0]?.dataset.kind === 'local'
  $('#share-primary').disabled = local
  $('#share-primary-note').textContent = local
    ? tr("Доступ с других устройств выключен.")
    : tr("Телефон увидит все Маки через этот.")
  $('#share-next').disabled =
    sharing.busy ||
    !sharing.folder ||
    !form.elements.label.value.trim() ||
    form.elements.network.selectedIndex < 0
  $('#share-next').textContent = sharing.busy
    ? tr("Запускаю…")
    : local
      ? tr("Начать работу")
      : tr("Создать приглашение")
}
window.coveSetup = ({ name, interfaces }) => {
  sharing.folder = false
  const options = interfaces
    .map(({ kind, address }, i) => {
      const label =
        kind === 'lan' ? tr("Локальная сеть") : kind === 'tailnet' ? 'Tailscale' : tr("Только этот Mac")
      return `<option value="${i}" data-kind="${['lan', 'tailnet'].includes(kind) ? kind : 'local'}">${esc(label)} · ${esc(address)}</option>`
    })
    .join('')
  const form = shareDialog(
    tr("Настроить этот Mac"),
    'setup',
    `<form id="share-setup">
    <div class="share-fields">
      <label><span>${tr("Имя Мака")}</span><input name="label" required maxlength="54" autocomplete="off" value="${esc(name)}"></label>
      <label><span>${tr("Рабочая папка")}</span>${shareButton(icon('folder', 15) + `<span>${tr("Выбрать папку…")}</span>` + icon('chevron-right', 13), 'folder', 'share-folder')}</label>
      <label><span>${tr("Подключение")}</span><select name="network">${options}</select></label>
    </div>
    <div class="host-grants">
      <label class="host-toggle">${icon('network', 17)}<span><b>${tr("Основной Mac")}</b><small id="share-primary-note"></small></span><input type="checkbox" role="switch" id="share-primary" name="primary" checked></label>
      ${shareToggle('agents', 'square-terminal', tr("Агенты и терминал"), tr("Команды, изменение файлов и обновление CLI."))}
      ${shareToggle('devices', 'smartphone', 'Myness', tr("Симуляторы здесь. Экран и окна на других устройствах."))}
    </div>
    <p class="share-note">${tr("Доступ получат устройства, которые ты подключишь по коду. Отключить их можно в меню Riff.")}</p>
    <p class="share-issue" role="alert"></p>
    <footer>${shareButton(tr("Отмена"), 'close')}<button id="share-next" class="share-main" type="submit" disabled></button></footer>
    </form>`,
  ).querySelector('form')
  form.addEventListener('input', shareReady)
  form.addEventListener('change', shareReady)
  form.onsubmit = (e) => {
    e.preventDefault()
    if (sharing.busy || $('#share-next').disabled) return
    const f = form.elements
    sharing.busy = true
    shareReady()
    shareMessage('start', {
      name: f.label.value.trim(),
      index: f.network.selectedIndex,
      primary: f.primary.checked && !f.primary.disabled,
      agents: f.agents.checked,
      devices: f.devices.checked,
    })
  }
  shareReady()
  if (!interfaces.length) window.coveShareError(tr("Сеть недоступна. Проверь подключение."))
}
window.coveFolderPicked = (label) => {
  if (sharing.page !== 'setup' || !label) return
  const field = $('#sharing .share-folder span')
  sharing.folder = true
  field.textContent = label
  field.title = label
  shareReady()
}
window.coveInvitePending = () => {
  shareDialog(
    tr('Подключить устройство'),
    'pending',
    `<div class="share-invite"><div class="share-ticket">
      <div class="share-qr-status" role="status">${icon('qr-code', 34)}<b>${tr('Создаю QR-код…')}</b></div>
    </div><footer>${shareButton(tr('Отмена'), 'close')}</footer></div>`,
  )
}
window.coveShareError = (message) => {
  sharing.busy = false
  if (sharing.page === 'pending') {
    shareDialog(
      tr('Подключить устройство'),
      'error',
      `<p class="share-issue" role="alert">${esc(message)}</p>
      <footer>${shareButton(tr('Закрыть'), 'close')}${shareButton(tr('Повторить'), 'refresh', 'share-main')}</footer>`,
    )
    return
  }
  if ($('#sharing[open] .share-issue')) {
    $('#sharing .share-issue').textContent = message
    shareReady()
    $('#sharing [data-sharing="refresh"]')?.removeAttribute('disabled')
  } else toast(message)
}
function shareAction(key) {
  if (sharing.busy) return
  if (key === 'close') return closeShare()
  if (key === 'refresh' && sharing.page === 'error') {
    return window.webkit.messageHandlers.host.postMessage('host')
  }
  if (key === 'refresh') {
    sharing.busy = true
    $('#sharing [data-sharing="refresh"]').disabled = true
    $('#sharing .share-issue').textContent = ''
  }
  shareMessage(key)
}
function alignShareQR() {
  const box = $('#sharing[open] .share-qr-space')
  if (!box || sharing.page !== 'invite') return
  const { left, top, width, height } = box.getBoundingClientRect()
  shareMessage('rect', { left, top, width, height })
}
window.coveInvite = ({ name, seconds }) => {
  const dlg = shareDialog(
    tr("Подключить устройство"),
    'invite',
    `<div class="share-invite">
    <div class="share-ticket">
      <div class="share-qr-space" role="img" aria-label="${tr("Одноразовый QR-код")}"></div>
      <div class="share-qr-status" hidden></div>
    </div>
    <div class="share-caption">${icon('monitor', 15)}<b>${esc(name)}</b><span>·</span><time></time></div>
    <p>${tr("Открой Riff на телефоне и отсканируй код. На другом Маке нажми")} <kbd>⌘N</kbd> ${tr("и вставь приглашение.")}</p>
    <p class="share-issue" role="alert"></p>
    <footer>${shareButton(icon('refresh-cw', 14) + tr("Новый QR"), 'refresh')}${shareButton(icon('copy', 14) + tr("Скопировать код"), 'copy')}${shareButton(tr("Готово"), 'close', 'share-main')}</footer>
  </div>`,
  )
  powerPanel.ownerSetting(dlg.querySelector('.share-invite'))
  sharing.observer = new ResizeObserver(alignShareQR)
  sharing.observer.observe($('.share-qr-space'))
  dlg.onscroll = alignShareQR
  const until = Date.now() + seconds * 1000
  function tick() {
    const left = Math.max(0, Math.ceil((until - Date.now()) / 1000))
    if (left === 0) return window.coveInviteEnd(false)
    $('#sharing time').textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0')
  }
  tick()
  sharing.tick = setInterval(tick, 1000)
  alignShareQR()
  requestAnimationFrame(alignShareQR)
}
window.coveInviteEnd = (redeemed) => {
  if (sharing.page !== 'invite') return
  clearInterval(sharing.tick)
  sharing.page = 'ended'
  sharing.observer?.disconnect()
  shareMessage('hide')
  const box = $('#sharing .share-qr-status')
  box.innerHTML =
    icon(redeemed ? 'circle-check' : 'clock', 34) +
    '<b>' +
    (redeemed ? tr("Устройство подключено") : tr("Срок кода истёк")) +
    '</b>'
  box.hidden = false
  $('#sharing time').textContent = redeemed ? tr("Готово") : '0:00'
  $('#sharing [data-sharing="copy"]').disabled = true
}
window.coveInviteCopied = () => {
  const b = $('#sharing [data-sharing="copy"]')
  if (!b) return
  b.innerHTML = icon('check', 14) + tr("Скопировано")
  setTimeout(() => {
    if (b.isConnected) b.innerHTML = icon('copy', 14) + tr("Скопировать код")
  }, 1800)
}
window.coveLocalReady = () => {
  sharing.busy = false
  closeShare()
}
window.addEventListener('resize', () => {
  if (sharing.page === 'invite') alignShareQR()
})
