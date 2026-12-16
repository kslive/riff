# Релизы Riff

[English](releases.md) · **Русский** · [Riff](../README.ru.md) · [GitHub Releases](https://github.com/kslive/riff/releases)

Для загрузки нужен доступ к приватному репозиторию.

## [0.1.8 · История чата, очередь сообщений и Android](https://github.com/kslive/riff/releases/tag/v0.1.8-preview)

**16 декабря 2026 г.** · Сборка 18 · Превью

**Лёгкий клон Orca с ядром на Rust.** Общайся с агентами, запускай команды и проверяй результат в одном окне.

![Чат, макет плеера, результаты тестов в терминале и панель прогресса.](release/hero.ru.png)

- Продолжай чат на Android. Пока идёт сборка, открой файл из «Прогресса» или ответь на вопрос агента.
- История чата открывается целиком. Подробности команд загружаются при раскрытии. Действия агента больше не разрывают слова в ответе.
- Пока агент работает, Enter ставит сообщение в очередь. По ⌘Enter сразу отправляется первое сообщение из очереди. Если очередь пуста, отправится черновик.
- Riff проверяет подписанные сборки Mac и Android отдельно. Выпуск только для Mac больше не скрывает последнее обновление Android.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-macOS.zip) | 46,9 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-arm64.apk) | 2,2 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-Server.zip) | 2,7 МБ |

Riff использует системные WebKit и Android WebView. В архиве для Mac 36,1 МБ занимает офлайн-диктовка.

Открой Настройки → Управление → Riff и нажми «Проверить». Для обновления через GitHub CLI нужен доступ к репозиторию. Ещё можно выбрать папку с подписанными пакетами. Android скачивает их с этого Мака и запрашивает подтверждение. Сервер обновляется отдельно.

> Подключай только доверенные устройства. В новых чатах у совместимых агентов полный доступ. Чтобы подтверждать действия, выбери «Спрашивать» в меню щита перед отправкой сообщения.

На иллюстрациях показаны вымышленные проекты. Интерфейс приложения на русском языке.

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.8-preview/SHA256SUMS) · [Руководство](guide.ru.md) · [Обновление и OTA](updates.ru.md) · [Страница релизов для скачивания](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-Releases.html)

## [0.1.4 · Фоновый сервер для Mac](https://github.com/kslive/riff/releases/tag/v0.1.4-preview)

**15 декабря 2026 г.** · Сборка 14 · Превью

- На основном Маке работает приложение, остальным хватает сервера. Файлы из «Прогресса» открываются во вкладках чата.
- На каждом Маке Riff находит профили агентов и инструменты MCP. Можно запретить переход в сон, пока агент работает.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.4-preview/Riff-macOS.zip) | 45,5 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.4-preview/Riff-Server.zip) | 2,6 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.4-preview/SHA256SUMS)

## [0.1.3 · Первое превью с привязкой устройств](https://github.com/kslive/riff/releases/tag/v0.1.3-preview)

**15 декабря 2026 г.** · Сборка 5 · Превью

- Появилось подключение Android к Маку, просмотр задач, терминалов и результатов работы.
- В архиве сохранены исходные имена пакетов. Для первой установки используй текущее превью.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Cove-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.3-preview/Cove-arm64.apk) | 2,4 МБ |
| macOS · Apple Silicon · macOS 14+ | [`Cove-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.3-preview/Cove-macOS.zip) | 9,3 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.3-preview/SHA256SUMS)

[© 2026 Riff. Все права защищены.](../LICENSE.ru.md) · [Сторонние компоненты](notices.ru.md)
