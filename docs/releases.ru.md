# Релизы Riff

[English](releases.md) · **Русский** · [Riff](../README.ru.md) · [GitHub Releases](https://github.com/kslive/riff/releases)

Открытый код · MIT · Apple Silicon и ARM64

## [0.1.68 · Возврат в чат и отправка без скачков](https://github.com/kslive/riff/releases/tag/v0.1.68)

**2 января 2027 г.** · Сборка 79 · Релиз

**Агенты для разработки в одном окне.** Запускай задачи на Mac. Следи за ходом работы, отвечай на вопросы и проверяй результат на Android.

![Чат, макет плеера, результаты тестов в терминале и панель прогресса.](release/hero.ru.png)

- После перезапуска на Android Riff сначала проверяет сохранённое подключение. Если Мак недоступен, можно повторить попытку без нового QR-кода.
- Выбранное имя Мака появляется вместе с его чатами. Если за время загрузки ты открыл другой чат, Riff оставит его на экране и сохранит черновик.
- При отправке сообщение и индикатор появляются вместе. Когда Мак подтверждает отправку, текст остаётся на месте. Переходы учитывают настройку уменьшения движения.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.68/Riff-macOS.zip) | 50,7 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.68/Riff-arm64.apk) | 38,8 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.68/Riff-Server.zip) | 3,9 МБ |

### Ассистент · Где нужен мой ответ?

Спроси Ассистента голосом или текстом. Он найдёт задачу по названию, проекту или агенту. Запрос о статусе не запускает работу заново.

> «Попроси @Экспорт дорожек сохранить звук в WAV и приложить отчёт».

![Ассистент показывает два вопроса и результат поручения на Маке и Android.](release/assistant.ru.png)

В исходном чате сохраняются агент и история. Открой карточку поручения, чтобы проверить результат или запрос прав. На Mac и Android можно диктовать по-русски и по-английски без интернета.

### Возможности

- **Агенты** · Выбери модель и глубину рассуждения. Поручи Kimi и GLM параллельно проверить разные экраны.
- **Вкладки** · Переключайся между отчётом, записью экрана, HTML-макетом и терминалом во вкладках чата.
- **Задачи** · Найди вопрос, который задерживает сборку, ответь и вернись на доску за готовыми результатами.
- **Android** · Если агенту нужен ответ, на Android придёт уведомление. Нажми на него, чтобы открыть чат, проверить отчёт и ответить.

Riff использует системные WebKit и Android WebView. В обеих сборках есть офлайн-диктовка.

Открой Настройки → Управление → Riff и нажми «Проверить». Mac скачивает открытые релизы без входа в GitHub. Можно также выбрать папку с подписанными пакетами. Android скачивает их с этого Мака и запрашивает подтверждение. Сервер обновляется отдельно.

> Подключай только доверенные устройства. В новых чатах у совместимых агентов полный доступ. Чтобы подтверждать действия, выбери «Спрашивать» в меню щита перед отправкой сообщения.

На снимках показаны вымышленные проекты в русском интерфейсе. Сменить язык можно в разделе «Настройки → Оформление → Язык».

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.68/SHA256SUMS) · [Руководство](guide.ru.md) · [Обновление и OTA](updates.ru.md) · [Страница релизов для скачивания](https://github.com/kslive/riff/releases/download/v0.1.68/Riff-Releases.html) · [Знакомство с Riff](../README.ru.md)

## [0.1.67 · Несколько вопросов в «Прогрессе»](https://github.com/kslive/riff/releases/tag/v0.1.67)

**29 декабря 2026 г.** · Сборка 78 · Релиз

- Агент может задать сразу несколько вопросов. Открой «Прогресс» и отвечай в любом порядке. Счётчик на значке учитывает и вопросы субагентов.
- У каждого вопроса свой черновик в текущем окне. Ответ с другого устройства закрывает только выбранный вопрос. История решений хранится во вкладке «Ответы». Запросы разрешений по-прежнему появляются в чате.
- Обнови приложение на своём устройстве и Riff или Riff Server на Маке, где работает чат. Старый сервер позволяет держать открытым только один вопрос.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.67/Riff-macOS.zip) | 50,7 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.67/Riff-arm64.apk) | 38,8 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.67/Riff-Server.zip) | 3,9 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.67/SHA256SUMS)

## [0.1.66 · Ответ на конкретное сообщение](https://github.com/kslive/riff/releases/tag/v0.1.66)

**29 декабря 2026 г.** · Сборка 77 · Релиз

- Наведи курсор на своё сообщение или реплику агента и нажми стрелку «Ответить». На Android можно также смахнуть сообщение влево.
- Над черновиком появится цитата. Агент получит исходный текст вместе с ответом, даже если он попадёт в очередь. Нажми на цитату в чате, чтобы вернуться к оригиналу.
- Обнови приложение на своём устройстве и Riff или Riff Server на Маке, где работает чат.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.66/Riff-macOS.zip) | 50,7 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.66/Riff-arm64.apk) | 38,8 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.66/Riff-Server.zip) | 3,9 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.66/SHA256SUMS)

## [0.1.65 · Отправка сообщений при полной загрузке субагентов](https://github.com/kslive/riff/releases/tag/v0.1.65)

**29 декабря 2026 г.** · Сборка 76 · Релиз

- Теперь можно начать новый чат или продолжить существующий, даже если на Маке заняты все места для субагентов.
- Если агент уже отвечает, следующее сообщение по-прежнему попадает в очередь этого чата. При запуске нового субагента Riff проверяет нагрузку на Мак.
- Обнови Riff или Riff Server на Маке, где работает чат. Исправление действует и для сообщений с Android.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.65/Riff-macOS.zip) | 50,6 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.65/Riff-arm64.apk) | 38,8 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.65/Riff-Server.zip) | 3,9 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.65/SHA256SUMS)

## [0.1.64 · Восстановление уведомлений на Android](https://github.com/kslive/riff/releases/tag/v0.1.64)

**29 декабря 2026 г.** · Сборка 75 · Релиз

- Если Android временно запрещает запуск службы уведомлений, Riff сохраняет настройку и повторяет попытку при следующем открытии приложения. Если ты сам выключил уведомления, они останутся выключенными.
- Открой «Настройки → Уведомления агентов». Нажми «Включено», чтобы вернуть смахнутое уведомление о связи, затем «Отправить пробное уведомление», чтобы проверить показ результатов. Riff подскажет, какие категории отключены в Android.
- Обнови также Riff или Riff Server на Маке с агентом. Теперь уведомление об ответе основного агента приходит, даже если Riff оставил открытым автоматически созданный план. Субагенты по-прежнему не присылают отдельных уведомлений.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.64/Riff-macOS.zip) | 50,6 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.64/Riff-arm64.apk) | 38,8 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.64/Riff-Server.zip) | 3,9 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.64/SHA256SUMS)

## [0.1.63 · Свои скиллы для любого агента на Маке](https://github.com/kslive/riff/releases/tag/v0.1.63)

**28 декабря 2026 г.** · Сборка 74 · Релиз

- Попроси агента оформить твои правила в виде скилла. Проверь черновик в чате и сохрани для одной папки или всех чатов на Маке, где работает агент.
- Введи /skill для выбора вручную или доверь Riff подбор по описанию. Изменить, выключить или удалить скилл можно в «Настройки → Скиллы». Открытые чаты подхватят изменения со следующего хода.
- Обнови Riff или Riff Server на Маке с агентом и приложение, где проверяешь черновики. У каждого Мака свой каталог. Права агентов остаются прежними.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.63/Riff-macOS.zip) | 50,6 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.63/Riff-arm64.apk) | 38,8 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.63/Riff-Server.zip) | 3,9 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.63/SHA256SUMS)

## [0.1.62 · Kimi сохраняет выбранный режим доступа в фоне](https://github.com/kslive/riff/releases/tag/v0.1.62)

**27 декабря 2026 г.** · Сборка 73 · Релиз

- В Kimi Code 2.11.0 «Полный доступ» теперь действует до последнего фонового ответа. Riff больше не переключает Kimi в режим «Спрашивать» посреди работы.
- У каждого сообщения в очереди остаётся свой режим. Ограничения профиля и отдельные запросы подтверждения сохраняются.
- Обнови Riff или Riff Server на том Маке, где работает Kimi. Одного обновления Android для этого исправления недостаточно.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.62/Riff-macOS.zip) | 50,6 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.62/Riff-arm64.apk) | 38,8 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.62/Riff-Server.zip) | 3,8 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.62/SHA256SUMS)

## [0.1.61 · Фоновые ответы Kimi и длинные сообщения](https://github.com/kslive/riff/releases/tag/v0.1.61)

**26 декабря 2026 г.** · Сборка 72 · Релиз

- В Kimi Code 2.11.0 фоновая команда может закончиться после первого ответа. Теперь продолжение появляется в том же чате, даже если ты больше ничего не пишешь.
- Если Kimi сообщил, что занят и не принял сообщение, Riff подождёт и повторит отправку. Если неизвестно, дошло ли сообщение, Riff покажет ошибку и оставит решение за тобой.
- В сообщениях и при правке очереди можно использовать до 128 КиБ текста в UTF-8. Более длинный текст можно прикрепить файлом.
- Обнови Riff или Riff Server на том Маке, где работает Kimi. Обновление Android само по себе не меняет версию на Маке.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.61/Riff-macOS.zip) | 50,6 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.61/Riff-arm64.apk) | 38,8 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.61/Riff-Server.zip) | 3,8 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.61/SHA256SUMS)

## [0.1.60 · Быстрая отправка в чате и «Прогрессе», плавная прокрутка и права субагентов](https://github.com/kslive/riff/releases/tag/v0.1.60)

**26 декабря 2026 г.** · Сборка 71 · Релиз

- Текст сообщения больше не сереет. Сразу после подтверждения с Мака можно писать дальше. Ответ в «Прогрессе» тоже виден сразу, пока обновляется список чатов. На Android для отправки выделены отдельные потоки.
- Кнопка фоновой команды появляется поверх чата. При запуске и завершении команды переписка и поле ввода остаются на месте.
- Новые субагенты Riff в том же проекте наследуют режим доступа главного агента, в том числе полный доступ, даже с другим профилем. Если профиль не поддерживает этот режим, он запросит разрешение. Модель и скорость у каждого профиля свои.
- Обнови устройство, на котором читаешь чат, и Мак, на котором работает агент. Перед делегированием проверь режим доступа главного агента.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.60/Riff-macOS.zip) | 50,5 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.60/Riff-arm64.apk) | 38,8 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.60/Riff-Server.zip) | 3,8 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.60/SHA256SUMS)

## [0.1.59 · Масштаб интерфейса на Android](https://github.com/kslive/riff/releases/tag/v0.1.59)

**26 декабря 2026 г.** · Сборка 70 · Релиз

- При сведении и разведении пальцев чат, кнопки и поле ввода сохраняют обычный размер. Это работает и после поворота телефона.
- Фотографии по-прежнему можно увеличивать в просмотрщике, а размер текста в чате менять в настройках.
- Установи обновление Android поверх текущей версии. Приложение для Мака содержит тот же подписанный APK для подключённых телефонов.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.59/Riff-macOS.zip) | 50,5 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.59/Riff-arm64.apk) | 38,8 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.59/Riff-Server.zip) | 3,8 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.59/SHA256SUMS)

## [0.1.58 · Раскрываемые сводки и прокрутка списка субагентов](https://github.com/kslive/riff/releases/tag/v0.1.58)

**24 декабря 2026 г.** · Сборка 69 · Релиз

- Нажми «Размышление», чтобы прочитать сводку от модели. Текст остаётся открытым, пока приходят новые сообщения. Если сводки нет, после завершения этапа в чате не остаётся пустого таймера.
- В чате видно, кто из субагентов работает и кто уже закончил. Список сохраняет место при обновлении. Riff учитывает встроенных помощников Claude Code и при возобновлении чата без исходного события запуска.
- В «Прогрессе» и «Задачах» сразу виден экран загрузки. Если панель не открылась, можно повторить попытку. В «Активности» остались заметки агента. Служебные записи команд и инструментов исключены и в истории.
- Обнови Мак с агентом и устройство, на котором читаешь чат. Если раньше сохранилось только время, текст сводки восстановить нельзя. Как и в сборке 68, в раскрытых командах могут быть ключи и пароли. Проверь их перед отправкой снимка экрана.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.58/Riff-macOS.zip) | 50,5 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.58/Riff-arm64.apk) | 38,8 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.58/Riff-Server.zip) | 3,8 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.58/SHA256SUMS)

## [0.1.57 · Встроенные навыки, субагенты и карточки файлов](https://github.com/kslive/riff/releases/tag/v0.1.57)

**23 декабря 2026 г.** · Сборка 68 · Релиз

- В Riff встроены 24 навыка. На Маке, где идёт работа, агент получает инструкции для текущего этапа. Они доступны и в существующих чатах после обновления, без ручной настройки.
- «Прогресс» показывает операции хоста и время последнего подтверждения. Если агент пропустил создание плана, Riff соберёт предварительный план из наблюдаемых действий. Проверку результата агент отмечает отдельно.
- В чате видны работающие и недавние субагенты. Если провайдер сообщает о размышлении, Riff показывает этот этап. При наличии публичной сводки её можно раскрыть. Отправленные документы и архивы получили отдельные карточки.
- В деталях новых команд видны исходный текст и вывод для всех профилей. Ключи и пароли в этом выводе тоже видны. Проверь содержимое перед копированием и отправкой снимка экрана. Ранее скрытые данные не восстанавливаются.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.57/Riff-macOS.zip) | 50,5 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.57/Riff-arm64.apk) | 38,8 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.57/Riff-Server.zip) | 3,8 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.57/SHA256SUMS)

## [0.1.56 · Чат на Маке сохраняет место чтения при изменении размера окна](https://github.com/kslive/riff/releases/tag/v0.1.56)

**23 декабря 2026 г.** · Сборка 67 · Релиз

- После растягивания окна переписка могла исчезнуть с экрана, в том числе при свёрнутой боковой панели. Теперь Riff переносит строки и восстанавливает прокрутку в одном кадре.
- Если ты следишь за ответом агента, его конец остаётся на экране. При чтении выше по переписке Riff сохраняет место в абзаце или строку таблицы, пока поступает новый текст.
- При перетягивании границы боковой панели Riff сохраняет сообщения на экране и пропускает повторный разбор истории. Обнови Мак, на котором читаешь чат.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.56/Riff-macOS.zip) | 50,3 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.56/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.56/Riff-Server.zip) | 3,7 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.56/SHA256SUMS)

## [0.1.55 · Полные ответы в «Прогрессе» и анимация «Ассистента»](https://github.com/kslive/riff/releases/tag/v0.1.55)

**23 декабря 2026 г.** · Сборка 66 · Релиз

- В «Прогрессе» можно прочитать каждый вариант целиком до отправки. В узкой панели длинные варианты, рекомендации и сохранённые ответы переносятся на новые строки. Кнопки быстрых ответов растут по высоте вместе с текстом.
- Кольцо «Ассистента» продолжает вращаться при чтении, в том числе когда боковая панель свёрнута до значков. В фоновом окне анимация приостанавливается. Настройки уменьшения движения и отключения анимации сохраняются.
- В обновление вошли и изменения 0.1.54 — счётчики субагентов по моделям, просмотр фото в чате, большие HTML-отчёты и короткие ссылки Codex на файлы. С более ранней версии можно обновиться сразу.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.55/Riff-macOS.zip) | 50,3 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.55/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.55/Riff-Server.zip) | 3,7 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.55/SHA256SUMS)

## [0.1.54 · Субагенты по моделям, фото в чате и большие HTML-отчёты](https://github.com/kslive/riff/releases/tag/v0.1.54)

**23 декабря 2026 г.** · Сборка 65 · Релиз

- В меню «Субагенты» видно, сколько помощников работает или ждёт ответа. У дочерних сессий Riff и встроенных помощников свои счётчики по моделям. В список входят и помощники, о которых Codex или Claude Code сообщили из дочерней сессии. Если модель помощника неизвестна, пометка «Сессия» указывает на модель родителя.
- Новые фото видны в черновике, очереди и переписке. Нажми на снимок, чтобы увеличить его или пролистать другие фото. Для сохранённых миниатюр обнови Мак с чатом и устройство, с которого читаешь переписку. В старых сообщениях останутся имена файлов.
- Большие HTML-отчёты со встроенными картинками открываются в «Результатах» как страницы с прокруткой. Исходный код можно смотреть по частям. Скрипты остаются отключены.
- В ссылках Codex на файлы видно только имя. Если в чате есть ровно один результат с таким именем, по нажатию откроется сохранённая копия.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.54/Riff-macOS.zip) | 50,3 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.54/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.54/Riff-Server.zip) | 3,7 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.54/SHA256SUMS)

## [0.1.53 · Непрочитанные ответы в «Задачах»](https://github.com/kslive/riff/releases/tag/v0.1.53)

**23 декабря 2026 г.** · Сборка 64 · Релиз

- Чаты с зелёной точкой остаются в колонке «Проверить», пока ты не откроешь чат и не увидишь последний ответ. Просмотр доски и карточки не снимает отметку.
- Когда ты читаешь ответ на одном устройстве, на остальных исчезает точка и карточка переходит в «Готово». После обрыва связи Riff синхронизирует отметки при следующем подключении. Запоздалая отметка не скроет новый ответ.
- Обнови свои устройства, основной Мак и Мак с чатом. Если на другом устройстве осталась точка у ответа, прочитанного до обновления, открой этот ответ ещё раз.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.53/Riff-macOS.zip) | 49,8 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.53/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.53/Riff-Server.zip) | 3,5 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.53/SHA256SUMS)

## [0.1.52 · Прокрутка длинных HTML-отчётов во вкладке Riff](https://github.com/kslive/riff/releases/tag/v0.1.52)

**23 декабря 2026 г.** · Сборка 62 · Релиз

- На Маке длинный HTML-отчёт можно прокрутить до конца колёсиком мыши или трекпадом. Панель «Прогресс» можно оставить открытой рядом.
- Исправили показ страницы во время загрузки. Отчёт по-прежнему открывается изолированно, выполнение скриптов отключено.
- В выпуск вошли оценки времени в «Прогрессе» и улучшения Claude Code из 0.1.51. Для исправления прокрутки достаточно обновить клиент, в котором открыт отчёт.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.52/Riff-macOS.zip) | 49,8 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.52/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.52/Riff-Server.zip) | 3,5 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.52/SHA256SUMS)

## [0.1.51 · Чаты продолжают работать при смене IP на Маке](https://github.com/kslive/riff/releases/tag/v0.1.51)

**23 декабря 2026 г.** · Сборка 61 · Релиз

- Если роутер выдаст новый адрес выбранному подключению Wi-Fi или Ethernet, локальные задачи продолжат работу. Устройства сохранят привязку. Если в момент смены адреса был открыт QR-код, создай новый.
- На Маке и Android можно разрешить Riff продолжить чат после подтверждённого сброса лимита. Выбери эту опцию для одной паузы или для всех следующих пауз у агентов на этом Маке.
- Riff показывает доступные версии моделей и лимиты аккаунта Claude Code. Если отправить уточнение во время ответа, сессия сохраняется. Riff продолжает принимать результаты фоновых задач.
- Скопируй ID сессии из меню чата, чтобы другой агент на том же Маке мог прочитать разговор. Точка справа у завершённого чата означает, что ты ещё не открывал результат.
- При параллельной работе «Прогресс» показывает и время до конца, и общий объём работы. Прогноз виден даже в длинных планах. Claude Code получает напоминание свериться с планом, если долго работает без отчёта. В плане теперь до 256 шагов.
- При отправке через Shift+Enter многострочный текст больше не прыгает. Уведомления приходят по основному чату, для них можно включить короткие итоги.
- Обнови Riff Server на дополнительных Маках, чтобы получить исправления сети, работы агентов и приоритета сборок. Для пользовательских скриптов Python в OMP теперь нужен локальный файл omp-imports.json.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.51/Riff-macOS.zip) | 49,8 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.51/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.51/Riff-Server.zip) | 3,5 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.51/SHA256SUMS)

## [0.1.41 · Поле ввода движется вместе с клавиатурой на Android](https://github.com/kslive/riff/releases/tag/v0.1.41)

**22 декабря 2026 г.** · Сборка 51 · Релиз

- На Android 11 и новее поле ввода поднимается и опускается вместе с клавиатурой. Заголовок чата остаётся на месте.
- Если читаешь историю, чат сохраняет место прокрутки. Если ты в конце переписки, последнее сообщение остаётся видимым.
- В альбомной ориентации кнопка отправки остаётся доступной даже с многострочным черновиком. Для исправления достаточно обновить приложение на Android.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.41/Riff-macOS.zip) | 49,0 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.41/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.41/Riff-Server.zip) | 3,2 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.41/SHA256SUMS)

## [0.1.39 · Обновление на Маке и отступ в чате](https://github.com/kslive/riff/releases/tag/v0.1.39)

**21 декабря 2026 г.** · Сборка 49 · Релиз

- Если подписанное обновление уже установлено на Маке, Riff предлагает «Перезапустить». Перед выходом приложение проверяет файлы и занятость локального сервера.
- Если старая версия снова предлагает то же обновление, сохрани черновики, заверши локальную работу, выйди через ⌘Q и открой Riff из папки «Программы».
- На Маке последнее сообщение или строка «В работе» остаётся рядом с полем ввода даже в коротком чате. Место под фоновые команды появляется, только когда видна их кнопка.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.39/Riff-macOS.zip) | 46,9 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.39/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.39/Riff-Server.zip) | 3,2 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.39/SHA256SUMS)

## [0.1.38 · Прогресс в длинных чатах](https://github.com/kslive/riff/releases/tag/v0.1.38)

**21 декабря 2026 г.** · Сборка 48 · Релиз

- Riff сохраняет ранние записи длинных чатов в отдельном архиве. Теперь история одного чата не мешает обновлять шаги, уточнять оценки и прикладывать файлы в других чатах.
- На Маке и Android «Прогресс» сразу показывает текущие шаги и подгружает историю. Сохраняются ответы, номера файлов и время работы над параллельными шагами.
- Обнови Riff или Riff Server на Маке, где идёт работа. Существующие планы обновятся автоматически. Если старая версия отклонила отчёт, попроси агента проверить результат и повторно внести пропущенное изменение.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.38/Riff-macOS.zip) | 46,9 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.38/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.38/Riff-Server.zip) | 3,2 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.38/SHA256SUMS)

## [0.1.37 · Плашка фоновых команд без мигания](https://github.com/kslive/riff/releases/tag/v0.1.37)

**20 декабря 2026 г.** · Сборка 47 · Релиз

- На Маке и Android короткие команды агента остаются в истории действий. Переписка больше не прыгает при каждом запуске.
- На плашку над полем ввода попадают команды, которые выполняются от 1,5 секунды. Пока идёт долгая сборка, короткие команды не меняют счётчик.
- Запоздалое обновление чата или один пропущенный ответ терминала больше не скрывают работающую команду.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.37/Riff-macOS.zip) | 46,9 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.37/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.37/Riff-Server.zip) | 3,2 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.37/SHA256SUMS)

## [0.1.36 · Мощности с любого подключённого Мака и текст во время диктовки](https://github.com/kslive/riff/releases/tag/v0.1.36)

**20 декабря 2026 г.** · Сборка 46 · Релиз

- Попроси в чате проекта на любом подключённом Маке передать сборку или тесты свободным Макам. Для связи оставь основной Мак включённым. Помощникам по-прежнему нужны разрешение владельца и подходящая копия проекта для сборки.
- В одном чате могут работать больше трёх субагентов. Перед запуском Riff проверяет, сколько мест свободно с учётом всех чатов на этом Маке.
- На Маке и Android текст виден во время диктовки. После паузы Riff отправляет сообщение. Карандаш оставит текст в черновике, крестик отменит запись. Чтобы отключить автоотправку, выбери «Оставить в черновике» в настройках голосового управления.
- На небольших экранах поле ввода теперь ближе к строке «В работе», когда нет фоновых команд.
- Обнови приложение для Mac, Riff Server и клиент Android до 0.1.36, чтобы все изменения работали вместе.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.36/Riff-macOS.zip) | 46,9 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.36/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.36/Riff-Server.zip) | 3,2 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.36/SHA256SUMS)

## [0.1.35 · Папки запоминают своё состояние на всех устройствах](https://github.com/kslive/riff/releases/tag/v0.1.35)

**20 декабря 2026 г.** · Сборка 45 · Релиз

- Сверни или раскрой папку в боковой панели на Маке или Android. Riff автоматически передаст выбор другим устройствам и запомнит его после перезапуска.
- Riff отдельно запоминает, какие вложенные папки и проекты открыты. Поиск, переименование и перенос чатов на это не влияют.
- Если связь пропадёт, Riff сохранит изменение на устройстве. Когда связь вернётся, более свежий выбор с другого устройства останется в силе.
- Для двусторонней синхронизации обнови приложение для Mac, Riff Server и клиент Android до 0.1.35.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.35/Riff-macOS.zip) | 46,8 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.35/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.35/Riff-Server.zip) | 3,2 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.35/SHA256SUMS)

## [0.1.34 · Работа в свёрнутых папках и сборки на свободных Маках](https://github.com/kslive/riff/releases/tag/v0.1.34)

**19 декабря 2026 г.** · Сборка 44 · Релиз

- На свёрнутой папке и в строке Мака видно, где идёт работа и где ждут ответа. Счётчик учитывает вложенные папки и объединяет субагентов одного чата.
- Попроси «Мощности» собрать сайт, выполнить задачу Android, запустить тест на симуляторе iOS или инструмент проекта. Riff подберёт свободные Маки с подходящей доверенной копией и запасом ресурсов.
- Добавь проект через ⌘I и проверь задания в riff.compute.json. Установка зависимостей включается отдельно. Запущенные процессы остаются на своём Маке.
- В разделе «Мощности → Хранилище» можно отдельно убрать временные файлы, результаты, кэш и инструменты на каждом Маке. Riff сохраняет изменённые результаты и блокирует очистку во время задания.
- Для совместной работы обнови приложение для Mac, Riff Server и клиент Android.

[Подготовка проекта и очистка результатов](compute.ru.md)

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.34/Riff-macOS.zip) | 46,7 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.34/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.34/Riff-Server.zip) | 3,2 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.34/SHA256SUMS)

## [0.1.33 · Переоценка задач по ходу работы](https://github.com/kslive/riff/releases/tag/v0.1.33)

**19 декабря 2026 г.** · Сборка 43 · Релиз

- Агент оценивает каждый шаг в «Прогрессе» и может менять оценки в текущем плане. Выполненные шаги, ответы и файлы сохраняются. Панель подскажет, когда оценка отсутствует или время вышло.
- Пока вопрос открыт, независимые шаги могут идти параллельно. «Прогресс» считает совпадающие интервалы один раз и отдельно показывает объём оставшейся работы.
- Новый профиль сразу доступен в открытых чатах. В том же профиле и проекте субагенты наследуют выбранную модель, глубину рассуждений, скорость и разрешённый режим доступа.
- Меню Codex показывает доступные для аккаунта и модели скорости, включая «Ультрабыстро», если модель его поддерживает. Глубина рассуждений и скорость настраиваются отдельно.
- Чтобы изменения работали на всех устройствах, обнови приложение для Mac, каждый Riff Server и приложение для Android.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.33/Riff-macOS.zip) | 46,5 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.33/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.33/Riff-Server.zip) | 3,1 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.33/SHA256SUMS)

## [0.1.32 · Мощности — помощь свободных Маков](https://github.com/kslive/riff/releases/tag/v0.1.32)

**19 декабря 2026 г.** · Сборка 42 · Релиз

- Встроенный плагин «Мощности» появляется, когда к Riff подключены хотя бы два Мака. На схеме видно, какой Мак помогает, как он загружен и почему другие остались в стороне.
- Чтобы Мак мог помогать, включи на нём «Помогать в простое» в окне ⌘I. По прямой просьбе в чате Riff проверит загрузку Маков и оценит выигрыш с учётом передачи данных по локальной сети.
- Можно распределить компиляцию подготовленных файлов C17 и C++20 или создание миниатюр PNG. Если за Мак вернутся или связь прервётся, основной Мак подхватит незавершённые операции.

![Мощности · пример распределения работы](release/compute.ru.png)

[Как пользоваться «Мощностями»](compute.ru.md)

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.32/Riff-macOS.zip) | 46,4 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.32/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.32/Riff-Server.zip) | 3,0 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.32/SHA256SUMS)

## [0.1.31 · Два аккаунта Codex на одном Маке](https://github.com/kslive/riff/releases/tag/v0.1.31)

**19 декабря 2026 г.** · Сборка 41 · Релиз

- Открой «Настройки → Агенты → Добавить аккаунт Codex». Задай имя и войди через ChatGPT на каждом Маке, где нужен второй аккаунт.
- Выбирай аккаунт для нового чата или ассистента. Номер рядом со значком Codex помогает различать чаты с одинаковой моделью. Старые чаты сохраняют свой вход.
- В «Лимитах» можно отдельно закрепить расход за 5 часов и за неделю для каждого аккаунта, если Codex передаёт эти данные. После входа Riff обновляет лимиты и список моделей.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.31/Riff-macOS.zip) | 46,1 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.31/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.31/Riff-Server.zip) | 2,9 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.31/SHA256SUMS)

## [0.1.30 · Повторный запуск субагента без нового сообщения](https://github.com/kslive/riff/releases/tag/v0.1.30)

**19 декабря 2026 г.** · Сборка 40 · Релиз

- В чате могут одновременно работать три субагента. Как только один из них завершит работу, остановится или не сможет запуститься, его место освободится. Координатор сможет повторить попытку в том же запросе.
- Координатор видит, кто ещё работает и сколько мест свободно. Открытие терминала само по себе не подтверждает запуск субагента.
- Обнови Мак, на котором идёт чат. Изменение сразу заработает и для подключённых устройств.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.30/Riff-macOS.zip) | 46,1 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.30/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.30/Riff-Server.zip) | 2,9 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.30/SHA256SUMS)

## [0.1.29 · До 100 МБ вложений в одном сообщении](https://github.com/kslive/riff/releases/tag/v0.1.29)

**18 декабря 2026 г.** · Сборка 39 · Релиз

- На Mac и Android можно прикрепить один большой файл или до шести файлов общим размером до 100 МБ. Riff передаёт их по частям. Агент получает доступ к файлам на Маке с чатом после завершения загрузки.
- Ход передачи виден в поле сообщения. При отмене или сбое вложения остаются в черновике, и отправку можно повторить.
- Для больших вложений обнови приложение, основной Мак и Мак с чатом.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.29/Riff-macOS.zip) | 46,1 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.29/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.29/Riff-Server.zip) | 2,9 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.29/SHA256SUMS)

## [0.1.28 · Миниатюры фото и новые режимы доступа для агентов](https://github.com/kslive/riff/releases/tag/v0.1.28)

**18 декабря 2026 г.** · Сборка 38 · Релиз

- На Mac и Android нажми «+» и выбери до шести файлов. В черновике появятся миниатюры. Riff уменьшит крупные фото на устройстве и сохранит вложения в исходном чате, если переключиться во время загрузки.
- У Kimi доступны «Спрашивать», «Автопроверка» и «Полный доступ». У профилей OMP, включая GLM и DeepSeek, есть «Спрашивать» и «Полный доступ». Новые чаты Kimi и OMP начинаются в режиме «Спрашивать». Для полного доступа владелец Мака должен разрешить терминал.
- Чат открывается на последнем ответе, и можно сразу печатать. Длинные планы помещаются в панели «Прогресс». На macOS можно включить локальные уведомления о работе агентов на подключённых Маках.
- Агенты могут проверить разрешения Myness на том Маке, где открыт чат. Для просмотра запущенного симулятора iOS не нужно разрешать запись всего экрана.
- Чтобы появились новые режимы доступа, обнови приложение и каждый подключённый Riff Server. Перед перезапуском сервера дождись завершения активных запросов.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.28/Riff-macOS.zip) | 46,1 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.28/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.28/Riff-Server.zip) | 2,9 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.28/SHA256SUMS)

## [0.1.20 · Обновления прямо в Riff](https://github.com/kslive/riff/releases/tag/v0.1.20)

**17 декабря 2026 г.** · Сборка 30 · Релиз

- На Mac и Android под заголовком появляется плашка с номером новой версии. Начни обновление и следи за загрузкой прямо в чате.
- Закрой плашку, чтобы скрыть её до следующей версии. Установить обновление по-прежнему можно в настройках.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.20/Riff-macOS.zip) | 48,0 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.20/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.20/Riff-Server.zip) | 2,8 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.20/SHA256SUMS)

## [0.1.19 · Чаты с других Маков открываются без пустого экрана](https://github.com/kslive/riff/releases/tag/v0.1.19)

**17 декабря 2026 г.** · Сборка 29 · Релиз

- Пока загружается переписка, Riff показывает имя выбранного Мака и фрагмент последнего ответа, если он доступен. При ошибке можно повторить загрузку, сохранив черновик.
- На Mac и Android сначала появляются последние сообщения. Более ранняя переписка загружается в фоне, а место чтения сохраняется.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.19/Riff-macOS.zip) | 48,0 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.19/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.19/Riff-Server.zip) | 2,8 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.19/SHA256SUMS)

## [0.1.18 · Лимиты и метрики при изменении ширины панели](https://github.com/kslive/riff/releases/tag/v0.1.18)

**17 декабря 2026 г.** · Сборка 28 · Релиз

- Закреплённые лимиты и метрики плагинов занимают общие строки на Mac и Android. Если места хватает, последний показатель остаётся рядом с соседним.
- Сначала Riff размещает числа и единицы измерения. Полоски занимают свободное место. При расширении панели показатели больше не переносятся из-за появления полосок.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.18/Riff-macOS.zip) | 48,0 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.18/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.18/Riff-Server.zip) | 2,8 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.18/SHA256SUMS)

## [0.1.17 · Импорт и удаление чатов на Mac и Android](https://github.com/kslive/riff/releases/tag/v0.1.17)

**17 декабря 2026 г.** · Сборка 27 · Релиз

- Попроси агента перенести диалоги из Orca или Paseo в чате того Мака, где они хранятся. Riff скопирует видимую переписку и сохранит оригиналы. Повторный запрос не создаст дубликаты.
- Нажми на чат правой кнопкой на Маке или удерживай его на Android. Выбери «Удалить чат» и проверь название чата и Мак. После подтверждения история, прогресс и копии результатов исчезнут из Riff на всех устройствах. Файлы проекта сохранятся.
- Если позволяет ширина панели, закреплённые профили одного провайдера остаются рядом. У лимитов и метрик плагинов ровные отступы даже в узкой колонке.
- В фоне приложение на Маке реже запрашивает обновления. Во время простоя декоративные анимации останавливаются. Агенты продолжают работать.
- Обнови Riff на подключённых Маках и телефоне. Агенты ведут задачи в «Прогрессе» Riff, в том числе при переносе чатов из других приложений.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.17/Riff-macOS.zip) | 48,0 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.17/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.17/Riff-Server.zip) | 2,8 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.17/SHA256SUMS)

## [0.1.16 · Подробные уведомления на Android](https://github.com/kslive/riff/releases/tag/v0.1.16)

**17 декабря 2026 г.** · Сборка 26 · Релиз

- Видно, из какого чата пришло уведомление, какое разрешение запросил агент и сколько шагов выполнено. В тихом уведомлении видны Маки в сети, активные чаты и запросы, которые ждут ответа.
- В разделе «Настройки → Уведомления агентов → Содержание» можно включить отрывки ответов и вопросов. По умолчанию виден только статус. Нажатие открывает нужный чат.
- Если чат Codex занят другим клиентом, Riff ждёт до трёх минут. Ожидание можно отменить. После освобождения чата сообщение с вложениями отправится один раз.
- Лимиты и метрики плагинов размещаются в общих строках. Число доступных профилей видно в виде 2/5 в обоих режимах. Служебные строки браузера скрыты в истории чата.
- Для всех подробностей обнови основной Mac, подключённые серверы и Android. Со старыми серверами продолжат приходить статусы.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.16/Riff-macOS.zip) | 47,9 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.16/Riff-arm64.apk) | 38,7 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.16/Riff-Server.zip) | 2,8 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.16/SHA256SUMS)

## [0.1.15 · Метрики плагинов в боковой панели](https://github.com/kslive/riff/releases/tag/v0.1.15)

**17 декабря 2026 г.** · Сборка 25 · Релиз

- Открой «Лимиты → Метрики плагинов» и выбери, что закрепить. Каждый Мак запоминает выбор для связанных устройств. Закреплённые квоты сохранятся.
- Плагины могут передавать числа или ссылаться на поля своего состояния. Агент может добавить показатели к установленной панели без пересборки Riff.
- Обнови Riff на устройстве просмотра и на Маке с плагином. Если на этом Маке работает Riff Server, обнови серверный пакет.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.15/Riff-macOS.zip) | 47,9 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.15/Riff-arm64.apk) | 38,6 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.15/Riff-Server.zip) | 2,8 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.15/SHA256SUMS)

## [0.1.14 · Связь сохраняется при открытии папок](https://github.com/kslive/riff/releases/tag/v0.1.14)

**17 декабря 2026 г.** · Сборка 24 · Релиз

- Riff читает только открытую папку. Если диск долго не отвечает, остальные устройства могут продолжать работу с этим Маком.
- Если сервер занят, проверка обновления быстро завершается. Работающие агенты и терминалы остаются активными.
- Обнови Riff на Маке, где работают чаты. Если на нём стоит только Riff Server, обнови серверный пакет. Повторно подключать устройства не нужно.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.14/Riff-macOS.zip) | 47,8 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.14/Riff-arm64.apk) | 38,6 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.14/Riff-Server.zip) | 2,7 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.14/SHA256SUMS)

## [0.1.13 · Общие настройки модели в чате](https://github.com/kslive/riff/releases/tag/v0.1.13)

**17 декабря 2026 г.** · Сборка 23 · Релиз

- Выбери модель, глубину рассуждения или режим Fast. Другие устройства увидят выбор ещё до отправки сообщения. В Ассистенте это тоже работает.
- При переподключении сохраняется последний выбор. Текущий ответ и сообщения в очереди сохраняют прежние настройки.
- В чате можно раскрыть «Действия агента» и посмотреть вывод каждой команды, пока агент работает.
- Для двусторонней синхронизации обнови сервер и оба клиента до 0.1.13.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.13/Riff-macOS.zip) | 47,8 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.13/Riff-arm64.apk) | 38,6 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.13/Riff-Server.zip) | 2,7 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.13/SHA256SUMS)

## [0.1.12 · Уведомления агентов и офлайн-диктовка на Android](https://github.com/kslive/riff/releases/tag/v0.1.12)

**17 декабря 2026 г.** · Сборка 22 · Релиз

- Сначала обнови основной Mac, затем Android. На телефоне открой Настройки → Уведомления агентов и разреши уведомления. Оставь Riff запущенным на основном Маке.
- Если агент закончил работу, остановился, просит разрешение или ждёт ответа, нажми на уведомление, чтобы открыть его чат. В Android можно отключить звук для результатов и оставить его для вопросов.
- Диктуй на русском или английском прямо на телефоне. TinyASR и модели уже в APK. Звук остаётся на устройстве.
- Если Riff Server установлен отдельно, обнови его после завершения активных задач, чтобы получать все статусы.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.12/Riff-macOS.zip) | 47,8 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.12/Riff-arm64.apk) | 38,6 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.12/Riff-Server.zip) | 2,7 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.12/SHA256SUMS)

## [0.1.11 · Восстановление связи и уровни рассуждения](https://github.com/kslive/riff/releases/tag/v0.1.11)

**17 декабря 2026 г.** · Сборка 21 · Релиз

- Если Mac перестал отвечать, Riff оставляет чат на экране и обновляет его при восстановлении связи. Повторный запрос состояния не дублирует сообщения и команды.
- У Codex больше времени на запуск инструментов при открытии чата. Ожидание можно прервать. Проверка веток Git идёт в фоне.
- На Android уровень рассуждения теперь можно выбрать по названию. Чаты и Ассистент учитывают возможности выбранной модели. При временном изменении списка Riff сохраняет выбор и предупреждает, если уровень недоступен.
- Сначала обнови основной Mac, затем Android. Если используешь отдельный Riff Server, установи его пакет после завершения активных задач.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.11/Riff-macOS.zip) | 47,1 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.11/Riff-arm64.apk) | 2,2 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.11/Riff-Server.zip) | 2,7 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.11/SHA256SUMS)

## [0.1.10 · Приглашения по QR, обновления и язык интерфейса](https://github.com/kslive/riff/releases/tag/v0.1.10)

**17 декабря 2026 г.** · Сборка 20 · Релиз

- Кнопка «Показать QR этого Мака» работает и при запущенном сервере. Короткий ответ сервера больше не задерживает показ кода и установку обновлений.
- Если в 0.1.9 завис запрос QR, сохрани черновики, дождись завершения задач и выйди через ⌘Q. Снова открой Riff и установи обновление до следующего запроса QR.
- Riff учитывает язык устройства. На Mac и Android можно выбрать русский или английский в разделе «Настройки → Оформление → Язык». Текст чатов, имена файлов и ответы агентов сохраняются в исходном виде.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.10/Riff-macOS.zip) | 47,0 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.10/Riff-arm64.apk) | 2,2 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.10/Riff-Server.zip) | 2,7 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.10/SHA256SUMS)

## [0.1.9 · Открытый код и обновления](https://github.com/kslive/riff/releases/tag/v0.1.9)

**16 декабря 2026 г.** · Сборка 19 · Релиз

- Riff выходит под лицензией MIT. Приложения для Mac и Android можно собрать из исходников, а демоверсию запустить без учётной записи.
- Mac проверяет открытые релизы без GitHub CLI и входа в аккаунт. Riff проверяет подписи пакетов для Mac и Android отдельно.
- Шесть иллюстраций на русском и английском показывают Ассистента, глубину рассуждения, параллельную работу агентов и вкладки с результатами.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.9/Riff-macOS.zip) | 47,0 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.9/Riff-arm64.apk) | 2,2 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.9/Riff-Server.zip) | 2,7 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.9/SHA256SUMS)

## [0.1.8 · История чата, очередь сообщений и Android](https://github.com/kslive/riff/releases/tag/v0.1.8-preview)

**16 декабря 2026 г.** · Сборка 18 · Превью

- Продолжай чат на Android. Пока идёт сборка, открой файл из «Прогресса» или ответь на вопрос агента.
- История чата открывается целиком. Подробности команд загружаются при раскрытии. Действия агента больше не разрывают слова в ответе.
- Пока агент работает, Enter ставит сообщение в очередь. По ⌘Enter сразу отправляется первое сообщение из очереди. Если очередь пуста, отправится черновик.
- Riff проверяет подписанные сборки Mac и Android отдельно. Выпуск только для Mac больше не скрывает последнее обновление Android.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-macOS.zip) | 46,9 МБ |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-arm64.apk) | 2,2 МБ |
| Riff Server · Фоновый сервер · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-Server.zip) | 2,7 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.8-preview/SHA256SUMS)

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
- В архиве сохранены исходные имена пакетов. Для первой установки используй последний релиз.

| Пакет | Скачать | Размер |
| --- | --- | ---: |
| Android · Телефон или планшет · ARM64 · Android 9+ | [`Cove-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.3-preview/Cove-arm64.apk) | 2,4 МБ |
| macOS · Apple Silicon · macOS 14+ | [`Cove-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.3-preview/Cove-macOS.zip) | 9,3 МБ |

[Контрольные суммы](https://github.com/kslive/riff/releases/download/v0.1.3-preview/SHA256SUMS)

[© 2026 Riff. Лицензия MIT.](../LICENSE.ru.md) · [Сторонние компоненты](notices.ru.md)
