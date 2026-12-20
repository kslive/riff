# Riff · Сторонние компоненты

[English](notices.md) · **Русский** · [Лицензия Riff](../LICENSE.ru.md)

Лицензия MIT распространяется на собственный код, документацию и графику Riff. В дистрибутивах сохранены уведомления сторонних авторов.

| Компонент | Условия и исходный код |
| --- | --- |
| Утилита и речевая модель TinyASR для Mac и Android | [GPL](../LICENSES/TinyASR.txt) · [Исходная версия](https://github.com/dkaraush/tinyasr/tree/5ee3fa3c24119d34ef9789da3b27111e1c1d40c8) · [Исходники утилиты и инструкция по сборке](https://github.com/kslive/riff/releases/download/v0.1.37/tinyasr-cli-source.tar.gz) |
| Silero VAD | [MIT](../LICENSES/Silero.txt) · [Исходный код](https://github.com/snakers4/silero-vad) |
| Панели и оформление | [Прогресс](../vendor/progress/LICENSE) · [Задачи](../vendor/tasks/LICENSE) · [OLED](../vendor/oled/LICENSE) |
| Шрифты и значки | [Geist](../vendor/progress/licenses/Geist.txt) · [Lucide](../vendor/progress/licenses/Lucide.txt) |
| ZXing на Android | [Apache 2.0](../vendor/zxing/LICENSE) |

На Mac уведомления лежат в `Contents/Resources/NOTICE.txt`, лицензии компонентов диктовки — в `Contents/Resources/TinyASR`. В архиве сервера это файл `NOTICE.txt`, в APK — `assets/NOTICE.txt`. В них перечислены зависимости Rust и интерфейса для каждой сборки. На Android распознаватель запускается отдельным процессом. В `assets/TinyASR/` лежат архив исходников, сведения о моделях и лицензии. [Скрипт сборки](../scripts/tinyasr.py) собирает утилиту из этих исходников с помощью Android NDK.
