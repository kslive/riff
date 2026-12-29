let toastId, drag, viewportTimer
function toast(t) {
  const box = $('#toast')
  const message = String(t || '').trim()
  if (!message || (box.dataset.text === message && box.dataset.visible === 'yes')) return
  clearTimeout(toastId)
  box.dataset.text = message
  const error = /не удалось|ошибка|недоступ|не найден|нет связи|нет ответа|отклонен|повтори/i.test(
    message,
  )
  const success = /сохранен|скопирован|готово|сохранён|подключен|добавлен|обновлен|доставлен/i.test(
    message,
  )
  box.dataset.type = error ? 'error' : success ? 'success' : 'info'
  box.innerHTML =
    icon(error ? 'circle-alert' : success ? 'check' : 'info', 15) + '<span>' + esc(message) + '</span>'
  box.setAttribute('role', error ? 'alert' : 'status')
  requestAnimationFrame(() => {
    box.dataset.visible = 'yes'
  })
  toastId = setTimeout(
    () => {
      box.dataset.visible = 'no'
      toastId = setTimeout(() => {
        box.textContent = ''
      }, 210)
    },
    error ? 4400 : 2400,
  )
}
function back() {
  if ($('.photo-viewer[open]')) {
    $('.photo-viewer[open]').close()
    return true
  }
  if (recording && localSpeech()) {
    endDictation(true)
    return true
  }
  if ($('#commands')) {
    clearSlash(true)
    return true
  }
  if (s.popup) {
    hidePopup()
    return true
  } else if (s.nav) s.nav = false
  else if (s.preview) {
    s.preview = false
    ls.activeDevice = null
  } else if (s.terminal?.max) s.terminal.max = false
  else if ((s.terminal || selectedDoc()) && !getLayout().full) returnToThread()
  else if (s.full && !small()) s.full = false
  else if (s.panel) closePanel()
  else if (s.voice) s.voice = false
  else if (s.assistant) {
    leaveAssistant()
    return true
  } else if (s.terminal) {
    s.terminal = null
    if (small()) s.nav = true
  } else return false
  draw()
  return true
}
function growDraft(el) {
  const button = el.closest('.composer')?.querySelector('[data-a="send"]')
  const c = current()
  if (button) button.disabled = !!c?.submitting || readingFiles(c) || (!el.value.trim() && !c?.files?.length)
  if (el.id === 'assistant-note') updateHubButton(el)
  // Measure before either the queue or the textarea changes the viewport.
  // Growing the composer is different from receiving more text while typing.
  const view = el.id === 'draft' && c?.agentChat ? $('.transcript') : null
  const pinned = atThreadEnd(view)
  const top = view?.scrollTop
  if (el.id === 'draft' && c?.agentChat) syncQueue(c)
  const shape = [el.value, el.clientWidth, s.scale].join('|')
  if (el.__shape !== shape || !el.style.height) {
    el.__shape = shape
    const pos = el.scrollTop
    el.style.height = 'auto'
    const height = Math.min(el.scrollHeight, 128)
    el.style.height = height + 'px'
    if (pos && height === 128) el.scrollTop = pos
  }
  // Measuring at height:auto temporarily shrinks the draft. The browser
  // may clamp scrollTop even if the final height has not changed.
  if (pinned) {
    if (endDistance(view) > 1) view.scrollTop = view.scrollHeight
  } else if (view && view.scrollTop !== top) view.scrollTop = top
}
function action(a, anchor) {
  let [k, v] = a.split(':'),
    n = Number(v),
    c = current(),
    p = s.terminal?.p || hostOf(c)
  let bottom = false
  if (['menu', 'usage', 'create', 'pair', 'host-chats', 'quality', 'terminal', 'machine'].includes(k))
    popupOrigin(a, anchor)
  if (k === 'send-now') {
    // The touch button is only for the draft, even if a queue arrived during the tap.
    if (!c?.queued && !c?.queueItems?.length) return sendImmediate(c)
    return
  }
  if (k.startsWith('queue-')) return changeQueue(c, k.slice(6), v)
  if (k === 'wake-mode') return setWakeMode(v)
  if (k === 'agent-offer') return editProposedProfile(anchor)
  if (k.startsWith('skill-')) return skillAction(k.slice(6), v, anchor)
  if (k === 'photo-open') return openPhoto(anchor)
  if (k.startsWith('figure-')) return visualAction(k, anchor)
  if (k.startsWith('job-')) return jobAction(a)
  if (k === 'latest') return jumpLatest()
  if (k === 'message-reply') return selectReply(n)
  if (k === 'cancel-reply') return selectReply(null)
  if (k === 'quote-jump') return jumpToReply(n)
  if (k === 'recover-draft') return recoverDraft(v)
  if (k === 'paused-results' && c?.failed && resultList(c).length) return showResults()
  if (k === 'limit-continue') return saveLimitControl(anchor, c)
  if (k === 'limit-default') return saveLimitControl(anchor)
  if (k === 'retry-panel') return retryPanel()
  if (k === 'panel-link') return followPanel(c, v)
  if (k === 'copy-trace')
    return clipboardPut(anchor.closest('.trace-part').querySelector('pre').textContent, tr("Скопировано"))
  if (k === 'retry-trace') return loadTrace(anchor.closest('details[data-trace]'))
  if (k === 'ota-check') return checkAppUpdate(true)
  if (k === 'ota-install') return installAppUpdate()
  if (k === 'ota-apply') return offeredUpdate()?.build === n ? installAppUpdate() : checkAppUpdate(true)
  if (k === 'ota-later') return dismissUpdate(n)
  if (k === 'retry-body' && c?.bodyRetryAt) {
    c.bodyRetryAt = null
    liveMessages(c)
    return loadBody(c)
  }
  if (k === 'retry-history') return loadHistory(c, true)
  if (k === 'read-url') return readURL(anchor)
  if (k === 'copy-snippet')
    return clipboardPut(
      anchor?.closest('.snippet')?.querySelector('pre code')?.textContent,
      tr("Код скопирован"),
    )
  if (k.startsWith('hub-')) return hubAction(k, v, anchor)
  if (k.startsWith('doc-')) return docAction(k, v, c)
  if (k.startsWith('usage') || k === 'pin-limit') return doUsage(k, v)
  if (k === 'reset') {
    location.reload()
    return
  }
  if (k === 'offer-open' || k === 'offer-decline') return terminalDecision(c, v, k === 'offer-open')
  if (k === 'dictate-reply') return nativeVoice(v)
  if (k === 'finish-reply') return endDictation(false)
  if (k === 'respond')
    return respondToQuestion(s.assistant ? assistantPermission() : c, v, a.split(':')[2])
  if (k === 'decision')
    return resolvePermission(s.assistant ? assistantPermission() : c, a.split(':')[2], v === 'yes')
  if (k.startsWith('team-')) return teamChange(k, v, c, anchor)
  if (
    k.startsWith('file-') ||
    ['branch-ok', 'copy-branch', 'pick-model', 'set-access', 'select-branch'].includes(k)
  )
    return fieldAction(k, v, c, anchor)
  if (k === 'command') return executeCommand(v)
  if (k === 'create-profile') {
    s.prefHost = macs()[s.creating]?.host
    s.nav = false
    s.profileForNew = true
    return preferenceAction('prefs', 'edit')
  }
  if (k === 'copy-invite-command') return clipboardPut(inviteShellCommand, tr("Команда скопирована"))
  if (k === 'join-server') return pairHost(v, anchor)
  if (k === 'group-switch') return switchGroupMember(c, v)
  if (k === 'catalog-refresh') return rescanAgents(popupMac(), anchor)
  if (k.startsWith('catalog-')) return pickerAction(k, v, anchor)
  if (k === 'model-reset') {
    const target = effortTarget(anchor)
    if (!target) return
    const caps = modelCaps(target)
    if (!caps.efforts.includes(target.effort)) target.effort = ''
    if (!speedAllowed(caps, target.serviceTier)) target.serviceTier = ''
    target.overrides = { ...target.overrides, effort: target.effort, serviceTier: target.serviceTier }
    changedEffort(target)
    return overlay()
  }
  if (k === 'model-speed') {
    const target = effortTarget(anchor)
    if (!target || !v || !speedAllowed(modelCaps(target), v)) return
    target.serviceTier = v
    target.overrides = { ...target.overrides, serviceTier: v }
    for (const button of anchor.closest('.speed-options').querySelectorAll('button'))
      button.setAttribute('aria-pressed', String(button === anchor))
    changedEffort(target)
    if (catalogUI?.mode === 'assistant') draw()
    return
  }
  if (k === 'model-fast') {
    const target = effortTarget(anchor)
    if (!target || !modelCaps(target).fast) return
    target.serviceTier = target.serviceTier === 'priority' ? 'default' : 'priority'
    target.overrides = { ...target.overrides, serviceTier: target.serviceTier }
    anchor?.setAttribute('aria-pressed', String(target.serviceTier === 'priority'))
    changedEffort(target)
    if (catalogUI?.mode === 'assistant') draw()
    return
  }
  if (k === 'mode' || k === 'effort') {
    if (!c) return
    if (k === 'mode') {
      c.plan = v === 'plan'
      if (c.plan) c.delegate = false
    } else {
      c.effort = v === 'auto' ? '' : v
    }
    c.overrides = {
      ...c.overrides,
      [k === 'mode' ? 'plan' : 'effort']: k === 'mode' ? c.plan : c.effort,
    }
    if (k === 'effort') savePendingChoice(c)
    s.popup = ''
    draw()
    $('#draft')?.focus()
    return
  }
  if (k.startsWith('cli-')) return cliAction(k, v, a.split(':')[2])
  if (k.startsWith('cwd-')) return directoryAction(k, v, c)
  if (k.startsWith('my-')) return myAction(k, v)
  if (k.startsWith('lib-')) return libraryAction(a, anchor)
  if (k === 'back') return back()
  if (k === 'prefs' || k.startsWith('profile-') || k === 'voice-mode' || k === 'voice-send' || k === 'voice-lang' || k === 'alerts')
    return preferenceAction(k, v, a.split(':')[2])
  if (k === 'menu') {
    s.askBranch = null
    if (v === 'updates') {
      s.cliConfirm = null
      s.cliAll = false
    }
    if (v === 'settings') {
      checkAppUpdate()
      s.profileForNew = false
      s.prefPage = ''
      s.prefs = true
      s.prefHost = activeMac()?.host
      s.nav = false
    } else if (!s.popup) s.prefs = false
    if (['agents', 'models', 'profiles'].includes(v)) s.creating = macs().indexOf(popupMac())
    if (s.popup === v) return hidePopup()
    if (v === 'cwd') return browseFolders(c, pathParent(cwdOf(c)))
    s.popup = v
    overlay()
    if (v === 'hubTargets') $('#hub-search')?.focus()
    return
  }
  if (k === 'dismiss' || k === 'plugin-back') return hidePopup()
  if (k === 'chat-pin') {
    s.popup = ''
    return togglePin(p, 'chats', c?.remote || c?.id)
  }
  if (k === 'model-pin') return togglePin(popupMac(), 'models', popupMac()?.profiles[n]?.id)
  if (k === 'pref-host') {
    s.prefHost = macs()[n]?.host
    overlay()
    return
  }
  if (k === 'motion' && Object.hasOwn(motionOptions, v)) {
    s.popup = ''
    s.motion = v
    remember('motion', v)
    draw()
    return
  }
  if (k === 'theme' || k === 'font') {
    if (k === 'theme') {
      s.dark = !!n
      remember('dark', s.dark)
    } else {
      s.scale = macLayout()
        ? Math.max(10, Math.min(19, Math.round(s.scale * 12) + n)) / 12
        : Math.min(1.4, Math.max(0.9, Math.round((s.scale + n * 0.1) * 10) / 10))
      remember('scale', s.scale)
    }
    draw()
    return
  }
  if (k === 'place-plugin') {
    if (v === 'power' && !powerVisible(popupMac())) return
    s.editingPlugin = v
    s.popup = 'placement'
    overlay()
    return
  }
  if (k === 'place') return setPlacement({ place: v })
  if (k === 'expand') return setPlacement({ full: !!n })
  if (s.prefs && s.popup && ['toggle', 'voice'].includes(k)) {
    visitMac(popupMac())
    c = current()
    p = activeMac()
  }
  if (
    ![
      'machine',
      'pair',
      'create',
      'join',
      'scan',
      'disconnect',
      'forget-confirm',
      'nearby',
      'host',
    ].includes(k)
  )
    s.prefs = false
  s.popup = ''
  if (k === 'variant') variant(v)
  else if (k === 'device') setDevice(v)
  else if (k === 'dark') {
    s.dark = !s.dark
    remember('dark', s.dark)
  } else if (k === 'scale') {
    s.scale = s.scale > 1.16 ? 1 : s.scale + 0.1
    remember('scale', s.scale)
  } else if (k === 'left') {
    if (s.nav) s.nav = false
    else if (small() || (s.panel && !s.full && width() < 1040)) {
      s.nav = true
      s.left = true
    } else {
      s.left = !s.left
      s.view = s.left ? 'studio' : 'solo'
    }
  } else if (k === 'clear') {
    s.search = ''
  } else if (k === 'fold') {
    const id = macs()[n].host
    s.folded.has(id) ? s.folded.delete(id) : s.folded.add(id)
  } else if (k === 'chat') {
    switchChat(v)
  } else if (k === 'host-chats') {
    s.target = n
    s.popup = 'hostChats'
  } else if (k === 'machine') {
    s.target = n
    s.popup = 'host'
  } else if (k === 'toggle') {
    if (s.panel === v && !s.nav) {
      closePanel()
    } else openPanel(v, placement(v).full)
    s.view = v === 'tasks' ? 'board' : 'studio'
  } else if (k === 'full-current') {
    if (!s.panel) openPanel('progress', true)
    else s.full = true
  } else if (k === 'question') {
    openPanel('progress')
    s.ask = true
    frameKind = ''
  } else if (k === 'all') {
    openPanel('progress')
    s.all = true
    frameKind = ''
  } else if (k === 'close') {
    closePanel()
    s.view = 'studio'
  } else if (k === 'full') {
    if (s.panel !== 'tasks') s.full = !s.full
  } else if (k === 'steps') {
    s.actionsOpen = !s.actionsOpen
  } else if (k === 'voice') {
    if (edition === 'native') {
      draw()
      return nativeVoice()
    }
    if (s.terminal?.max) s.terminal.max = false
    s.voice = true
  } else if (k === 'voiceok' || k === 'voicecancel') {
    if (edition === 'native') return endDictation(k === 'voicecancel', 'edit')
    s.voice = false
    if (k === 'voiceok' && c) c.draft = tr("Покажи плеер на планшете")
  } else if (k === 'send') {
    if (readingFiles(c)) return
    if (c && submitCommand(c)) return
    if (!c?.draft.trim() && !c?.files?.length) return
    if (c.agentChat) return sendTurn(c)
    if (c.live) return giveAnswer(c, c.rev, c.draft.trim()).catch((e) => toast(e.message))
    if (requestsWorkers(c)) teamExample(c, requestedProfiles(c), false)
    c.delegate = false
    const files = c.files?.map((f) => f.name).join(' · ')
    const lineText = [c.draft.trim(), files].filter(Boolean).join('\n')
    c.messages.push(lineText)
    c.files = []
    if (c.sample && !c.fromChat && c.messages.length === 1) c.title = lineText.slice(0, 42)
    c.draft = ''
    bottom = true
    c.updated = Date.now()
  } else if (k === 'play' || k === 'next' || k === 'previous' || k === 'louder') {
    if (k === 'play') s.playing = !s.playing
    if (k === 'louder') s.muted = !s.muted
    if (k === 'next' || k === 'previous') s.player = (s.player + (k === 'next' ? 1 : 2)) % 3
    sound()
  } else if (k === 'mh') {
    visitMac(macs()[n])
    openPanel('myness')
    s.preview = false
  } else if (k === 'viewer') {
    openPanel('myness', true)
    s.sim = 0
    s.preview = true
  } else if (k === 'from-view') {
    s.preview = false
    s.sim = 0
    ls.activeDevice = null
  } else if (k === 'dev') {
    if (peer() && $('.myness')) myState(peer()).scroll = $('.myness').scrollTop
    if (s.live) {
      ls.activeDevice = ls.devices[n]
      if (!ls.activeDevice || ls.activeDevice.host !== peer()?.host) return
      if (ls.activeDevice.host !== activeMac()?.host) return
    }
    s.preview = true
    s.sim = n
  } else if (k === 'reload-devices') {
    if (s.live && peer()) return refreshOne(peer(), true).then(syncMyness)
  } else if (k === 'term-hide' || (k === 'terminal' && s.terminal)) returnToThread(c)
  else if (k === 'terminal' || k === 'create') {
    s.newFolder = ''
    const target = macs()[n] || p
    if (!target) return action('pair')
    s.creating = macs().indexOf(target)
    const shell = target.profiles.find((f) => f.id === 'shell')
    if (k === 'terminal' && shell) openTerminal(target, shell)
    else if (k === 'terminal') {
      overlay()
      return toast(tr("Терминал выключен на ") + target.name)
    } else s.popup = 'profiles'
  } else if (k === 'resume') {
    const t = Array.from(ls.sessions.values()).find((t) => String(t.sid) === v)
    if (t) openTerminal(t.p, t.profile)
  } else if (k === 'run') {
    const target = macs()[s.creating] || p,
      profile = target.profiles[n]
    if (!profile || profile.id === 'shell') return
    s.prefs = false
    if (s.live && profile.tools) return startAgent(target, profile)
    if (!s.live) return sampleChat(target, profile, a.split(':')[2] || 0)
  } else if (k === 'agent-stop') return stopAgent(c)
  else if (k === 'key') return keyTerminal(v)
  else if (k === 'end') {
    if (!s.terminal) return
    if (!s.terminal.live || s.terminal.closed) return endTerminal()
    popupOrigin(a, anchor)
    s.popup = 'endTerminal'
    return overlay()
  } else if (k === 'end-confirm') return endTerminal()
  else if (k === 'pair') {
    s.popup = 'pair'
    s.nav = false
    discover()
  } else if (k === 'join') {
    s.popup = 'pair'
    return pairHost()
  } else if (k === 'scan') {
    if (!$('#join-code')) {
      s.popup = 'pair'
      s.nav = false
      overlay()
    }
    s.popup = 'pair'
    if (!android()) return toast(tr("Сканирование доступно в приложении Riff"))
    return window.CoveAndroid.scan(nativeTicket)
  } else if (k === 'host') {
    if (!desktop()) return toast(tr("Выбор папки доступен в приложении для Mac"))
    overlay()
    return window.webkit?.messageHandlers.host.postMessage('host')
  } else if (k === 'disconnect') {
    s.popup = 'disconnect'
    return overlay()
  } else if (k === 'forget-confirm') {
    s.popup = 'disconnect'
    return disconnect(macs()[s.target])
  } else if (k === 'refresh') return refreshAll().then(() => toast(tr("Состояние проверено")))
  else if (k === 'nearby') return describeMac(n)
  else return
  draw()
  if (bottom && $('.transcript')) {
    $('.transcript').scrollTop = 1e7
    $('#draft')?.focus()
  }
}
function start() {
  libraryEvents()
  setInterval(tickJobs, 1000)
  document.addEventListener('pointerdown', (e) => {
    const box = $('.job-list[open]')
    if (box && !box.contains(e.target)) box.open = false
  })
  fieldEvents()
  loadDemoProfiles()
  initNative()
  syncNativeLanguage()
  launchConfig()
  s.used = fromStore('used', false)
  s.scale = fromStore('scale', 1)
  draw()
  document.addEventListener('pointerdown', (e) => {
    if ($('#commands') && !e.target.closest('#commands,#draft')) clearSlash(true)
  })
  document.addEventListener('change', (e) => {
    if (e.target.id === 'app-language') return changeLanguage(e.target.value)
    if (e.target.id === 'omp-group') return chooseGroup(e.target.value)
    if (e.target.id === 'effort-range') {
      if (e.target.tagName === 'SELECT') changeEffort(e.target)
      if (catalogUI?.mode === 'assistant') draw()
    }
  })
  document.addEventListener('pointerover', hoverCatalog)
  document.addEventListener('focusin', hoverCatalog)
  document.addEventListener('click', (e) => {
    const target = e.target.closest('[data-a]')
    if (target && !target.disabled) {
      if (target.dataset.a === 'send' && (e.metaKey || e.ctrlKey) && current()?.agentChat)
        return sendImmediate(current())
      action(target.dataset.a, target)
    }
  })
  document.addEventListener('input', (e) => {
    const el = e.target
    uiTree.dirty(el)
    if (el.id === 'omp-group-label') return groupInput(el)
    if (el.id === 'effort-range' && el.tagName === 'INPUT') return changeEffort(el)
    if (el.id === 'assistant-note') {
      const r = assistantRoom()
      if (r?.retry?.restored) r.retry.restored.edited = true
      if (r) r.text = el.value
      growDraft(el)
      return
    }
    if (el.id === 'chat-name') {
      s.chatName = el.value
      return
    }
    if (el.id === 'app-filter') return myInput(el.value)
    if (el.id === 'hub-search') {
      $('.hub-results').innerHTML = targetOptions(s.routeList || [], el.value)
      return
    }
    if (el.id === 'queue-text') {
      const edit = current()?.queueEdit
      if (edit) edit.text = el.value
      return
    }
    if (el.id === 'provider-reply') {
      providerDrafts.set(el.dataset.request, el.value)
      return
    }
    if (el.id === 'worker-answer') {
      const m = workersOf(current()).find((m) => (m.questionPending || m.status === 0) && m.question && !m.permission)
      if (m) m.replyDraft = el.value
      return
    }
    if (el.id === 'find-directory') {
      $$('.cwd-line').forEach(
        (v) => (v.hidden = !v.textContent.toLowerCase().includes(el.value.toLowerCase().trim())),
      )
      positionPopup()
      return
    }
    if (el.id === 'find-project' || el.id === 'find-branch') {
      $$(el.id === 'find-project' ? '.project-item' : '.branch-row').forEach(
        (v) => (v.hidden = !v.textContent.toLowerCase().includes(el.value.toLowerCase())),
      )
      return
    }
    if (el.dataset.skillField && s.skillsUI?.form) {
      s.skillsUI.form[el.dataset.skillField] = el.value
      return
    }
    if (el.dataset.profileField && s.profileEdit) {
      if (el.dataset.profileField === 'base') {
        const f = profileTemplates(popupMac(), s.profileEdit.tools).find((v) => v.id === el.value)
        if (!f) return
        s.profileEdit.base = f.id
        s.profileEdit.model = f.model || f.models?.[0] || ''
        overlay()
      } else s.profileEdit[el.dataset.profileField] = el.value
      return
    }
    if (el.id === 'draft' && current()) {
      delete el.__entryValue
      if (current().retry?.restored) current().retry.restored.edited = true
      current().draft = el.value
      growDraft(el)
      commandMenu(el, true)
      updateJump($('.transcript'))
    } else if (el.id === 'find') {
      s.search = el.value
      $('#tree').innerHTML =
        macs().map(macList).join('') || `<div class="empty-row">${tr("Совпадений нет")}</div>`
    }
  })
  document.addEventListener('keydown', (e) => {
    if (e.target.closest?.('.chat-visual dialog.large')) return
    if (e.isComposing || e.keyCode === 229) return
    if (e.target.id === 'queue-text') {
      if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault()
        if (!e.repeat) action(e.key === 'Escape' ? 'queue-cancel' : 'queue-save')
      }
      return
    }
    if (
      e.key === 'Enter' &&
      !e.shiftKey &&
      !e.altKey &&
      (e.metaKey || e.ctrlKey) &&
      current()?.agentChat
    ) {
      const inQueue = e.target === document.body || e.target.closest?.('#chat-queue')
      if (
        e.target.id === 'draft' ||
        (inQueue && !s.popup && !s.terminal && $('#chat-queue .queue-now')?.offsetWidth)
      ) {
        e.preventDefault()
        if (!e.repeat) sendImmediate(current())
        return
      }
    }
    if (catalogKeys(e) || commandKeys(e)) return
    if (e.key === 'Escape' && $('.job-list[open]')) {
      e.preventDefault()
      $('.job-list[open]').open = false
      return
    }
    if (e.key === 'Escape' && (s.popup || s.nav || !e.target.closest('#tty'))) {
      e.preventDefault()
      if (!s.popup && !s.nav && !s.voice && $('.reply-banner') &&
          e.target.closest('.composer')) return selectReply(null)
      return back()
    }
    if (e.key === 'Enter' && e.target.id === 'assistant-note' && !e.shiftKey) {
      e.preventDefault()
      return sendAssistant()
    }
    if (e.key === 'Enter' && e.target.id === 'provider-reply') {
      e.preventDefault()
      return action('respond:own:' + e.target.dataset.request)
    }
    if (e.key === 'Enter' && e.target.id === 'worker-answer') {
      e.preventDefault()
      return action('team-answer:own')
    }
    if (e.key === 'Enter' && !e.isComposing && e.target.id === 'chat-name') {
      e.preventDefault()
      return action('lib-name-save')
    }
    if (e.key === 'Enter' && !e.repeat && ['folder-name', 'folder-emoji'].includes(e.target.id)) {
      e.preventDefault()
      return action('lib-save')
    }
    if (e.key === 'Enter' && e.target.id === 'draft' && !e.shiftKey) {
      e.preventDefault()
      if (!e.repeat) action('send')
    }
    if (e.key === 'Enter' && e.target.id === 'join-code') {
      e.preventDefault()
      action('join')
    }
    if (e.metaKey || (e.ctrlKey && !e.target.closest('#tty'))) {
      if (
        desktop() &&
        !e.target.closest('#tty') &&
        ['Equal', 'Minus', 'NumpadAdd', 'NumpadSubtract'].includes(e.code)
      ) {
        e.preventDefault()
        return action('font:' + (['Minus', 'NumpadSubtract'].includes(e.code) ? -1 : 1))
      }
      if (e.key === ',' || e.code === 'Comma') {
        e.preventDefault()
        return action('menu:settings')
      }
      if (e.key === 'k') {
        e.preventDefault()
        if (!$('#find')) {
          s.nav = true
          overlay()
        }
        $('#find')?.focus()
      }
      if (e.key === '1' || e.key === '2' || e.key === '3') {
        e.preventDefault()
        action('toggle:' + ['progress', 'tasks', 'myness'][Number(e.key) - 1])
      }
      if (e.key === 'Enter' && s.panel && e.target.id !== 'draft') {
        e.preventDefault()
        action('full')
      }
      if (e.key === '\x60') {
        e.preventDefault()
        action('terminal')
      }
    }
  })
  document.addEventListener('pointerdown', (e) => {
    if (e.target.closest('#tty button')) e.preventDefault()
    const handle = e.target.closest('[data-drag]')
    if (handle) {
      e.preventDefault()
      handle.setPointerCapture(e.pointerId)
      drag = {
        key: handle.dataset.drag,
        handle,
        y: e.clientY,
        height: $('.terminal-panel')?.offsetHeight,
      }
    }
  })
  document.addEventListener('pointermove', (e) => {
    if (!drag) return
    const rect = app.getBoundingClientRect(),
      factor = app.clientWidth / rect.width
    if (drag.key === 'term') {
      s.termSize = Math.round(
        Math.max(144, Math.min(app.clientHeight * 0.69, drag.height + (drag.y - e.clientY) * factor)),
      )
      $('.terminal-panel')?.style.setProperty('--term-size', s.termSize + 'px')
      geometry()
      return
    }
    const left = drag.key === 'left'
    s[drag.key + 'Size'] = Math.max(
      left ? 201 : 280,
      Math.min(
        (left ? e.clientX - rect.left : rect.right - e.clientX) * factor -
          (left ? 0 : $('.shelf-right')?.offsetWidth || 0),
        left ? 372 : width() * 0.56,
      ),
    )
    const layout = getLayout()
    const view = $('.real-thread')?.parentElement
    const position = view && savePosition(view, desktop())
    app.style.setProperty(left ? '--lw' : '--rw', (left ? layout.lw : layout.rw) + 'px')
    if (view) restorePosition(view, position, current())
    geometry()
  })
  for (const key of ['pointerup', 'pointercancel', 'lostpointercapture'])
    document.addEventListener(key, () => {
      if (drag) {
        remember(drag.key, s[drag.key + 'Size'])
        drag = null
      }
    })
  installReplySwipe()
  let swipe
  document.addEventListener(
    'touchstart',
    (e) => {
      const pt = e.touches[0],
        x = pt.clientX - app.getBoundingClientRect().left
      swipe =
        (s.nav || x < 26 || app.getBoundingClientRect().right - pt.clientX < 26) &&
        !s.popup &&
        !s.preview &&
        small() &&
        !e.target.closest('#tty')
          ? { x: pt.clientX, y: pt.clientY, right: !s.nav && x >= 26 }
          : null
    },
    { passive: true },
  )
  document.addEventListener('touchend', (e) => {
    if (!swipe) return
    const { clientX, clientY } = e.changedTouches[0]
    if (Math.abs(clientY - swipe.y) < 60 && Math.abs(clientX - swipe.x) > 55) {
      if (swipe.right) {
        if (clientX < swipe.x && $('.plugin-trigger')) action('menu:plugins', $('.plugin-trigger'))
      } else {
        s.nav = clientX > swipe.x
        overlay()
      }
    }
    swipe = null
  })
  const resizeSurface = () => {
    sizeSurface()
    const shell = $('#shell')
    if (
      Number(app.dataset.renderedWidth) === width() &&
      (!shell.style.height || shell.clientHeight === app.clientHeight)
    ) {
      positionPopup()
      geometry()
      return
    }
    if (!small() && getLayout().left) s.nav = false
    draw(true)
  }
  window.addEventListener('resize', () => {
    // Apply the new pane size and scroll offset in the same WebKit
    // update, including when an inactive Mac window has no frame ticks.
    if (desktop()) return resizeSurface()
    cancelAnimationFrame(viewportTimer)
    viewportTimer = requestAnimationFrame(resizeSurface)
  })
  document.addEventListener(
    'toggle',
    (event) => {
      if (s.popup === 'usage' && event.target.matches?.('.quota-missing')) positionPopup()
    },
    true,
  )
  new ResizeObserver(geometry).observe(app)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && ambient) {
      s.playing = false
      sound()
    }
    if (!document.hidden) {
      if (ls.peers.length) refreshAll()
      if (s.live && (desktop() || android()) && (!ls.peers.length || s.popup === 'pair' || s.popup === 'connections'))
        discover()
      if (s.terminal) pump(s.terminal)
      if (s.live && s.preview) frame()
      animateArt()
    }
  })
}
