// App updates are independent from the CLI registry and plugin manifests.
const appUpdate = {
  busy: false,
  install: false,
  info: null,
  error: '',
  bytes: 0,
  stamp: 0,
  source: '',
  preview: false,
  nextOnlineCheck: 0,
}
function appUpdateRow() {
  const u = appUpdate,
    mock = edition !== 'native' || !s.live
  const info = mock
    ? {
        version: '0.1.0-preview',
        current: 2,
        available: u.preview
          ? { version: '0.1.1-preview', build: 3, size: android() ? 2540000 : 9770000 }
          : null,
      }
    : u.info
  const next = info?.available
  let label = tr("Проверить"),
    note = info ? `${tr("Версия")} ${info.version} · ${info.current}` : '',
    job = 'ota-check',
    disabled = false
  if (u.install && next) {
    const percent = Math.max(0, Math.min(100, Math.trunc((100 * u.bytes) / next.size)))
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
    note = `${next.version} · ${next.build} · ${Number(next.size / 1048576)
      .toFixed(1)
      .replace('.', appLanguage === 'ru' ? ',' : '.')} ${tr("МБ")}`
    label = desktop() ? tr("Обновить и перезапустить") : tr("Обновить")
    job = 'ota-install'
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
  } else if (u.stamp && !mock) {
    note = `${info?.version || ''} · ${info?.current || ''} · ${tr("актуальная")}`
  }
  if (u.error && !u.busy) {
    note = u.error
    label = next ? tr("Повторить") : tr("Проверить")
  }
  const button = label
    ? `<button data-a="${job}" ${disabled ? 'disabled' : ''} class="ota-action ${next ? 'new' : ''}">${esc(label)}</button>`
    : ''
  return `<div class="pref-static ota-line">${icon('download', 18)}<div class="grow">Riff<small aria-live="polite">${esc(note)}</small></div>${button}</div>`
}
function showUpdates() {
  const row = $('.ota-line')
  if (row) row.outerHTML = appUpdateRow()
  document.body.classList.toggle('has-update', !!appUpdate.info?.available)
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
  if (u.source !== host) u.info = null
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
    u.error = tr("Установка доступна в приложении")
    showUpdates()
    return
  }
  const next = u.info?.available,
    host = updateSource()
  if (!next || !host || host !== u.source) return checkAppUpdate(true)
  u.error = ''
  u.bytes = 0
  u.busy = u.install = true
  showUpdates()
  const timer = setInterval(async () => {
    try {
      const b = await bridge({ op: 'ota_progress' })
      if (u.install && b !== u.bytes) {
        u.bytes = b
        showUpdates()
      }
    } catch {}
  }, 450)
  try {
    await bridge({ op: 'ota_prepare', host, build: next.build, sha256: next.sha256 })
  } catch (e) {
    u.error = e.message || tr("Не удалось обновить приложение")
  } finally {
    clearInterval(timer)
    u.busy = u.install = false
    showUpdates()
  }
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
