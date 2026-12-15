let sessionCount = 0,
  displayed = null
function openTerminal(p, profile) {
  if (!p || !profile) return
  const key = p.host + '/' + profile.id
  if (!ls.sessions.has(key))
    ls.sessions.set(key, {
      sid: ++sessionCount,
      key,
      profile,
      p,
      live: s.live,
      ack: 0,
      queue: '',
      opened: false,
      cursor: 0,
      history: [],
    })
  s.terminal = ls.sessions.get(key)
  s.hostId = p.host
  s.id = ''
  s.nav = false
  s.popup = ''
  closePanel()
}
function demoSend(t, input) {
  const term = t.view
  const prompt = () => term.write('\x1b[32m❯\x1b[0m ')
  function replace(v) {
    term.write('\r\x1b[2K')
    prompt()
    t.text = v
    term.write(v)
  }
  if (input == null) {
    term.writeln('\x1b[90mCove · Учебная сессия · ' + t.p.name + '\x1b[0m')
    term.writeln('\x1b[36m~/Aurora\x1b[0m \x1b[35mfeat/fold\x1b[0m')
    term.writeln('\x1b[32m❯\x1b[0m cargo test --quiet\r\n')
    term.writeln('running 18 tests')
    term.writeln('\x1b[32m..................\x1b[0m')
    term.writeln('test result: \x1b[32mok\x1b[0m. 18 passed; 0 failed\r\n')
    if (t.profile.id !== 'shell')
      term.writeln('Профиль ' + t.profile.label + ' · пример без вызова модели')
    prompt()
    t.text = ''
    return
  }
  if (input === '\x1b[A' || input === '\x1b[B') {
    t.pos = Math.min(
      t.history.length,
      Math.max(0, (t.pos ?? t.history.length) + (input === '\x1b[A' ? -1 : 1)),
    )
    return replace(t.history[t.pos] || '')
  }
  if (input.startsWith('\x1b')) return
  for (const ch of input) {
    if (ch === '\r' || ch === '\n') {
      term.write('\r\n')
      const cmd = t.text.trim()
      if (cmd) {
        t.history.push(cmd)
        t.pos = t.history.length
      }
      if (cmd === 'clear') term.clear()
      else if (cmd.startsWith('echo ')) term.writeln(cmd.slice(5))
      else if (cmd)
        term.writeln(
          {
            pwd: '~/Aurora',
            ls: 'Cargo.toml  android  src  tests',
            whoami: 'demo',
            help: 'pwd  ls  echo  clear  whoami  stty size',
            'stty size': term.rows + ' ' + term.cols,
          }[cmd] || 'Учебный терминал · help',
        )
      t.text = ''
      prompt()
    } else if (ch === '\x7f') {
      if (t.text) {
        t.text = Array.from(t.text).slice(0, -1).join('')
        term.write('\b \b')
      }
    } else if (ch === '\x03') {
      term.writeln('^C')
      t.text = ''
      prompt()
    } else if (ch === '\x0c') term.clear()
    else if (ch >= ' ') {
      term.write(ch)
      t.text += ch
    }
  }
}
function drawDock(t) {
  const button = (key, label, cls = '') => act('key:' + key, label, 'dk ' + cls)
  const special = (key, ic) => button(key, icon(ic, 19), key)
  const arrows = ['up', 'down'].map((k) => special(k, 'arrow-' + k)).join('')
  const row = [
    special('paste', 'clipboard-paste'),
    button('esc', 'Esc', 'tbl'),
    button('tab', 'Tab', 'tbl'),
    button('ctrl', 'Ctrl', 'tbl ' + (t.ctrl ? 'latched' : '')),
    button('left', icon('arrow-left'), 'tbl'),
    arrows,
    button('right', icon('arrow-right'), 'tbl'),
    special('delete', 'delete'),
    button('enter', 'Enter', 'enter'),
    button('more', icon('ellipsis', 20), 'more ' + (t.more || t.ctrl || t.alt ? 'latched' : '')),
  ].join('')
  const extra = t.more
    ? `<div class="extra-keys"><div class="ctrl-keys">${[...'CDZRAEWUL'].map((k) => button('ctrl' + k, '⌃' + k)).join('')}</div>
 <div class="edit-keys">${['esc', 'tab', 'ctrl', 'alt', 'left', 'right', 'home', 'end', 'pgup', 'pgdn', 'insert', 'delete'].map((k, i) => button(k, ['Esc', 'Tab', 'Ctrl', 'Alt', '←', '→', 'Home', 'End', 'PgUp', 'PgDn', 'Ins', '⌫'][i], t[k] ? 'latched' : '')).join('')}</div>
 <div class="ctrl-keys">${Array.from({ length: 12 }, (_, i) => button('f' + i, 'F' + (i + 1))).join('')}</div>${line('end', 'power', 'Завершить сессию')}</div>`
    : ''
  $('#term-dock').innerHTML = `<div class="keys">${row}</div>${extra}`
  sizeTerminal()
}
function keyTerminal(k) {
  const t = s.terminal
  if (!t) return
  const values = {
    esc: '\x1b',
    tab: '\t',
    left: '\x1b[D',
    up: '\x1b[A',
    down: '\x1b[B',
    right: '\x1b[C',
    enter: '\r',
    delete: '\x7f',
    home: '\x1b[H',
    end: '\x1b[F',
    pgup: '\x1b[5~',
    pgdn: '\x1b[6~',
    insert: '\x1b[2~',
  }
  if (k === 'paste')
    return (
      navigator.clipboard
        ?.readText()
        .then((txt) => {
          if (/[\r\n\x1b]/.test(txt)) return toast('Вставляй по одной строке')
          t.send(txt)
          t.focus()
        })
        .catch(() => toast('Используй системную вставку')) || toast('Используй системную вставку')
    )
  if (['more', 'ctrl', 'alt'].includes(k)) {
    t[k] = !t[k]
    drawDock(t)
  } else if (k.startsWith('ctrl')) {
    t.ctrl = t.alt = false
    t.send(String.fromCharCode(k.charCodeAt(4) & 31))
    drawDock(t)
  } else if (/^f\d+$/.test(k)) {
    const n = Number(k.slice(1))
    t.send(n < 4 ? '\x1bO' + 'PQRS'[n] : '\x1b[' + [15, 17, 18, 19, 20, 21, 23, 24][n - 4] + '~')
  } else if (values[k]) t.send(values[k])
  t.focus()
}
async function endTerminal() {
  const t = s.terminal
  if (!t) return
  if (!t.end || Date.now() - t.end > 4000) {
    t.end = Date.now()
    return toast('Завершить процесс? Нажми ещё раз.')
  }
  try {
    if (t.live) await rpc(t.p, { type: 'terminal', profile: t.profile.id, close: true })
    ls.sessions.delete(t.key)
    t.closed = true
    t.view?.dispose()
    t.node?.remove()
    s.terminal = null
    displayed = null
    s.popup = ''
    if (chats().length) switchChat(chats()[0].id)
    draw()
  } catch (e) {
    toast(e.message)
  }
}
function sizeTerminal() {
  const t = s.terminal
  if (t?.view && $('#xterm')?.clientWidth > 20 && !$('#tty').hidden) {
    t.fit.fit()
  }
}
function syncTerminal() {
  const t = s.terminal,
    slot = $('#tty')
  if (t !== displayed) {
    if (displayed?.node) displayed.node.remove()
    displayed = t
  }
  if (!t || slot.hidden) return
  if (!t.node) {
    t.node = document.createElement('div')
    t.node.className = 'tty-area'
    t.node.innerHTML = `<div id="xterm"></div><textarea id="ttyIme" autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false" aria-label="Ввод в терминал"></textarea><div id="term-dock"></div>`
  }
  if (!t.node.isConnected) slot.append(t.node)
  if (!t.view) mountTerminal(t)
  t.view.options.theme = termThemes[s.dark ? 'dark' : 'light']
  drawDock(t)
  if (!s.popup && !s.nav && !android()) t.focus()
  if (t.live) pump(t)
}
function mountTerminal(t) {
  const term = new Terminal({
    disableStdin: android(),
    fontSize: 14,
    fontFamily: '"SF Mono",Menlo,monospace',
    cursorStyle: 'block',
    cursorBlink: true,
    scrollback: 5000,
    theme: termThemes[s.dark ? 'dark' : 'light'],
    allowProposedApi: false,
  })
  const fit = new FitAddon.FitAddon()
  t.view = term
  t.fit = fit
  term.loadAddon(fit)
  term.open($('#xterm'))
  fit.fit()
  function enqueue(data) {
    if (t !== s.terminal || t.closed || !data) return
    if (t.ctrl || t.alt) {
      if (t.ctrl && data.length === 1) data = String.fromCharCode(data.toUpperCase().charCodeAt(0) & 31)
      if (t.alt) data = '\x1b' + data
      t.ctrl = t.alt = false
      drawDock(t)
    }
    if (data.length > 4096) return toast('Вставь текст частями')
    if (!t.live) return demoSend(t, data)
    if (t.err) return toast('Дождись восстановления связи')
    t.queue += data
    pump(t)
  }
  t.send = enqueue
  if (android()) {
    const input = $('#ttyIme'),
      sentinel = '\u200b'
    const reset = () => {
      input.value = sentinel
      input.setSelectionRange(1, 1)
    }
    t.focus = () => {
      input.focus({ preventScroll: true })
      reset()
    }
    $('#xterm').addEventListener('click', t.focus)
    const keys = {
      Enter: '\r',
      Backspace: '\x7f',
      Tab: '\t',
      ArrowUp: '\x1b[A',
      ArrowDown: '\x1b[B',
      ArrowRight: '\x1b[C',
      ArrowLeft: '\x1b[D',
      Escape: '\x1b',
      Delete: '\x1b[3~',
    }
    input.onkeydown = (e) => {
      if (e.isComposing) return
      if (keys[e.key]) {
        e.preventDefault()
        e.stopPropagation()
        enqueue(keys[e.key])
        reset()
      } else if (e.ctrlKey && e.key.length === 1) {
        e.preventDefault()
        e.stopPropagation()
        enqueue(String.fromCharCode(e.key.toUpperCase().charCodeAt(0) & 31))
        reset()
      }
    }
    input.oninput = (e) => {
      if (e.isComposing) return
      let data = input.value.replace(sentinel, '').replace(/\r?\n/g, '\r')
      if (!data && e.inputType === 'deleteContentBackward') data = '\x7f'
      reset()
      if (data) enqueue(data)
    }
    input.oncompositionend = () =>
      queueMicrotask(() => {
        if (input.value !== sentinel) input.oninput({})
      })
  } else {
    t.focus = () => term.focus()
    term.onData(enqueue)
  }
  if (!t.live) demoSend(t, null)
  t.focus()
}
async function pump(t) {
  if (
    t !== s.terminal ||
    !t.live ||
    t.busy ||
    t.closed ||
    !t.view ||
    document.hidden ||
    $('#tty').hidden
  )
    return
  clearTimeout(t.timer)
  t.busy = true
  const term = t.view,
    input = t.queue.slice(0, 4096)
  t.queue = t.queue.slice(input.length)
  try {
    const out = await rpc(t.p, {
      type: 'terminal',
      profile: t.profile.id,
      open: !t.opened,
      rows: term.rows,
      cols: term.cols,
      cursor: t.cursor,
      input,
      seq: t.ack + 1,
    })
    t.opened = true
    t.ack = out.ack
    if (out.gap) term.writeln('\r\n[Часть истории вытеснена]\r\n')
    if (out.output) term.write(Uint8Array.from(atob(out.output), (c) => c.charCodeAt(0)))
    t.cursor = out.cursor
    if (out.closed) {
      term.writeln('\r\n[Процесс завершён]')
      t.closed = true
      return
    }
    t.err = false
  } catch (e) {
    if (!t.err) term.writeln('\r\n[Связь прервана. Неподтверждённый ввод не повторяется.]\r\n')
    t.err = true
    t.queue = ''
  } finally {
    t.busy = false
    if (!t.closed && t === s.terminal)
      t.timer = setTimeout(() => pump(t), t.err ? 2500 : t.queue ? 0 : 145)
  }
}
