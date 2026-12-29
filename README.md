<div align="center">

# <img src="docs/release/mark.png" width="40" align="top" alt=""> Riff

**Run coding agents on your Mac. Review their work on Android.**

[![Release 0.1.67](docs/release/en.svg)](https://github.com/kslive/riff/releases/tag/v0.1.67)
[![macOS 14+ · Apple Silicon](docs/release/mac.svg)](https://github.com/kslive/riff/releases/download/v0.1.67/Riff-macOS.zip)
[![Android 9+ · ARM64](docs/release/android.svg)](https://github.com/kslive/riff/releases/download/v0.1.67/Riff-arm64.apk)
[![MIT](docs/release/mit.svg)](LICENSE)

[**Download for Mac**](https://github.com/kslive/riff/releases/download/v0.1.67/Riff-macOS.zip) · [**Get the APK**](https://github.com/kslive/riff/releases/download/v0.1.67/Riff-arm64.apk) · [Releases](https://github.com/kslive/riff/releases) · [User guide](docs/guide.md) · [Русский](README.ru.md)

</div>

![Riff on macOS with a music player preview and a question about the cover screen](docs/readme/hero.en.png)

Riff brings **Codex, Claude Code, Kimi and OMP** into one workspace. Use the tools and accounts you already have on your Mac. Each chat keeps its terminal, task progress and files together.

*The screenshots follow a fictional music player project, from the first prompt to the playback tests.*

[Assistant](#assistant) · [Agents](#agents) · [Results and terminal](#results-and-terminal) · [Tasks](#tasks) · [Android](#android) · [Build from source](#build-from-source)

## Start a chat

1. Unzip the [Mac app](https://github.com/kslive/riff/releases/download/v0.1.67/Riff-macOS.zip), move `Riff.app` to Applications and open it. This build is locally signed and has no Apple notarization. See the [installation notes](docs/guide.md).
2. Press **⌘I**, choose a project folder and click **+** beside the Mac. Pick an agent you already use in your terminal, a model and a reasoning level where supported.
3. Send a task. While an agent is busy, **Enter** queues a message. **⌘Enter** sends the first queued message immediately and keeps your draft. If the queue is empty, it sends the draft.

> [!IMPORTANT]
> Kimi and OMP chats start in **Ask**. Codex and Claude start in **Full access** where supported. Check the permissions menu before sending your first message. The selected folder is a starting directory. Commands run with your user account’s permissions.

Choose **Settings → Appearance → Language** to switch between English and Russian. Each device remembers its own choice.

## Assistant

Ask **“Which chats need my input?”** Assistant finds two open questions in this example. You can decide how the player should look, then use **@** to ask the track export chat for WAV files.

![Assistant finds two pending questions on Mac. The Android screen offers voice input.](docs/readme/assistant.en.png)

A status check reads existing work without starting a new run. To send a task, name the chat, project or agent. If several chats match, Assistant asks which one you mean. Each assignment links back to the original conversation, where the agent keeps its history. You stay in control of approvals.

**Voice input.** Dictate in English or Russian. TinyASR transcribes speech locally on Mac and Android. Watch the transcript as you speak. Tap the pencil to keep a draft or the cross to cancel. You can turn off automatic sending after a pause in Voice settings.

## Agents

Choose a model and reasoning level for the chat. Ask Kimi to check screen rotation and GLM to review the cover screen in parallel. Both report back to the same conversation.

![Model picker, two subagents and a choice between player controls and artwork](docs/readme/agents.en.png)

- **Profiles.** Use the models available through each provider, including GLM and DeepSeek through OMP. Switch members of an OMP group between turns. Assistant can use its own profile, account and model.
- **Chat settings.** Change the model, reasoning level or Fast mode where supported. Running and queued requests keep their original settings.
- **[Custom skills](docs/guide.md#custom-skills).** Ask an agent to turn your release checklist into a skill. Review it in the chat and save it for this folder or every chat on this Mac. Type `/skill` to pick one.
- **Subagents.** Ask in plain language or use `/orchestration`. Check each agent’s activity, answer questions and review results in the parent chat. Available slots depend on the Mac’s CPU and current workload. Planning mode keeps workers idle.
- **Tools.** Type `/mcp` to inspect available servers and tools. The sidebar shows provider quotas and CLI updates. Each provider handles sign-in and billing.

## Results and terminal

Open the HTML player from **Progress**, watch a recording of the screen transition and check the test output in the terminal. Each has its own tab in the chat.

![HTML preview of the player and a terminal showing 18 passing tests](docs/readme/tabs.en.png)

Attachments are snapshots. You can download a copy or open it externally. Embedded HTML previews keep scripts disabled. The terminal runs in the chat’s working directory. Background commands have separate status and output.

**Interactive panels.** Ask an agent to build a release checklist for phone, foldable and tablet. Pin the panel and keep its state between sessions. Start from the [review plugin example](examples/review-plugin.json). Agents can also add interactive diagrams and comparisons directly to a conversation. Choose readings under **Usage → Plugin metrics** to keep them in the sidebar. [Add metrics to a panel](docs/plugin-metrics.md).

## Tasks

The **Tasks** board separates jobs waiting for a decision from running work and finished results. Open a card to return to its chat. In Progress you can follow the plan, inspect recent activity and answer the exact question holding up the next step.

![Tasks grouped by what needs input, what is running, what needs review and what is done](docs/readme/board.en.png)

- Find conversations by title, project or profile. Pin an active chat and keep its tabs when you switch projects.
- Expand or collapse a folder on Mac or Android. Riff automatically remembers the choice on your other devices. Collapsed folders still show active chats and pending questions.
- Use the **cup** in the sidebar to keep the Mac awake while an agent is working, always, or according to normal system settings.
- Open **Myness** to inspect a running simulator or app window. You can interact with an Android emulator. Mac windows, screens and the iOS Simulator are view-only.

## Android

Install the [ARM64 APK](https://github.com/kslive/riff/releases/download/v0.1.67/Riff-arm64.apk) and scan an invitation from **⌘I** on your Mac. Answer a question from your phone or compare the chat and its output side by side on a foldable or tablet. Agents keep working on the Mac when you close the Android app.

![Three views of one Android chat showing the player, a pending decision and the test report](docs/readme/mobile.en.png)

**Notifications.** Jump straight to a result or question. You can enable short previews and keep approval decisions inside Riff. [Set up notifications](docs/guide.md#agent-notifications).

## Compute

**Optional second Mac.** One Mac is enough for the desktop app. To work with another machine, install [Riff Server](docs/guide.md#another-mac) there and pair it. Each host uses its own files and agent profiles. Pair only devices you trust.

[Compute](docs/compute.md) can distribute builds and tests to idle Macs. Sharing is off by default. To offer a Mac, press **⌘I** and enable **Share while idle**. Project tasks require a trusted checkout of the same commit with `riff.compute.json`. Dependency setup has a separate permission.

## Releases and updates

[Release history and checksums](docs/releases.md) · [Offline gallery and release notes](https://github.com/kslive/riff/releases/download/v0.1.67/Riff-Releases.html) · [Update guide](docs/updates.md)

Open **Settings → Management → Riff** and choose **Check**. From 0.1.9 the Mac can fetch public releases without a GitHub login. Android receives signed updates from the paired Mac and asks before installation. Keep your existing installation to preserve pairing.

## Build from source

The Rust core manages agent sessions, terminal processes and device connections. Riff uses the system WebKit on Mac and WebView on Android.

With Node.js, npm and stable Rust installed, run the tests and open the local demo.

```sh
npm ci --ignore-scripts
npm test
cargo test --locked
open out/design.html
```

For the native apps see [Mac and Android build instructions](docs/guide.md#build-from-source). Development builds use separate signing identities. See [Contributing](CONTRIBUTING.md) for tests, screenshots and reporting issues.

## License

Riff’s original code, documentation and artwork are available under the [MIT License](LICENSE). [Third-party components](docs/notices.md) retain their licenses, including the standalone TinyASR helper and its [source archive](https://github.com/kslive/riff/releases/download/v0.1.67/tinyasr-cli-source.tar.gz). Riff is an independent project.
