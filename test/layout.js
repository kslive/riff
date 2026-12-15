// Run in a freshly loaded out/design.html. This exercise never contacts a Mac.
;(() => {
  const checks = [],
    errors = []
  function check(ok, label) {
    checks.push(label)
    if (!ok) errors.push(label)
  }
  const click = (k) => {
    const button = document.querySelector('[data-a="' + k + '"]')
    if (!button) throw Error('Missing button ' + k)
    button.click()
  }
  function fit(w, h) {
    s.device = 'auto'
    app.style.cssText = 'width:' + w + 'px;height:' + h + 'px'
    draw()
  }
  function verify(label) {
    const boxes = $$(
      '.topbar,.compose-tools,.composer,.thread,.panel-top,.toolpane,.main,.drawer,.usage-entry,.chat-row,.mac-label,.usage-card,.usage-header,.compose-wrap,.question-link,.macs-title,.panel-body',
    )
    const bad = boxes
      .filter((v) => v.scrollWidth > v.clientWidth + 2 && v.clientWidth > 0)
      .map((v) => v.className)
    check(!bad.length, label + ' overflow ' + [...new Set(bad)].join(','))
    check(!$$('.icon use').some((k) => !$(k.getAttribute('href'))), label + ' missing icons')
    const l = getLayout()
    if (!l.full)
      check($('.main')?.offsetWidth >= Math.min(300, width()), label + ' narrow conversation')
    if (l.left) check($('.sidebar').offsetWidth === l.lw, label + ' stable left width')
    if (l.right) {
      if (!l.full) check($('.toolpane').offsetWidth === l.rw, label + ' stable right width')
      check(l.full === !$('.main'), label + ' full')
      if (l.full && !small()) check($('.sidebar') || $('.rail'), label + ' Full panel keeps navigation')
      if ($('.main'))
        check(
          $('.main').getBoundingClientRect().right <= $('.toolpane').getBoundingClientRect().left + 2,
          label + ' overlap',
        )
      if (['tasks', 'progress'].includes(s.panel)) {
        const frame = $('#plugslot iframe')
        check(
          frame?.getAttribute('sandbox') === 'allow-scripts' && !$('#plugslot').hidden,
          label + ' bundled iframe',
        )
      }
    }
  }
  const cases = [
    [320, 720],
    [344, 842],
    [360, 780],
    [377, 842],
    [393, 852],
    [412, 860],
    [430, 910],
    [599, 900],
    [640, 900],
    [690, 840],
    [720, 750],
    [788, 884],
    [823, 411],
    [840, 970],
    [1024, 768],
    [1030, 780],
    [1040, 740],
    [1194, 834],
    [1280, 380],
    [1440, 920],
  ]
  const former = fromStore('pins.mac-0', null)
  try {
    check(
      pluginKeys(demoMacs[0]).length === 3 && !$('#plugin-name'),
      'only bundled plugins in fresh workspace',
    )
    demoMacs[0].samplePlugins = [{ id: 'sample1', title: 'QA1', rows: [] }]
    demoMacs[1].samplePlugins = [{ id: 'sample2', title: 'QA2', rows: [] }]
    for (const [w, h] of cases) {
      variant('studio')
      fit(w, h)
      for (const kind of ['', ...Object.keys(panels)]) {
        openPanel(kind)
        draw()
        const label = w + ' ' + (kind || 'chat')
        verify(label)
        const frame = $('#plugslot iframe')
        if (!small() && kind && kind !== 'tasks') {
          click('full')
          check(!$('.main') && $('.toolpane'), label + ' maximize')
          click('full')
          check(!!$('.main'), label + ' restore')
          if (frame) check(frame === $('#plugslot iframe'), label + ' persistent panel')
        }
      }
      closePanel()
      draw()
      if (!getLayout().left) click('left')
      check($$('.mac-group').length === 4 && $('.macs-title').innerText.includes('Маки'), w + ' macs')
      check($('.usage-entry') && $$('.pin-mini').length === 4, w + ' default pinned limits')
      verify(w + ' list')
      check(
        $$('.nav-tools .nav-tool').every((b) => b.dataset.a === 'toggle:tasks'),
        w + ' only Tasks pinned on first open',
      )
      check(!$('.topbar [data-a="menu:more"]'), w + ' no redundant chat menu')
      click('menu:settings')
      check(
        $('.preferences').offsetWidth === w && $('.preferences').offsetHeight === h,
        w + ' settings fill the whole workspace',
      )
      check(
        $('.pref-content').scrollWidth <= w &&
          $$('.pref-items .line').every((el) => el.scrollWidth <= el.clientWidth + 1),
        w + ' no clipped preferences',
      )
      click('pref-host:2')
      click('prefs:agents')
      check(
        !$('.preferences').innerText.includes('Claude') &&
          $('.preferences').innerText.includes('DeepSeek'),
        w + ' Mac mini has its own agents',
      )
      click('prefs:edit')
      check(!!$('.save-agent') && $('.pref-content').scrollWidth <= w, w + ' profile editor')
      action('back')
      action('back')
      click('prefs:voice')
      check(!!$('.phrase-list') && !s.voice, w + ' voice preferences keep the mic closed')
      action('dismiss')
      click('pref-host:1')
      action('menu:plugins')
      check(
        $('.menu-plugins [data-a="toggle:ext.sample2"]') &&
          !$('.menu-plugins [data-a="toggle:ext.sample1"]'),
        w + ' own plugin catalog',
      )
      action('dismiss')
      action('back')
      click('menu:plugins')
      const button = $('.topbar [data-a="menu:plugins"]'),
        popup = $('.menu-plugins')
      check(
        popup.offsetTop >= button.offsetTop + button.offsetHeight - 1 &&
          popup.offsetTop <= button.offsetTop + button.offsetHeight + 12,
        w + ' pull-down anchored to button',
      )
      check(popup.offsetLeft >= 0 && popup.offsetLeft + popup.offsetWidth <= w, w + ' drawer fits')
      check(
        !$('.menu-plugins [data-a="toggle:tasks"]') &&
          $$('.plugin-item').length === 3 &&
          $('.menu-plugins [data-a="toggle:ext.sample1"]'),
        w + ' Tasks only on the left plus Studio plugin',
      )
      click('place-plugin:myness')
      check($$('.menu-placement [data-a^="place:"]').length === 5, w + ' placement choices')
      action('back')
      action('back')
      click('menu:models')
      check(
        $('.menu-models').offsetWidth <= 350 && $('.menu-models').offsetWidth <= w,
        w + ' compact menu on every size',
      )
      action('dismiss')
      if (!getLayout().left) click('left')
      click('usage')
      check($$('.usage-card').length === 7, w + ' usage breakdown')
      const chosen = $('.usage-macs [aria-pressed=true]')
      check(
        chosen &&
          $$('.usage-macs .host-option').length === 4 &&
          chosen.clientHeight >= 34 &&
          getComputedStyle(chosen).backgroundColor !==
            getComputedStyle($('.usage-macs')).backgroundColor,
        w + ' selected Mac',
      )
      verify(w + ' limits')
      click('dismiss')
    }
    fit(1194, 834)
    variant('studio')
    draw()
    sizeSurface()
    check(
      app.style.getPropertyValue('--rw') === '398px' && app.style.getPropertyValue('--lw') === '264px',
      'height-only resize does not erase widths',
    )
    fit(1194, 384)
    verify('soft keyboard')
    fit(1194, 834)
    const draft = 'Переключать без потерь'
    $('#draft').value = draft
    $('#draft').dispatchEvent(new Event('input', { bubbles: true }))
    click('full')
    fit(788, 884)
    click('full')
    check($('#draft').value === draft, 'preserve draft after expansion and fold')
    click('left')
    click('toggle:tasks')
    check(s.panel === 'tasks' && getLayout().full, 'one touch full screen board')
    click('close')
    click('menu:plugins')
    click('toggle:myness')
    check($$('.device-row').length > 0, 'active simulators')
    check(
      !$('.myness .mac-switch') && $('.my-host').textContent.includes('Mac Studio'),
      'no host switcher in Myness',
    )
    action('mh:3')
    check(!$('.device-row'), 'no other host fallback')
    action('mh:0')
    click('dev:0')
    check(!!$('.bezel'), 'interactive viewer')
    click('from-view')
    click('close')
    click('menu:models')
    check(
      !$('.menu-models [data-a^="agent:"]') && $$('.menu-models [data-a^="pick-model:"]').length > 1,
      'models scoped to one agent',
    )
    const oldAgent = current().provider
    click('pick-model:1')
    check(oldAgent === current().provider && !$('.usage-chip'), 'no quota duplicate in composer')
    click('menu:contextUsage')
    check($('.context-detail') && !$('.menu-contextUsage .line'), 'context details only')
    click('dismiss')
    click('menu:access')
    check(
      $('.menu-access [data-a="set-access:ask"]') && !$('.menu-access [data-a^="mode:"]'),
      'permission modes only',
    )
    click('dismiss')
    click('usage')
    const pin = $('.window-row')
    check(pin.getAttribute('aria-pressed') === 'true', 'first period pinned')
    pin.click()
    check($('.window-row').getAttribute('aria-pressed') === 'false', 'unpin')
    $('.window-row').click()
    click('dismiss')
    fit(377, 842)
    closePanel()
    draw()
    click('terminal')
    const tty = s.terminal
    check(
      !!tty &&
        !!$('#xterm .xterm') &&
        $('.terminal-panel') &&
        !$('#draft') &&
        current().id === tty.chatId &&
        !$('.transcript'),
      'inline terminal shares the chat',
    )
    check(!$$('.mac-group [data-a^="resume:"]').length, 'no orphan zsh chat')
    click('key:more')
    check(!!$('.extra-keys'), 'terminal controls')
    click('key:ctrl')
    check(tty.ctrl, 'control latch')
    tty.send('c')
    check(!tty.ctrl, 'latch releases')
    fit(788, 884)
    check(tty === s.terminal && !$('#tty').hidden, 'resize preserves xterm')
    click('left')
    if (!$('.drawer') && !$('.sidebar')) action('left')
    click('chat:run1')
    check(!s.terminal && $('#tty').hidden, 'other chat does not inherit the process')
    action('chat:run0')
    check(s.terminal === tty, 'return to bound terminal')
    action('term-hide')
    check(!s.terminal && $('#tty').hidden && $('#draft').value === draft, 'return to chat')
    action('terminal')
    check(tty === s.terminal, 'return to existing terminal')
    fit(1280, 900)
    variant('solo')
    draw()
    check(
      $('.rail [data-a="usage"] use')?.getAttribute('href') !== '#i-gauge',
      'distinct limit and progress icons',
    )
    check($$('.rail-hosts button').length === 4, 'focus shows Mac icons')
    click('host-chats:1')
    check($$('.menu-hostChats .chat-row').length === 2, 'focus scoped to one host')
  } finally {
    for (const p of demoMacs) delete p.samplePlugins
    if (former) remember('pins.mac-0', former)
    else
      try {
        localStorage.removeItem('cove.pins.mac-0')
      } catch {}
  }
  return { checks: checks.length, sizes: cases.length, errors }
})()
