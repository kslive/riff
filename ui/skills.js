// An open editor belongs to one host and one folder, even when a refresh
// switches the selected chat. Nothing here goes into synced settings or HTML storage.
function skillOffer(p, offer, key) {
  return `<button class="agent-proposal" data-a="skill-review" data-host="${esc(p?.host)}" data-name="${esc(offer.name)}" data-version="${esc(offer.version)}" data-msg="${key}">
    ${icon('book-open', 18)}<span class="grow">${esc(offer.name)}<small>${tr('Предложение агента')}</small></span><span>${tr('Проверить скилл')}</span>${icon('chevron-right', 14)}</button>`
}
function openSkills(p, fromChat = false, offer) {
  if (!p?.snapshot?.localSkills || p.offline) return toast(tr('Скиллы на этом Маке недоступны'))
  const c = !s.assistant && current()?.hostId === p.host ? current() : null
  const panel = (s.skillsUI = {
    host: p.host,
    mac: p.name,
    cwd: cwdOf(c),
    chat: c?.id,
    fromChat,
    items: [],
    busy: false,
    form: null,
    error: '',
    offer,
  })
  s.prefHost = p.host
  s.prefPage = 'skills'
  s.popup = 'settings'
  s.prefs = true
  s.nav = false
  return skillRequest(panel, 'list')
}
function leaveSkillScreen(all = false) {
  const panel = s.skillsUI
  if (panel?.form && !all && !panel.offer) {
    panel.form = null
    panel.error = ''
  } else {
    s.prefPage = ''
    s.skillsUI = null
    if (all || panel?.fromChat) {
      s.popup = ''
      s.prefs = false
    }
  }
  overlay()
}
function canUseSkill(panel) {
  const c = current()
  return (
    !s.assistant &&
    !s.terminal &&
    c?.agentChat &&
    c.hostId === panel.host &&
    panel.chat === c.id &&
    cwdOf(c) === panel.cwd &&
    !c.parent
  )
}
async function skillRequest(panel, action, item, extra = {}) {
  if (panel.busy || panel !== s.skillsUI) return
  const p = macs().find((m) => m.host === panel.host)
  if (!p || p.offline) return toast(tr('Скиллы на этом Маке недоступны'))
  panel.busy = true
  panel.error = ''
  overlay()
  try {
    const data = await rpc(p, {
      type: 'skill_settings',
      cwd: panel.cwd,
      action,
      ...extra,
      ...(item ? { name: item.name, expectedVersion: item.version } : {}),
    })
    if (panel !== s.skillsUI) return
    if (action === 'view') {
      const current = data.draft || data.active
      panel.form = {
        item,
        ...current,
        name: item.name,
        scope: item.scope,
        previous: data.draft && data.active,
      }
    } else {
      panel.items = data.items
      panel.form = null
      if (action === 'list' && panel.offer) {
        const offer = panel.offer
        const row = panel.items.find(
          (r) => r.name === offer.name && r.version === offer.version && r.pending,
        )
        if (row) {
          panel.busy = false
          return await skillRequest(panel, 'view', row)
        }
        panel.offer = null
        panel.error = tr('Этот черновик уже изменён или закрыт. Проверь актуальный список.')
      } else if (action !== 'list' && action !== 'toggle') {
        if (panel.offer) leaveSkillScreen(true)
        toast(
          action === 'save'
            ? tr('Скилл сохранён')
            : action === 'discard'
              ? tr('Черновик отклонён')
              : tr('Скилл удалён'),
        )
      }
    }
  } catch (e) {
    panel.error = hostLabel(e.message) || tr('Не удалось обновить скиллы')
  } finally {
    panel.busy = false
    if (s.skillsUI === panel) {
      overlay()
      if (action !== 'toggle' && $('.preferences-body')) $('.preferences-body').scrollTop = 0
    }
  }
}
function skillAction(action, name, el) {
  if (action === 'open') return openSkills(popupMac())
  if (action === 'review') {
    const { host, name, version } = el.dataset
    return openSkills(
      macs().find((m) => m.host === host),
      true,
      { name, version: Number(version) },
    )
  }
  const panel = s.skillsUI
  if (!panel || panel.busy) return
  const item = panel.items.find((r) => r.name === name)
  const form = panel.form
  if (action === 'list') return skillRequest(panel, 'list')
  if (action === 'new') {
    panel.error = ''
    panel.form = { name: '', scope: 'mac', description: '', instruction: '' }
    overlay()
    $('.preferences-body').scrollTop = 0
    $('[data-skill-field="name"]')?.focus()
    return
  }
  if (action === 'view' && item) return skillRequest(panel, 'view', item)
  if (action === 'toggle' && item?.saved)
    return skillRequest(panel, action, item, { enabled: !item.enabled })
  if (action === 'use' && item?.enabled && canUseSkill(panel)) {
    const c = current()
    leaveSkillScreen(true)
    editDraft(c, '/skill ' + name + ' ' + (c.draft || '').replace(/^\/skill\s+\S+\s*/i, ''))
    return
  }
  if (!form) return
  if (action === 'save') {
    const { scope, description, instruction } = form
    const name = form.name.trim()
    if (!/^[a-z][a-z0-9-]{0,47}$/.test(name) || name.includes('--') || name.endsWith('-'))
      return toast(
        tr('Начни имя с латинской буквы. Используй строчные буквы, цифры и одиночные дефисы.'),
      )
    if (!description.trim() || !instruction.trim())
      return toast(tr('Заполни описание и инструкцию'))
    if (new TextEncoder().encode(instruction.trim()).length > 10240)
      return toast(tr('Сократи инструкцию до 10 КБ'))
    const edit = {
      name,
      scope,
      description,
      instruction,
      expectedVersion: form.item?.version || 0,
    }
    return skillRequest(panel, 'save', null, { edit })
  }
  if (action === 'discard' && form.item?.pending) return skillRequest(panel, action, form.item)
  if (action === 'delete' && form.item?.saved && form.confirm)
    return skillRequest(panel, action, form.item)
  if (action === 'confirm' || action === 'cancel') {
    form.confirm = action === 'confirm'
    overlay()
  }
}
function skillScreen() {
  const panel = s.skillsUI
  if (!panel) return ''
  const { form, items, busy, error, mac, cwd } = panel
  const title = form?.item?.pending
    ? tr('Проверить скилл')
    : form?.item
      ? tr('Изменить скилл')
      : form
        ? tr('Новый скилл')
        : tr('Скиллы')
  const location = esc(cwd || tr('Корневая папка'))
  const status = error ? `<p class="skill-error" role="alert">${esc(error)}</p>` : ''
  const project = cwd ? tr('Только в «{0}»', location) : tr('Только в корневой папке')
  const body = form ? skillEditor(form, project) : skillList(panel, items, project)
  return `<section class="preferences" role="dialog" aria-modal="true" aria-label="${title}">
    <header>${btn('back', 'arrow-left', tr('Назад'))}<b>${title}</b><span class="spacer"></span>
    ${busy ? hint(tr('Загрузка…')) : form ? '' : btn('skill-list', 'refresh-cw', tr('Обновить'))}</header>
    <div class="preferences-body"><div class="pref-content skill-content" aria-busy="${busy}">
    <div class="skill-place">${icon('monitor', 15)}<span>${esc(mac)}</span>${icon('chevron-right', 13)}<span>${location}</span></div>
    ${status}${body}</div></div></section>`
}
function skillList(panel, items, project) {
  const row = (r) => {
    const badge = r.pending ? tr('Черновик') : !r.enabled ? tr('Выключен') : ''
    const use =
      r.enabled && canUseSkill(panel)
        ? act('skill-use:' + r.name, tr('Вставить'), 'skill-insert')
        : ''
    const toggle = r.saved
      ? `<button class="skill-toggle" role="switch" aria-label="${esc(r.name)}" aria-checked="${r.enabled}" data-a="skill-toggle:${esc(r.name)}"><i></i></button>`
      : ''
    return `<div class="skill-row">${act('skill-view:' + r.name, `<span><b>${esc(r.name)}</b>${badge ? hint(badge) : ''}</span><small>${esc(r.description)}</small>`, 'skill-detail')}${use}${toggle}${btn('skill-view:' + r.name, 'chevron-right', tr('Открыть'))}</div>`
  }
  const group = (scope, title) => {
    const rows = items
      .filter((r) => r.scope === scope)
      .sort((a, b) => Number(b.pending) - Number(a.pending) || a.name.localeCompare(b.name))
    return rows.length
      ? `<section><div class="pref-caption"><h2>${title}</h2></div><div class="pref-items">${rows.map(row).join('')}</div></section>`
      : ''
  }
  return `<section><div class="pref-caption"><h2>${tr('Мои скиллы')}</h2>
    ${act('skill-new', icon('plus', 15) + tr('Создать'), 'pref-new')}</div>
    <p class="pref-note">${tr('Скиллы работают с любым агентом на выбранном Маке. Riff подбирает их по описанию. Чтобы выбрать вручную, начни сообщение с /skill и имени.')}</p>
    </section>
    ${group('mac', tr('Все чаты на Маке'))}${group('project', project)}
    ${
      items.length || panel.busy || panel.error
        ? ''
        : `<section class="skill-empty">${icon('notebook-pen', 26)}<h2>${tr('Попроси агента написать скилл')}</h2>
       <p>${tr('«Создай скилл для проверки релиза. Сверяй версию, тесты и список изменений».')}</p>
       <p>${tr('Черновик появится в чате. Проверь его и сохрани.')}</p></section>`
    }`
}
function skillEditor(f, project) {
  const item = f.item
  const input = (key, title, placeholder, limit) =>
    `<label>${title}<input autocomplete="off" spellcheck="false" autocapitalize="off" data-skill-field="${key}" maxlength="${limit}" value="${esc(f[key])}" placeholder="${esc(placeholder)}" ${key === 'name' && item ? 'readonly' : ''}></label>`
  const danger = f.confirm
    ? `<div class="pref-commit">${tr('Удалить скилл из всех чатов этой области?')}${act('skill-cancel', tr('Отмена'), 'cancel-agent')}${act('skill-delete', tr('Удалить'), 'remove-agent')}</div>`
    : `<div class="pref-commit">${act('skill-save', item?.pending && !item?.saved ? tr('Сохранить и включить') : tr('Сохранить'), 'save-agent')}
       ${item?.pending ? act('skill-discard', tr('Отклонить черновик'), 'cancel-agent') : ''}
       ${item?.saved ? act('skill-confirm', tr('Удалить'), 'remove-agent') : ''}</div>`
  return `<section class="skill-editor">
    ${item?.pending ? `<div class="skill-pending">${icon('notebook-pen', 16)}${tr('Проверь предложение агента. До сохранения оно не действует.')}</div>` : ''}
    ${input('name', tr('Имя для /skill'), 'release-check', 48)}
    <label>${tr('Где применять')}<span class="skill-scope"><select data-skill-field="scope">
    <option value="mac" ${f.scope === 'mac' ? 'selected' : ''}>${tr('Все чаты на Маке')}</option>
    <option value="project" ${f.scope === 'project' ? 'selected' : ''}>${project}</option>
    </select>${icon('chevron-down', 16)}</span></label>
    ${input('description', tr('Когда применять'), tr('Проверить готовность релиза'), 240)}
    <label>${tr('Инструкция')}<textarea data-skill-field="instruction" rows="8" placeholder="${tr('Опиши порядок действий и ожидаемый результат')}">${textareaText(f.instruction)}</textarea></label>
    ${f.previous ? `<details><summary>${tr('Сравнить с сохранённой версией')}</summary><p>${esc(f.previous.description)}</p><pre>${esc(f.previous.instruction)}</pre></details>` : ''}
    <p class="pref-note">${tr('Выбранный агент получает текст скилла. Не добавляй пароли и ключи. Права агента остаются прежними.')}</p>
    ${danger}
  </section>`
}
