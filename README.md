<div align="center">

**English** · [Русский](README.ru.md)

<img src="docs/release/mark.png" width="82" alt="Riff">

# Riff

**A lightweight Orca clone with a Rust core.**

[![Preview 0.1.8](docs/release/en.svg)](https://github.com/kslive/riff/releases/tag/v0.1.8-preview)
[![macOS 14+ · Apple Silicon](docs/release/mac.svg)](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-macOS.zip)
[![Android 9+ · ARM64](docs/release/android.svg)](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-arm64.apk)

[**Download for Mac**](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-macOS.zip) · [**Android APK**](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-arm64.apk) · [All releases](docs/releases.md) · [User guide](docs/guide.md)

<img width="1040" src="docs/release/hero.en.png" alt="Riff showing a coding agent’s chat, a radio player preview, terminal test results and a progress panel.">

</div>

Ask an agent to build a feature. Watch the tests run in a terminal and open the result in a tab beside the conversation. Riff uses the coding tools and accounts already on your Mac.

Rust runs the agent sessions and terminals. The interface uses the system WebKit on macOS and WebView on Android. The **Mac download is 46.9 MB**, including 36.1 MB for offline dictation. The **Android APK is 2.2 MB**.

## Start a chat

1. Unzip the [Mac app](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-macOS.zip), move `Riff.app` to Applications and open it. Press **⌘I** and pick a project folder.
2. Click **+** beside the Mac. Riff discovers your local Codex, Claude Code, Kimi and OMP profiles and MCP tools. Choose a model and reasoning effort where supported.
3. Send your first task. While an agent is working, **Enter** queues a message. **⌘Enter** sends the first queued message immediately, or the current draft if the queue is empty.

> New chats give supported agents full file and network access by default. To review actions first, choose **Спрашивать** (Ask) in the shield menu before sending the first message.

## See which tasks need you

The board separates questions from jobs in progress and results awaiting review. Open a card to return to the conversation. In Progress, you can inspect a command, answer a question or open a file, video or HTML preview in its own tab.

![A task board with columns for questions, work in progress, review and completed tasks](docs/release/board.en.png)

## Pick up on Android

Install the [APK](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-arm64.apk) and scan an invitation from **⌘I** on your Mac. Open a chat, check a build or answer a question on your phone. The agent keeps working on the Mac when you close the app on Android.

![Android showing a chat list, a radio player preview and the progress of a layout test](docs/release/mobile.en.png)

## Updates

[Download the offline release page](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-Releases.html) to browse the gallery, version history and checksums without an internet connection.

Open **Настройки → Управление → Riff** (Settings → Management → Riff). The Mac checks for signed updates with GitHub CLI. Your active account needs access to this private repository. Android gets updates directly from the paired Mac.

The preview uses a Russian interface. The illustrations show fictional projects with localized captions and controls. The Mac app is locally signed and has not been notarized by Apple.

[Releases and checksums](docs/releases.md) · [Installation and OTA](docs/updates.md) · [Build from source](docs/guide.md) · [Optional server](docs/guide.md#another-mac)

## License

© 2026 Riff. [All rights reserved](LICENSE). [Third-party components](docs/notices.md) retain their own licenses.
