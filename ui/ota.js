// App updates are independent from the CLI registry and plugin manifests.
const appUpdate = {
  busy: false,
  install: false,
  info: null,
  error: '',
  installError: '',
  bytes: 0,
  stamp: 0,
  source: '',
  preview: false,
  nextOnlineCheck: 0,
}
function updateInfo() {
  const u = appUpdate,
    mock = edition !== 'native' || !s.live
  return mock
    ? {
        version: '0.1.0-preview',
        current: 2,
        available: u.preview
          ? { version: '0.1.1-preview', build: 3, size: android() ? 2540000 : 9770000 }
          : null,
      }
    : u.source && u.source === updateSource() ? u.info : null
}
function appUpdateRow() {
  const u = appUpdate
  const mock = edition !== 'native' || !s.live
  const info = updateInfo()
  const next = offeredUpdate(info)
  const restart = desktop() && next?.restartOnly
  let label = tr("Проверить"),
    note = info ? `${tr("Версия")} ${info.version} · ${info.current}` : '',
    job = 'ota-check',
    disabled = false
  if (u.install && restart) {
    label = tr("Подготовка…")
    note = tr("Проверяю пакет и готовлю перезапуск…")
    disabled = true
  } else if (u.install && next) {
    const percent = appUpdatePercent()
    label = percent === 100 ? tr("Установка…") : percent + '%'
    note = percent < 100
      ? tr('Загружаю обновление')
      : desktop()
        ? tr('Проверяю пакет и готовлю перезапуск…')
        : tr('Пакет загружен')
    disabled = true
  } else if (u.busy) {
    label = tr("Проверяю…")
    disabled = true
  } else if (next) {
    note = `${next.version} · ${next.build} · ${restart ? tr("Уже установлено") : appUpdateSize(next)}`
    label = appUpdateAction(restart)
    job = 'ota-install'
  } else if (desktop() && info?.installedAhead) {
    note = tr("На диске более новая версия. Заверши Riff через ⌘Q и открой снова.")
  } else if (info?.disabled) {
    note = tr("Сборка без канала обновлений")
    label = ''
  } else if (info?.source === 'unavailable') {
    note = `${info.version} · ${tr("Не удалось проверить GitHub. Повтори позже или загрузи обновление из папки через меню Riff.")}`
    label = tr("Повторить")
  } else if (info?.source === 'local') {
    note = `${info.version} · ${tr("Обновления из локальной папки")}`
  } else if (info?.source === 'empty') {
    note = tr("На основном Маке ещё нет пакета")
  } else if (info && u.stamp && !mock) {
    note = `${info?.version || ''} · ${info?.current || ''} · ${tr("актуальная")}`
  }
  if ((u.error || u.installError) && !u.busy) {
    note = u.error || u.installError
    label = next ? tr("Повторить") : tr("Проверить")
  }
  const button = label
    ? `<button data-a="${job}" ${disabled ? 'disabled' : ''} class="ota-action ${next ? 'new' : ''}">${esc(label)}</button>`
    : ''
  return `<div class="pref-static ota-line">${icon('download', 18)}<div class="grow">Riff<small aria-live="polite">${esc(note)}</small></div>${button}</div>`
}
// The same slot is used below the title in chat, Assistant and full-screen
// panels. It owns its own DOM so a download never redraws a conversation.
const updateSlot = '<div id="update-slot" data-independent></div>'

function appUpdateAction(restart) {
  if (restart) return tr("Перезапустить")
  return desktop() ? tr("Обновить и перезапустить") : tr("Обновить")
}
function appUpdateSize(next) {
  return Number(next.size / 1048576).toFixed(1).replace('.', appLanguage === 'ru' ? ',' : '.') + ' ' + tr("МБ")
}
function appUpdatePercent() {
  const size = updateInfo()?.available?.size
  return size > 0 ? Math.max(0, Math.min(100, Math.trunc((100 * appUpdate.bytes) / size))) : 0
}
function offeredUpdate(info = updateInfo()) {
  const next = info?.available
  if (!next || info.disabled || !Number.isSafeInteger(next.build) || next.build <= info.current) return null
  return next
}
function dismissUpdate(build) {
  const next = offeredUpdate()
  if (!next || next.build !== build || appUpdate.install) return
  appUpdate.dismissed = build
  if (edition === 'native' && !(android() && window.CoveAndroid.dismissUpdate?.(nativeTicket, build)))
    remember('update.dismissed', build)
  showUpdates()
}
function updateBanner(next = offeredUpdate()) {
  if (!next) return ''
  const u = appUpdate
  if (u.dismissed === undefined) {
    const saved = android() && window.CoveAndroid.dismissedUpdate?.(nativeTicket)
    u.dismissed = saved || (edition === 'native' ? fromStore('update.dismissed', 0) : 0)
  }
  if (next.build === u.dismissed && !u.install) return ''
  const later = tr("Скрыть до следующей версии")
  const restart = desktop() && next.restartOnly
  const install = appUpdateAction(restart)
  const name = 'Riff ' + esc(next.version)
  const percent = appUpdatePercent()
  const failure = !u.install && u.installError
  const note = u.install
    ? percent === 100 ? tr("Установка…") : tr("Загружаю обновление")
    : failure || tr("Доступно обновление")
  const smallNote = desktop() ? tr("С перезапуском") : tr("Новая версия")
  const detail = restart && !failure
    ? esc(u.install ? tr("Проверяю пакет и готовлю перезапуск…") : tr("Уже установлено"))
    : u.install || failure
    ? esc(note)
    : `<span class="update-wide">${esc(note)}</span><span class="update-short">${esc(smallNote)}</span><span class="update-size"> · ${appUpdateSize(next)}</span>`
  const action = u.install
    ? restart ? '' : `<span class="update-amount">${percent}%</span><div class="update-track" role="progressbar" aria-label="${tr("Загружаю обновление")}" aria-valuenow="${percent}"><i style="width:${percent}%"></i></div>`
    : `<button type="button" class="update-now" data-a="ota-apply:${next.build}" title="${esc(install)}" ${u.busy ? 'disabled' : ''}>
        <span class="update-wide">${failure ? tr("Повторить") : esc(install)}</span><span class="update-short">${failure ? tr("Повторить") : restart ? esc(install) : tr("Обновить")}</span>
      </button>
      <button type="button" class="update-later" data-a="ota-later:${next.build}" aria-label="${later}" title="${later}">${icon('x', 15)}</button>`
  return `<div class="update-banner${failure ? ' update-warning' : ''}" role="group" aria-label="${name}">
    <span class="logo" aria-hidden="true"></span>
    <div class="update-copy" role="status"><strong title="${name}">${name}</strong><div class="update-note">${detail}</div></div>
    <svg class="update-wave" aria-hidden="true" viewBox="0 0 170 56" fill="none" stroke="currentColor">
      <path d="M0 29 C36 29 47 5 80 27 S122 36 170 23"/>
      <path d="M0 29 C34 33 53 -9 83 26 S126 28 170 25"/>
      <path d="M0 29 C39 35 56 -19 87 25 S136 19 170 27"/>
      <path d="M0 29 C39 39 61 -26 90 24 S137 14 170 29"/>
    </svg>
    ${action}
  </div>`
}
function paintUpdateBanner(adjust = false) {
  const el = $('#update-slot')
  if (!el) return
  const next = offeredUpdate()
  document.body.classList.toggle('has-update', !!next)
  if (!next && !el.firstChild) return
  const banner = updateBanner(next)
  if (!banner && !el.firstChild) return
  const thread = adjust && $('.transcript')
  const pos = thread && savePosition(thread)
  if (uiTree.patch(el, banner) && adjust) {
    if (thread) restorePosition(thread, pos, s.assistant ? null : current())
    geometry()
  }
}
function showUpdates() {
  const row = $('.ota-line')
  if (row) row.outerHTML = appUpdateRow()
  paintUpdateBanner(true)
}
function updateSource() {
  return desktop() ? 'local' : mobilePrimary()?.host || ls.peers.find((p) => !p.via)?.host || ''
}
async function checkAppUpdate(explicit = false, localOnly = false) {
  const u = appUpdate
  if (u.busy) return
  const mock = edition !== 'native' || !s.live
  if (mock) {
    if (!explicit) return
    u.preview = true
    u.error = ''
    showUpdates()
    return
  }
  const host = updateSource()
  if (!host) {
    if (explicit) {
      u.error = tr("Подключи основной Mac")
      showUpdates()
    }
    return
  }
  if (
    !explicit &&
    u.source === host &&
    Date.now() - u.stamp < (u.error ? 60000 : desktop() ? 90000 : 300000)
  )
    return
  if (u.source !== host) {
    u.info = null
    u.installError = ''
  }
  u.source = host
  u.busy = true
  u.error = ''
  showUpdates()
  try {
    const refresh = desktop() && !localOnly && (explicit || Date.now() >= u.nextOnlineCheck)
    const result = await bridge({ op: 'ota_check', host, refresh })
    // Retry an unavailable source in five minutes instead of hiding a transient
    // failure for the entire six-hour polling interval.
    if (refresh)
      u.nextOnlineCheck = Date.now() + (result.source === 'unavailable' ? 5 * 60 : 6 * 3600) * 1000
    else if (desktop() && !result.source) result.source = u.info?.source
    if (host !== updateSource()) return
    if (result.available?.build !== u.info?.available?.build ||
        result.available?.restartOnly !== u.info?.available?.restartOnly || explicit) u.installError = ''
    u.info = result
  } catch {
    u.error = tr("Проверка недоступна")
  } finally {
    u.busy = false
    u.stamp = Date.now()
    showUpdates()
  }
}
async function installAppUpdate() {
  const u = appUpdate
  if (u.busy) return
  if (edition !== 'native' || !s.live) {
    u.installError = u.error = tr("Установка доступна в приложении")
    showUpdates()
    return
  }
  const next = offeredUpdate(),
    host = updateSource()
  if (!next || !host || host !== u.source) return checkAppUpdate(true)
  const restart = desktop() && next.restartOnly === true
  u.error = ''
  u.installError = ''
  u.bytes = 0
  u.busy = u.install = true
  showUpdates()
  let reading = false, active = true
  const timer = restart ? null : setInterval(async () => {
    if (reading) return
    reading = true
    try {
      const b = await bridge({ op: 'ota_progress' })
      if (active && b !== u.bytes) {
        u.bytes = b
        showUpdates()
      }
    } catch {
      // A missed progress sample does not cancel the download.
    } finally {
      reading = false
    }
  }, 450)
  try {
    const request = { op: 'ota_prepare', host, build: next.build, sha256: next.sha256 }
    if (restart) request.restartOnly = true
    const prepared = await bridge(request)
    if (desktop() && prepared === true) return // Quitting. Keep the action disabled.
  } catch (e) {
    u.installError = u.error = e.message || tr("Не удалось обновить приложение")
    u.stamp = 0
  } finally {
    active = false
    clearInterval(timer)
  }
  u.busy = u.install = false
  showUpdates()
  // The installed copy or the signed offer can change while preflight runs.
  // Refresh locally so Retry never repeats an obsolete installation request.
  if (desktop() && u.installError) await checkAppUpdate(false, true)
}
window.covePackagesLoaded = async (message) => {
  appUpdate.stamp = 0
  await checkAppUpdate(true, true)
  toast(message)
}
function watchUpdates() {
  const wake = () => {
    if (!document.hidden && s.live) checkAppUpdate()
  }
  setTimeout(wake, 2100)
  setInterval(wake, 30000)
  document.addEventListener('visibilitychange', wake)
}
