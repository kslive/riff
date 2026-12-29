// Render both storefronts from the bundled demo, without opening a native profile.
import { chromium } from 'playwright'
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
const dir = 'docs/release'
mkdirSync(dir, { recursive: true })
mkdirSync('out/release-art', { recursive: true })
const data = (file, type) => 'data:' + type + ';base64,' + readFileSync(file).toString('base64')
const icon = data('ui/mark.svg', 'image/svg+xml')
const fonts = ['latin', 'cyrillic']
  .map(
    (lang, i) =>
      `@font-face{font-family:Geist;src:url("${data('node_modules/@fontsource-variable/geist/files/geist-' + lang + '-wght-normal.woff2', 'font/woff2')}");font-weight:100 900;unicode-range:${i ? 'U+0400-052F,U+2116' : 'U+0000-03FF,U+1E00-1EFF,U+2000-206F,U+2190-21FF'}}`,
  )
  .join('')
const browser = await chromium.launch({ executablePath: process.env.COVE_BROWSER_PATH || undefined })
const context = await browser.newContext({
  deviceScaleFactor: 2,
  reducedMotion: 'reduce',
  timezoneId: 'UTC',
})
await context.route(/^https?:/, (r) => r.abort())
await context.clock.setFixedTime(new Date('2026-12-16T09:41:00Z'))
const png = (buf) => 'data:image/png;base64,' + buf.toString('base64')
async function scenario(page, shot) {
  await page.evaluate((variant) => {
    if (variant === 'conversation') {
      closePanel()
      const a = assistantHistory(),
        list = assistantTargets(),
        r = assistantRoom()
      const [player] = list,
        tracks = list.find((t) => t.title === tr('Экспорт дорожек'))
      a.messages = [
        { role: 'user', text: tr('Где нужен мой ответ?'), nonce: 'overview' },
        { role: 'user', text: appLanguage === 'ru' ? 'Оставь мини-плеер и проверь звук при сгибе экрана.' : 'Keep the mini player and check audio when the screen folds.', nonce: 'testing' },
        { role: 'assistant', text: appLanguage === 'ru' ? 'Все 18 тестов прошли. При сгибе экрана музыка продолжает играть.' : 'All 18 tests passed. Music keeps playing when you fold the screen.' },
      ]
      a.jobs = [
        {
          ...player,
          nonce: 'overview',
          status: 'waiting',
          note: tr('Как продолжать эфир на внешнем экране?'),
        },
        { ...tracks, nonce: 'overview', status: 'waiting', note: tr('В каком формате сохранить дорожки?') },
        { ...player, nonce: 'testing', status: 'done', result: appLanguage === 'ru' ? 'Проверка воспроизведения завершена.' : 'Playback check complete.' },
      ]
      r.target = tracks
      r.text = appLanguage === 'ru' ? 'Сохрани дорожки в WAV и приложи отчёт.' : 'Export the tracks as WAV and attach the report.'
      draw()
    }
    if (variant === 'tabs') {
      presentDoc(demos[0], 'D3')
      presentDoc(demos[0], 'D1')
    }
    if (variant === 'worker-decisions') {
      openPanel('progress')
      draw()
    }
  }, shot)
}
async function screen(page, lang, hash, width, height, mac = false, feature = '', selector = '') {
  await page.setViewportSize({ width, height })
  await page.goto(pathToFileURL('out/demo.html').href + '?capture=' + lang + width + height + '#' + hash)
  await page.locator('#shell').waitFor()
  await page.evaluate((mac) => {
    if (mac) document.body.classList.add('mac-mode')
    s.leftSize = 222
    s.rightSize = 320
    // Keep the focus on one coding project and its conversations.
    demoMacs.splice(1)
    demoMacs[0].name = 'Mac'
    for (const c of demos) {
      c.hostId = demoMacs[0].host
      c.hostLabel = demoMacs[0].name
    }
    if (s.live || edition !== 'demo' || macs().length !== 1 || !chats().every((chat) => chat.hostId === demoMacs[0].host))
      throw new Error('Public captures require the single-Mac demo')
    draw()
  }, mac)
  if (feature) await scenario(page, feature)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(650)
  assert.equal(await page.locator('html').getAttribute('lang'), lang)
  for (const frame of page.frames()) {
    if (frame.parentFrame() && !(await (await frame.frameElement()).isVisible())) continue
    await frame.evaluate(async () => {
      await document.fonts.ready
      // The public demo is a single local workspace. Omit multi-host controls and regional labels.
      for (const el of document.querySelectorAll('.macs-title,.usage-entry,.foot .link,[data-to="allmacs"],.c-meta .host,.c-meta .host + .msep'))
        el.style.setProperty('display', 'none', 'important')
      for (const el of document.querySelectorAll('footer small'))
        if (/москва|moscow/i.test(el.textContent)) el.textContent = 'UTC'
    })
    const words = await frame.evaluate(
      () =>
        document.body.innerText +
        '\n' +
        [...document.querySelectorAll('[placeholder]')]
          .map((e) => e.placeholder + '\n' + (e.value || ''))
          .join('\n'),
    )
    if (lang === 'en')
      assert.doesNotMatch(
        words,
        /[а-яё]/i,
        words
          .split('\n')
          .filter((t) => /[а-яё]/i.test(t))
          .join('\n'),
      )
    assert.doesNotMatch(words, /Macs\b|Маки|MacBook|Mac mini|Mac Studio|Москв|Moscow/i)
    assert.doesNotMatch(words, /\/Users\/|cove1\/|https?:\/\/|[\w.-]+@[\w.-]+\.\w+/i)
  }
  const capture = typeof selector === 'function' ? selector(page) : selector ? page.locator(selector) : page
  return png(await capture.screenshot({ animations: 'disabled' }))
}
// The four rising strokes repeat the app mark in the contour lines.
function waves(light = false) {
  const paths = []
  for (let n = 0; n < 100; n++) {
    const u = n / 99
    const path = []
    for (let i = 0; i < 201; i++) {
      const x = i * 7 - 20,
        t = x / 1330
      const y =
        340 +
        105 * Math.sin(t * 7 - 1.6) +
        190 * Math.cos(t * 3.4 + u * 3.2) +
        92 * Math.sin(t * 8.7 - u * 3.9) -
        u * 110
      path.push((i ? 'L' : 'M') + x + ' ' + y.toFixed(2))
    }
    paths.push(
      `<path d="${path.join(' ')}" fill="none" stroke="url(#ink)" stroke-width="${n % 5 === 0 ? 1 : 0.7}" opacity="${0.19 + 0.44 * Math.sin(Math.PI * u)}"/>`,
    )
  }
  return `<svg class="waves" width="1320" height="760" viewBox="0 0 1320 760"><defs><linearGradient id="ink"><stop stop-color="${light ? '#6576c1' : '#a397ff'}"/><stop offset=".56" stop-color="${light ? '#7b84cd' : '#88bafa'}"/><stop offset="1" stop-color="${light ? '#82a3b8' : '#8cdbed'}"/></linearGradient></defs>${paths.join('')}</svg>`
}
const css = `${fonts} *{box-sizing:border-box}body{margin:0;font:500 18px Geist;color:#fff;background:#101117}
.stage{position:relative;width:1320px;height:760px;overflow:hidden;isolation:isolate;background:radial-gradient(ellipse at 100% 14%,#244259 0,transparent 58%),radial-gradient(ellipse at 13% 64%,#363665 0,transparent 65%),#0a0b13}
.waves{position:absolute;inset:0;z-index:-1;opacity:.84;mask-image:linear-gradient(to bottom,#0005 0,#0007 90px,black 230px)}
.mac,.phone{position:absolute;margin:0}
.mac{border-radius:16px;box-shadow:0 40px 72px #0006,0 6px 18px #0003,0 0 0 1px #ffffff54;background:#000;overflow:hidden}
.mac img,.phone img{width:100%;height:auto;display:block}
.light{background:radial-gradient(ellipse at 78% 85%,#d1e6ff,transparent 64%),linear-gradient(108deg,#e1e2fb,#f9faff 55%,#dae3ee);color:#111420}
.light .waves{opacity:.33;transform:scaleY(-1) translateY(-60px)}
.lights{position:absolute;top:10px;left:12px;width:11px;height:11px;border-radius:50%;background:#ff5f58;box-shadow:19px 0 #ffbd2e,38px 0 #28c840}
.phone{padding:7px;border-radius:35px;background:#0a0b0e;box-shadow:inset 0 0 0 1px #101114,inset 0 0 0 2px #848893,0 24px 60px #060e2133,0 6px 18px #060e2126;overflow:hidden}
.phone img{border-radius:0 0 26px 26px}
.status{position:relative;background:#fff;color:#101117;height:25px;border-radius:28px 28px 0 0;padding:7px 17px 0;font:650 10px Geist}
.status.dark{background:#000;color:white}
.status:before{content:'';position:absolute;left:50%;top:7px;width:9px;height:9px;border-radius:50%;background:#151823;box-shadow:inset 0 0 3px #7f8290}
.status svg{float:right;margin-top:1px}
.hero .waves{transform:translate(250px,135px) rotate(8deg) scale(1.6);opacity:.66;mask-image:linear-gradient(180deg,#000 5%,#0002 32%,#0005 61%,black 89%)}
.hero{background:radial-gradient(ellipse at 92% 10%,#344b77 0,transparent 57%),radial-gradient(ellipse at 10% 110%,#3e3a73 0,transparent 60%),#090b13}
.title{position:absolute;font-size:55px;letter-spacing:-.057em;font-weight:608;line-height:1.075}
.title em{font-style:normal;color:#a6cafe}
.caption{position:absolute;left:62px;top:418px;font-size:22px;letter-spacing:-.022em;line-height:1.4;color:#c3c4d2}
.command{left:340px;top:484px;width:478px;height:198px;border-radius:16px;box-shadow:0 31px 68px #0008,0 6px 21px #0005,0 0 0 1px #ffffff42;position:absolute;overflow:hidden;background:#050609}
.command img{display:block;width:94%;margin:0 auto}
.command .bar{position:absolute;inset:0 0 auto;background:#111318;height:42px;border-bottom:1px solid #20222a;text-align:center;line-height:41px;font-size:15px;letter-spacing:-.01em;color:#d4d7de}
.command .lights{top:15px;left:16px}
.command .output{background:black;overflow:hidden;position:absolute;inset:42px 0 0}
.command .output img{transform:translateY(-54px);margin-left:10px}
.systems{position:absolute;left:62px;bottom:94px;display:flex;align-items:center;gap:14px;color:#e8e9f4;font-size:18px;letter-spacing:-.025em}
.systems span{padding:7px 14px;border:1px solid #ffffff3d;border-radius:24px;background:#0b0c1a55}
.signature{position:absolute;display:flex;align-items:center;gap:8px;font-size:45px;letter-spacing:-.055em;font-weight:655}
.art-label{position:absolute;font-size:26px;letter-spacing:-.03em;font-weight:580;color:#ecf0ff}
.signature img{width:72px;height:72px}

`
function phone(src, style, dark = false) {
  return `<figure class="phone" style="${style}"><div class="status ${dark ? 'dark' : ''}">9:41<svg width="35" height="10" viewBox="0 0 35 10" fill="currentColor"><path d="M1 2.7Q6-1 11 2.7L6 9Z M12 9L20 1V9Z"/><rect x="25" y="2" width="8" height="7" rx="1"/><path d="M27 1H31V2H27Z"/></svg></div><img src="${src}"></figure>`
}
async function art(page, file, html, width, height) {
  await page.setViewportSize({ width, height })
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>${css}</style>${html}`)
  await page.evaluate(() => document.fonts.ready)
  if (!file.startsWith('workspace.'))
    await page.screenshot({ path: dir + '/' + file + '.png', omitBackground: true })
  if (file !== 'mark')
    await page.screenshot({
      path: 'out/release-art/' + file + '.jpg',
      type: 'jpeg',
      quality: 93,
      scale: 'css',
    })
}
try {
  const layout = await context.newPage()
  await art(
    layout,
    'mark',
    `<style>body{background:transparent}</style><img src="${icon}" width="128" height="128">`,
    128,
    128,
  )
  for (const lang of ['en', 'ru']) {
    const ru = lang === 'ru'
    const c = await context.newPage()
    await c.addInitScript((value) => {
      if (window === window.top) localStorage.setItem('cove.language', JSON.stringify(value))
    }, lang)
    const chat = await screen(c, lang, 'assistant&dark', 1000, 790, true, 'conversation')
    const home = await screen(c, lang, 'assistant&dark', 372, 790)
    const tabs = await screen(c, lang, 'tabs&files', 1320, 890, true, 'tabs')
    const picker = await screen(c, lang, 'accounts&dark', 1150, 898, true, '', '.agent-picker')
    const workers = await screen(c, lang, 'team&dark', 1120, 790, true, '', '.menu-workers')
    const question = await screen(c, lang, 'team&folded&dark', 1120, 790, true, 'worker-decisions',
      (page) => page.frameLocator('#plugslot iframe').locator('[data-key="worker-questions"]'))
    await art(
      layout,
      'assistant.' + lang,
      `<main class="stage hero" style="background:radial-gradient(ellipse at 98% 20%,#2d536f,transparent 58%),radial-gradient(ellipse at 14% 94%,#493e85,transparent 63%),#10121f">${waves()}
      <figure class="mac" style="top:52px;left:77px;width:832px"><img src="${chat}"><i class="lights"></i></figure>
      ${phone(home, 'top:63px;right:82px;width:285px', true)}
    </main>`,
      1320,
      760,
    )
    await art(
      layout,
      'tabs.' + lang,
      `<main class="stage light" style="background:radial-gradient(ellipse at 17% 14%,#f1f3fc,transparent 60%),linear-gradient(112deg,#cdd6f0,#ebe0fb 63%,#f2dce9)">${waves(true)}
      <figure class="mac" style="top:47px;left:166px;width:988px"><img src="${tabs}"><i class="lights"></i></figure>
    </main>`,
      1320,
      760,
    )
    await art(
      layout,
      'agents.' + lang,
      `<main class="stage hero">${waves()}
      <div class="art-label" style="left:95px;top:83px">${ru ? 'Модель и глубина рассуждения' : 'Model and reasoning effort'}</div>
      <figure class="mac" style="left:95px;top:138px;width:549px"><img src="${picker}"></figure>
      <div class="art-label" style="left:737px;top:83px">${ru ? 'Параллельные проверки' : 'Parallel checks'}</div>
      <figure class="mac" style="left:737px;top:138px;width:483px"><img src="${workers}"></figure>
      <figure class="mac" style="left:95px;top:544px;width:549px"><img src="${question}"></figure>
    </main>`,
      1320,
      760,
    )
    const desk = await screen(c, lang, 'dark&files', 1160, 884, true)
    const terminal = await screen(c, lang, 'term&dark', 370, 794)
    const app = await screen(c, lang, '', 372, 790)
    const nav = await screen(c, lang, 'nav&dark', 372, 790)
    const steps = await screen(c, lang, 'panel=progress&dark', 372, 790)
    const board = await screen(c, lang, 'view=board', 1180, 720, true)
    const mark = `<div class="signature" style="left:54px;top:86px"><img src="${icon}">Riff</div>`
    const consoleWindow = `<div class="bar"><i class="lights"></i>${ru ? 'Терминал' : 'Terminal'}</div><div class="output"><img src="${terminal}"></div>`
    await art(
      layout,
      'workspace.' + lang,
      `<main class="stage hero">${waves()}
      <figure class="mac" style="top:44px;left:300px;width:867px"><img src="${desk}"><i class="lights"></i></figure>
      <div class="command" style="left:125px;top:455px;transform:scale(1.16);transform-origin:0 100%">${consoleWindow}</div>
    </main>`,
      1320,
      760,
    )
    await art(
      layout,
      'hero.' + lang,
      `<main class="stage hero">${waves()}${mark}
      <div class="title" style="top:209px;left:61px">${ru ? 'Агенты для<br>разработки<br><em>в одном окне.</em>' : 'Coding agents<br>in one<br><em>workspace.</em>'}</div>
      <div class="caption">${ru ? 'Чаты, терминал и задачи.' : 'Chats, terminal and tasks.'}</div>
      <div class="systems"><span>macOS</span><span>Android</span></div>
      <figure class="mac" style="top:62px;right:47px;width:818px"><img src="${desk}"><i class="lights"></i></figure>
      <div class="command">${consoleWindow}</div>
    </main>`,
      1320,
      760,
    )
    await art(
      layout,
      'mobile.' + lang,
      `<main class="stage light">${waves(true)}
      ${phone(nav, 'top:83px;left:187px;width:285px', true)}
      ${phone(steps, 'top:83px;right:187px;width:285px', true)}
      ${phone(app, 'top:31px;left:503px;width:314px')}
    </main>`,
      1320,
      760,
    )
    await art(
      layout,
      'board.' + lang,
      `<main class="stage light">${waves(true)}
      <figure class="mac" style="top:61px;left:136px;width:1048px"><img src="${board}"><i class="lights"></i></figure>
    </main>`,
      1320,
      760,
    )
    await c.close()
    console.log(lang + ' · desktop, phones, tasks')
  }
} finally {
  await browser.close()
}

const compute = 'out/release-art/compute'
execFileSync(process.execPath, ['test/power.mjs', 'chromium'], {
  env: { ...process.env, RIFF_ANDROID: '0', RIFF_POWER_SCREEN: compute },
  stdio: 'inherit',
})
copyFileSync(compute + '-full.png', dir + '/compute.ru.png')
copyFileSync(compute + '-light.png', dir + '/compute.en.png')
