# Riff releases

**English** · [Русский](releases.ru.md) · [Riff](../README.md) · [GitHub Releases](https://github.com/kslive/riff/releases)

Downloads require access to the private repository.

## [0.1.8 · Chat history, message queue and Android](https://github.com/kslive/riff/releases/tag/v0.1.8-preview)

**16 December 2026** · Build 18 · Preview

**A lightweight Orca clone with a Rust core.** Chat with coding agents, run commands and review the result in one window.

![A chat, a radio player preview, terminal test results and a Progress panel.](release/hero.en.png)

- Pick up a chat on Android. Open a file from Progress or answer a question from the agent while a build runs.
- Open the full conversation at once. Command details load as you expand them. Tool activity no longer splits words in a reply.
- Use Enter to queue a message while the agent is busy. Press ⌘Enter to send the first queued message now, or the current draft if the queue is empty.
- Riff checks signed builds for Mac and Android separately. A Mac-only release no longer hides the latest Android package.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-macOS.zip) | 46.9 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-arm64.apk) | 2.2 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-Server.zip) | 2.7 MB |

Riff uses the system WebKit and Android WebView. Offline dictation accounts for 36.1 MB of the Mac download.

Check for updates in Settings → Management → Riff. The Mac uses GitHub CLI with access to this repository or imports signed packages from a folder. Android downloads from that Mac and asks before installing. The server updates separately.

> Pair only devices you trust. New chats use full access where supported. Choose Ask in the shield menu before sending a message if you want to review actions.

Localized illustrations use fictional projects. The app interface is in Russian.

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.8-preview/SHA256SUMS) · [User guide](guide.md) · [Update guide](updates.md) · [Offline release page](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-Releases.html)

## [0.1.4 · Background server for Mac](https://github.com/kslive/riff/releases/tag/v0.1.4-preview)

**15 December 2026** · Build 14 · Preview

- Run the full app on one Mac and install just the server on the others. Open files from Progress in separate tabs next to the conversation.
- Discover agent profiles and MCP tools on each Mac. Keep the computer awake while a job is running.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.4-preview/Riff-macOS.zip) | 45.5 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.4-preview/Riff-Server.zip) | 2.6 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.4-preview/SHA256SUMS)

## [0.1.3 · First paired preview](https://github.com/kslive/riff/releases/tag/v0.1.3-preview)

**15 December 2026** · Build 5 · Preview

- Connect a Mac to Android, review tasks, open terminals and inspect shared results.
- This archive uses the original package names. For a new installation, use the current preview.

| Package | Download | Size |
| --- | --- | ---: |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Cove-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.3-preview/Cove-arm64.apk) | 2.4 MB |
| macOS · Apple Silicon · macOS 14+ | [`Cove-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.3-preview/Cove-macOS.zip) | 9.3 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.3-preview/SHA256SUMS)

[© 2026 Riff. All rights reserved.](../LICENSE) · [Third-party notices](notices.md)
