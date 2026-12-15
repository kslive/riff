let toastId, drag, viewportTimer
function toast(t) {
  $('#toast').textContent = t
  clearTimeout(toastId)
  toastId = setTimeout(() => {
    $('#toast').textContent = ''
  }, 3100)
}
function back() {
  if (s.popup) s.popup = ''
  else if (s.nav) s.nav = false
  else if (s.preview) s.preview = false
  else if (s.full && !small()) s.full = false
  else if (s.panel) closePanel()
  else if (s.voice) s.voice = false
  else if (s.terminal) {
    s.terminal = null
    if (small()) s.nav = true
  } else return false
  draw()
  return true
}
function growDraft(el) {
  el.style.height = 'auto'
  el.style.height = Math.min(el.scrollHeight, 128) + 'px'
}
function action(a) {
  const [k, v] = a.split(':'),
    n = Number(v),
    c = current(),
    p = s.terminal?.p || hostOf(c)
  let bottom = false
  if (k.startsWith('usage') || k === 'pin-limit') return doUsage(k, v)
  if (k === 'reset') {
    location.reload()
    return
  }
  if (k === 'back') return back()
  if (k === 'menu') {
    if (['agents', 'models', 'profiles'].includes(v)) s.creating = macs().indexOf(p)
    s.popup = s.popup === v ? '' : v
    if (!s.popup) s.nav = false
    overlay()
    return
  }
  if (k === 'dismiss') {
    s.popup = ''
    overlay()
    return
  }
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
    else if (small() || (s.panel && width() < 1040)) {
      s.nav = true
      s.left = true
    } else {
      s.left = !s.left
      s.view = s.left ? 'studio' : 'solo'
    }
  } else if (k === 'home') {
    closePanel()
    s.nav = false
    s.terminal = null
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
    } else openPanel(v, v === 'tasks' || s.full)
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
    s.full = !s.full
  } else if (k === 'steps') {
    s.actionsOpen = !s.actionsOpen
  } else if (k === 'copy-context') {
    navigator.clipboard?.writeText(c?.project || '').catch(() => {})
    toast('Папка · ' + c.project)
  } else if (k === 'agent') {
    if (!c) return action('create')
    c.provider = providers[n]
    c.model = models[n]
    c.account = 0
    if (n === 1) s.popup = 'accounts'
  } else if (k === 'account') {
    c.account = n - 1
  } else if (k === 'voice') {
    if (edition === 'native') {
      overlay()
      return nativeVoice()
    }
    if (s.terminal) return toast('Голосовой ввод доступен в приложении Android')
    s.voice = true
  } else if (k === 'voiceok' || k === 'voicecancel') {
    s.voice = false
    if (k === 'voiceok' && c) c.draft = 'Покажи плеер на планшете'
  } else if (k === 'send') {
    if (!c?.draft.trim()) return toast('Введи сообщение')
    if (c.agentChat) return sendTurn(c)
    if (c.live) return giveAnswer(c, c.rev, c.draft.trim()).catch((e) => toast(e.message))
    c.messages.push(c.draft.trim())
    c.draft = ''
    bottom = true
    toast('Демонстрация · отправка агенту отключена')
  } else if (k === 'play' || k === 'next' || k === 'previous' || k === 'louder') {
    if (k === 'play') s.playing = !s.playing
    if (k === 'louder') s.muted = !s.muted
    if (k === 'next' || k === 'previous') s.player = (s.player + (k === 'next' ? 1 : 2)) % 3
    sound()
  } else if (k === 'mh') {
    if (s.panel !== 'myness') openPanel('myness')
    s.deviceHost = macs()[n].host
    s.preview = false
  } else if (k === 'viewer') {
    openPanel('myness', true)
    s.sim = 0
    s.preview = true
  } else if (k === 'from-view') {
    s.preview = false
    s.sim = 0
    ls.activeDevice = null
  } else if (k === 'simlist')
    return $('#devices')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  else if (k === 'dev') {
    if (s.live) {
      ls.activeDevice = ls.devices[n]
      if (!ls.activeDevice) return
    }
    s.preview = true
    s.sim = n
  } else if (k === 'reload-devices' || k === 'rotate') {
    if (s.live && s.preview) return frame()
  } else if (k === 'desktop' || k === 'fav') {
    if (k === 'fav' && n === 0) {
      s.preview = true
      s.sim = 0
    } else
      return toast(s.live ? 'Доступны только активные симуляторы' : 'В примере доступен плеер Aurora')
  } else if (k === 'quality') s.popup = 'quality'
  else if (k === 'mygrid') s.list = !s.list
  else if (k === 'terminal' || k === 'create') {
    const target = macs()[n] || p
    if (!target) return action('pair')
    s.creating = macs().indexOf(target)
    const shell = target.profiles.find((f) => f.id === 'shell')
    if (k === 'terminal' && shell) openTerminal(target, shell)
    else s.popup = 'profiles'
  } else if (k === 'resume') {
    const t = Array.from(ls.sessions.values()).find((t) => String(t.sid) === v)
    if (t) openTerminal(t.p, t.profile)
  } else if (k === 'run') {
    const target = macs()[s.creating] || p,
      profile = target.profiles[n]
    if (s.live && profile.tools) return startAgent(target, profile)
    openTerminal(target, profile)
  } else if (k === 'agent-stop') return stopAgent(c)
  else if (k === 'key') return keyTerminal(v)
  else if (k === 'end') return endTerminal()
  else if (k === 'demo') return toggleDemo()
  else if (k === 'pair') {
    s.popup = 'pair'
    s.nav = false
    discover()
  } else if (k === 'join') {
    s.popup = 'pair'
    return pairHost()
  } else if (k === 'scan') {
    s.popup = 'pair'
    return window.CoveAndroid?.scan(nativeTicket)
  } else if (k === 'host') {
    overlay()
    return window.webkit?.messageHandlers.host.postMessage('host')
  } else if (k === 'disconnect') {
    s.popup = 'host'
    return disconnect(macs()[s.target])
  } else if (k === 'refresh') return refreshAll().then(() => toast('Состояние проверено'))
  else if (k === 'nearby') return describeMac(n)
  else return
  draw()
  if (bottom) {
    $('.transcript').scrollTop = 1e7
    $('#draft')?.focus()
  }
}
function start() {
  initNative()
  launchConfig()
  s.used = fromStore('used', false)
  s.scale = fromStore('scale', 1)
  draw()
  document.addEventListener('click', (e) => {
    const target = e.target.closest('[data-a]')
    if (target && !target.disabled) action(target.dataset.a)
  })
  document.addEventListener('input', (e) => {
    const el = e.target
    if (el.id === 'draft' && current()) {
      current().draft = el.value
      growDraft(el)
    } else if (el.id === 'find') {
      s.search = el.value
      $('#tree').innerHTML =
        macs().map(macList).join('') || '<div class="empty-row">Совпадений нет</div>'
    } else if (el.id === 'appsearch')
      $$('.favorite').forEach(
        (n) => (n.hidden = !n.textContent.toLowerCase().includes(el.value.toLowerCase())),
      )
  })
  document.addEventListener('keydown', (e) => {
    if (e.isComposing) return
    if (e.key === 'Escape' && (s.popup || s.nav || !s.terminal)) {
      e.preventDefault()
      return back()
    }
    if (e.key === 'Enter' && e.target.id === 'draft' && !e.shiftKey) {
      e.preventDefault()
      action('send')
    }
    if (e.key === 'Enter' && e.target.id === 'join-code') {
      e.preventDefault()
      action('join')
    }
    if (e.metaKey || (e.ctrlKey && !s.terminal)) {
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
      drag = { key: handle.dataset.drag, handle }
    }
  })
  document.addEventListener('pointermove', (e) => {
    if (!drag) return
    const rect = app.getBoundingClientRect(),
      factor = app.clientWidth / rect.width
    const left = drag.key === 'left'
    s[drag.key + 'Size'] = Math.max(
      left ? 201 : 280,
      Math.min(
        (left ? e.clientX - rect.left : rect.right - e.clientX) * factor,
        left ? 372 : width() * 0.56,
      ),
    )
    const layout = getLayout()
    app.style.setProperty(left ? '--lw' : '--rw', (left ? layout.lw : layout.rw) + 'px')
    geometry()
  })
  for (const key of ['pointerup', 'pointercancel', 'lostpointercapture'])
    document.addEventListener(key, () => {
      if (drag) {
        remember(drag.key, s[drag.key + 'Size'])
        drag = null
      }
    })
  let swipe
  document.addEventListener(
    'touchstart',
    (e) => {
      const pt = e.touches[0],
        x = pt.clientX - app.getBoundingClientRect().left
      swipe =
        (s.nav || x < 26) && !s.popup && !s.preview && small() ? { x: pt.clientX, y: pt.clientY } : null
    },
    { passive: true },
  )
  document.addEventListener('touchend', (e) => {
    if (!swipe) return
    const { clientX, clientY } = e.changedTouches[0]
    if (Math.abs(clientY - swipe.y) < 60 && Math.abs(clientX - swipe.x) > 55) {
      s.nav = clientX > swipe.x
      overlay()
    }
    swipe = null
  })
  let previous = width()
  window.addEventListener('resize', () => {
    clearTimeout(viewportTimer)
    viewportTimer = setTimeout(() => {
      sizeSurface()
      if (previous === width()) {
        geometry()
        return
      }
      previous = width()
      if (!small() && getLayout().left) s.nav = false
      draw()
    }, 45)
  })
  new ResizeObserver(geometry).observe(app)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && ambient) {
      s.playing = false
      sound()
    }
    if (!document.hidden) {
      if (ls.peers.length) refreshAll()
      if (s.terminal) pump(s.terminal)
      animateArt()
    }
  })
}
