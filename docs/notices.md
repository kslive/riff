# Riff · Third-party components

**English** · [Русский](notices.ru.md) · [Riff license](../LICENSE)

The MIT License covers Riff’s original code, documentation and artwork. Bundled components retain the terms below. Each package includes the relevant notices.

| Component | Terms and source |
| --- | --- |
| TinyASR helper and speech model for Mac and Android | [GPL](../LICENSES/TinyASR.txt) · [Upstream revision](https://github.com/dkaraush/tinyasr/tree/5ee3fa3c24119d34ef9789da3b27111e1c1d40c8) · [Helper source and build instructions](https://github.com/kslive/riff/releases/download/v0.1.29/tinyasr-cli-source.tar.gz) |
| Silero VAD | [MIT](../LICENSES/Silero.txt) · [Source](https://github.com/snakers4/silero-vad) |
| Progress, Tasks and OLED | [Progress](../vendor/progress/LICENSE) · [Tasks](../vendor/tasks/LICENSE) · [OLED](../vendor/oled/LICENSE) |
| Geist and Lucide | [Geist](../vendor/progress/licenses/Geist.txt) · [Lucide](../vendor/progress/licenses/Lucide.txt) |
| ZXing on Android | [Apache 2.0](../vendor/zxing/LICENSE) |

The Mac app contains `Contents/Resources/NOTICE.txt` and the speech component notices in `Contents/Resources/TinyASR`. The server archive contains `NOTICE.txt`. The APK contains `assets/NOTICE.txt`. The Android speech helper runs as a separate process. Its source archive, model credits and licenses are in `assets/TinyASR/`. The [build script](../scripts/tinyasr.py) compiles it from the pinned source with the Android NDK. These include the Rust and interface dependency notices for the respective builds.
