// Render a private GitHub archive, bilingual release notes and a portable page.
// Only the demo artwork and the explicit package metadata go into the page.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { strict as assert } from 'node:assert'
const read = (f) => readFileSync(f, 'utf8')
const url = 'https://github.com/kslive/riff'
const releases = JSON.parse(read('docs/release/versions.json'))
const latest = releases[0]
const tag = (r) => 'v' + r.version + '-preview'
const link = (r) => url + '/releases/tag/' + tag(r)
const asset = (r, name) => url + '/releases/download/' + tag(r) + '/' + name
const code = url + '/blob/' + tag(latest) + '/'
const ext = (lang) => (lang === 'ru' ? '.ru' : '')
const output = 'out/releases'
mkdirSync(output, { recursive: true })
const hash = (v) => createHash('sha256').update(v).digest('hex')
const data = (file, type) => 'data:' + type + ';base64,' + readFileSync(file).toString('base64')
const icon = data('docs/release/mark.png', 'image/png')
const packageNames = { mac: 'macOS', android: 'Android', server: 'Riff Server' }
const sizes = (p, l) =>
  (p.bytes / 1e6).toFixed(1).replace('.', l === 'ru' ? ',' : '.') + (l === 'ru' ? ' МБ' : ' MB')
const date = (r, l) =>
  new Date(r.date + 'T00:00:00Z').toLocaleDateString(l === 'ru' ? 'ru-RU' : 'en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
const archiveURL = (lang) => code + 'docs/releases' + ext(lang) + '.md'
const text = {
  en: {
    title: 'Riff releases',
    archive: 'Releases',
    install: 'Install',
    license: 'License',
    prerelease: 'Preview',
    build: 'Build',
    headline: 'A lightweight Orca clone with a Rust core.',
    summary: 'Chat with coding agents, run commands and review the result in one window.',
    footprint:
      'Riff uses the system WebKit and Android WebView. Offline dictation accounts for 36.1 MB of the Mac download.',
    language: 'Language',
    size: 'Size',
    updates: 'Updates',
    prev: 'Previous screenshot',
    next: 'Next screenshot',
    primary: 'Download for Mac',
    secondary: 'Android APK',
    guide: 'User guide',
    all: 'All',
    checks: 'Checksums',
    offline: 'Offline release page',
    download: 'Download',
    access: 'Downloads require access to the private repository.',
    action: 'Copy SHA-256',
    copied: 'Copied',
    manualCopy: 'Select and copy this checksum',
    platforms: {
      mac: 'Apple Silicon · macOS 14+',
      android: 'Phone or tablet · ARM64 · Android 9+',
      server: 'Background host · Apple Silicon · macOS 14+',
    },
    tabs: ['Workspace', 'Android', 'Tasks'],
    open: 'Enlarge screenshot',
    close: 'Close',
    gallery: 'Screenshots',
    alt: [
      'A chat, a radio player preview, terminal test results and a Progress panel.',
      'A chat list, a player and a pending question on Android.',
      'The task board grouped by status.',
    ],
    slides: 'Localized illustrations use fictional projects. The app interface is in Russian.',
    notes: {
      18: [
        'Chat history, message queue and Android',
        [
          'Pick up a chat on Android. Open a file from Progress or answer a question from the agent while a build runs.',
          'Open the full conversation at once. Command details load as you expand them. Tool activity no longer splits words in a reply.',
          'Use Enter to queue a message while the agent is busy. Press ⌘Enter to send the first queued message now, or the current draft if the queue is empty.',
          'Riff checks signed builds for Mac and Android separately. A Mac-only release no longer hides the latest Android package.',
        ],
      ],
      14: [
        'Background server for Mac',
        [
          'Run the full app on one Mac and install just the server on the others. Open files from Progress in separate tabs next to the conversation.',
          'Discover agent profiles and MCP tools on each Mac. Keep the computer awake while a job is running.',
        ],
      ],
      5: [
        'First paired preview',
        [
          'Connect a Mac to Android, review tasks, open terminals and inspect shared results.',
          'This archive uses the original package names. For a new installation, use the current preview.',
        ],
      ],
    },
    setup: [
      [
        'macOS',
        'Unzip Riff, move it to Applications and open it. Press ⌘I to choose a project. Click + to start a chat. The preview has a local signature and is not notarized by Apple.',
      ],
      [
        'Android',
        'Install the APK and scan the invitation QR code from ⌘I on your Mac. To keep your connections, install updates over the existing app.',
      ],
      [
        'Optional server',
        'Extract the server ZIP on the other Mac. Run the command below as the signed-in user, then press ⌘N on the main Mac.',
      ],
    ],
    update:
      'Check for updates in Settings → Management → Riff. The Mac uses GitHub CLI with access to this repository or imports signed packages from a folder. Android downloads from that Mac and asks before installing. The server updates separately.',
    trust:
      'Pair only devices you trust. New chats use full access where supported. Choose Ask in the shield menu before sending a message if you want to review actions.',
    rights: 'All rights reserved.',
    third: 'Third-party notices',
    terms: 'Riff license',
    learn: 'Update guide',
    package: 'Package',
    current: 'Latest',
  },
  ru: {
    title: 'Релизы Riff',
    archive: 'Релизы',
    install: 'Установка',
    license: 'Лицензия',
    prerelease: 'Превью',
    build: 'Сборка',
    headline: 'Лёгкий клон Orca с ядром на Rust.',
    summary: 'Общайся с агентами, запускай команды и проверяй результат в одном окне.',
    footprint:
      'Riff использует системные WebKit и Android WebView. В архиве для Mac 36,1 МБ занимает офлайн-диктовка.',
    language: 'Язык',
    size: 'Размер',
    updates: 'Обновления',
    prev: 'Предыдущее изображение',
    next: 'Следующее изображение',
    primary: 'Скачать для Mac',
    secondary: 'APK для Android',
    guide: 'Руководство',
    all: 'Все',
    checks: 'Контрольные суммы',
    offline: 'Страница релизов для скачивания',
    download: 'Скачать',
    access: 'Для загрузки нужен доступ к приватному репозиторию.',
    action: 'Скопировать SHA-256',
    copied: 'Скопировано',
    manualCopy: 'Выдели и скопируй контрольную сумму',
    platforms: {
      mac: 'Apple Silicon · macOS 14+',
      android: 'Телефон или планшет · ARM64 · Android 9+',
      server: 'Фоновый сервер · Apple Silicon · macOS 14+',
    },
    tabs: ['Обзор', 'Android', 'Задачи'],
    open: 'Увеличить изображение',
    close: 'Закрыть',
    gallery: 'Иллюстрации',
    alt: [
      'Чат, макет плеера, результаты тестов в терминале и панель прогресса.',
      'Список чатов, плеер и вопрос агента на Android.',
      'Доска задач с группировкой по статусу.',
    ],
    slides: 'На иллюстрациях показаны вымышленные проекты. Интерфейс приложения на русском языке.',
    notes: {
      18: [
        'История чата, очередь сообщений и Android',
        [
          'Продолжай чат на Android. Пока идёт сборка, открой файл из «Прогресса» или ответь на вопрос агента.',
          'История чата открывается целиком. Подробности команд загружаются при раскрытии. Действия агента больше не разрывают слова в ответе.',
          'Пока агент работает, Enter ставит сообщение в очередь. По ⌘Enter сразу отправляется первое сообщение из очереди. Если очередь пуста, отправится черновик.',
          'Riff проверяет подписанные сборки Mac и Android отдельно. Выпуск только для Mac больше не скрывает последнее обновление Android.',
        ],
      ],
      14: [
        'Фоновый сервер для Mac',
        [
          'На основном Маке работает приложение, остальным хватает сервера. Файлы из «Прогресса» открываются во вкладках чата.',
          'На каждом Маке Riff находит профили агентов и инструменты MCP. Можно запретить переход в сон, пока агент работает.',
        ],
      ],
      5: [
        'Первое превью с привязкой устройств',
        [
          'Появилось подключение Android к Маку, просмотр задач, терминалов и результатов работы.',
          'В архиве сохранены исходные имена пакетов. Для первой установки используй текущее превью.',
        ],
      ],
    },
    setup: [
      [
        'macOS',
        'Распакуй Riff, перенеси в «Программы» и открой. Нажми ⌘I, выбери папку проекта и нажми + для нового чата. У превью локальная подпись без нотариального заверения Apple.',
      ],
      [
        'Android',
        'Установи APK и отсканируй QR-код приглашения из меню ⌘I на Маке. Чтобы сохранить привязки, ставь обновления поверх приложения.',
      ],
      [
        'Сервер по желанию',
        'Распакуй архив сервера на другом Маке. Выполни команду ниже под своей учётной записью, затем нажми ⌘N на основном Маке.',
      ],
    ],
    update:
      'Открой Настройки → Управление → Riff и нажми «Проверить». Для обновления через GitHub CLI нужен доступ к репозиторию. Ещё можно выбрать папку с подписанными пакетами. Android скачивает их с этого Мака и запрашивает подтверждение. Сервер обновляется отдельно.',
    trust:
      'Подключай только доверенные устройства. В новых чатах у совместимых агентов полный доступ. Чтобы подтверждать действия, выбери «Спрашивать» в меню щита перед отправкой сообщения.',
    rights: 'Все права защищены.',
    third: 'Сторонние компоненты',
    terms: 'Лицензия Riff',
    learn: 'Обновление и OTA',
    package: 'Пакет',
    current: 'Последняя',
  },
}
const filename = (lang, s) => s + ext(lang) + '.md'
const art = ['workspace', 'mobile', 'board']
const header = (lang) =>
  lang === 'ru' ? '[English](releases.md) · **Русский**' : '**English** · [Русский](releases.ru.md)'
const license = (l) => (l === 'ru' ? 'LICENSE.ru.md' : 'LICENSE')
function markdown(r, l, tagPage = false) {
  const t = text[l],
    [title, items] = t.notes[r.build]
  const heading = tagPage
    ? '## ' + (l === 'ru' ? 'Русский' : 'English') + ' · ' + title
    : '## [' + r.version + ' · ' + title + '](' + link(r) + ')'
  const overview = [
    heading,
    '**' + date(r, l) + '** · ' + t.build + ' ' + r.build + ' · ' + t.prerelease,
  ]
  if (r === latest)
    overview.push(
      '**' + t.headline + '** ' + t.summary,
      '![' +
        t.alt[0] +
        '](' +
        (tagPage ? code + 'docs/' : '') +
        'release/hero.' +
        l +
        '.png' +
        (tagPage ? '?raw=1' : '') +
        ')',
    )
  overview.push(items.map((v) => '- ' + v).join('\n'))
  const table = ['| ' + t.package + ' | ' + t.download + ' | ' + t.size + ' |', '| --- | --- | ---: |']
  for (const [k, p] of Object.entries(r.packages)) {
    table.push(
      '| ' +
        packageNames[k] +
        ' · ' +
        t.platforms[k] +
        ' | [`' +
        p.file +
        '`](' +
        asset(r, p.file) +
        ') | ' +
        sizes(p, l) +
        ' |',
    )
  }
  overview.push(table.join('\n'))
  const links = ['[' + t.checks + '](' + asset(r, 'SHA256SUMS') + ')']
  if (r === latest) {
    links.push(
      '[' + t.guide + '](' + (tagPage ? code + 'docs/' : '') + filename(l, 'guide') + ')',
      '[' + t.learn + '](' + (tagPage ? code + 'docs/' : '') + filename(l, 'updates') + ')',
      '[' + t.offline + '](' + asset(r, 'Riff-Releases.html') + ')',
    )
    overview.push(t.footprint, t.update, '> ' + t.trust, t.slides)
  }
  overview.push(links.join(' · '))
  return overview.join('\n\n')
}
for (const [i, r] of releases.entries()) {
  assert.match(r.version, /^\d+[.]\d+[.]\d+$/)
  assert(Number.isSafeInteger(r.build) && r.build > 0 && (!i || r.build < releases[i - 1].build))
  assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/)
  assert(Object.keys(r.packages).every((key) => Object.hasOwn(packageNames, key)))
  for (const p of Object.values(r.packages)) {
    assert.match(p.file, /^[a-zA-Z0-9][a-zA-Z0-9.-]+$/)
    assert(Number.isSafeInteger(p.bytes) && p.bytes > 0)
    assert.match(p.sha256, /^[a-f0-9]{64}$/)
    if (r === latest && process.argv[2]) {
      const bytes = readFileSync(process.argv[2] + '/' + p.file)
      assert.equal(bytes.length, p.bytes)
      assert.equal(hash(bytes), p.sha256)
    }
  }
}
for (const l of ['en', 'ru']) {
  const t = text[l]
  const archive = [
    '# ' + t.title,
    header(l) + ' · [Riff](../' + filename(l, 'README') + ') · [GitHub Releases](' + url + '/releases)',
    t.access,
    ...releases.map((r) => markdown(r, l)),
    '[© 2026 Riff. ' +
      t.rights +
      '](../' +
      license(l) +
      ') · [' +
      t.third +
      '](' +
      filename(l, 'notices') +
      ')',
  ]
  writeFileSync('docs/' + filename(l, 'releases'), archive.join('\n\n') + '\n')
}
const notes = [
  '**[English](' + archiveURL('en') + ') · [Русский](' + archiveURL('ru') + ')**',
  ...['en', 'ru'].map((l) => markdown(latest, l, true)),
  '[License](' +
    code +
    'LICENSE) · [Лицензия](' +
    code +
    'LICENSE.ru.md) · [TinyASR source](' +
    asset(latest, 'tinyasr-cli-source.tar.gz') +
    ')',
]
writeFileSync(output + '/notes.md', notes.join('\n\n') + '\n')
const artwork = Object.fromEntries(
  ['ru', 'en'].map((l) => [
    l,
    art.map((name) => data('out/release-art/' + name + '.' + l + '.jpg', 'image/jpeg')),
  ]),
)
const payload = JSON.stringify({ url, text, artwork, releases, packageNames }).replaceAll('<', '\\u003c')
const template = read('scripts/release-page.html')
const html = template.replaceAll('@@ICON@@', icon).replace('@@DATA@@', () => payload)
assert(!html.includes('@@'))
writeFileSync(output + '/Riff-Releases.html', html)
console.log('Bilingual release page · ' + Buffer.byteLength(html) + ' bytes')
