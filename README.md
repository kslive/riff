<div align="center">

**English** · [Русский](README.ru.md)

<img src="docs/release/mark.png" width="82" alt="Riff">

# Riff

**A lightweight Orca clone with a Rust core.**

[![Release 0.1.38](docs/release/en.svg)](https://github.com/kslive/riff/releases/tag/v0.1.38)
[![macOS 14+ · Apple Silicon](docs/release/mac.svg)](https://github.com/kslive/riff/releases/download/v0.1.38/Riff-macOS.zip)
[![Android 9+ · ARM64](docs/release/android.svg)](https://github.com/kslive/riff/releases/download/v0.1.38/Riff-arm64.apk)
[![MIT](docs/release/mit.svg)](LICENSE)

[**Download for Mac**](https://github.com/kslive/riff/releases/download/v0.1.38/Riff-macOS.zip) · [**Get the APK**](https://github.com/kslive/riff/releases/download/v0.1.38/Riff-arm64.apk) · [Releases](https://github.com/kslive/riff/releases) · [User guide](docs/guide.md)

</div>

![Riff running a coding agent, a terminal and a live task in one workspace](docs/release/hero.en.png)

Ask an agent to fix a player, watch the tests in a terminal and open the resulting build report beside the chat. Riff keeps the conversation, decisions and files together. It uses your existing command-line tools and provider accounts.

Rust runs agent sessions, terminal processes and device connections. The interface uses the system WebKit on Mac and WebView on Android. **The Mac download is 46.9 MB** and **the Android APK is 38.7 MB.** Both include offline speech recognition. Riff follows your device language and supports English and Russian. The screenshots show fictional projects.

[Assistant](#assistant) · [Agents](#agents) · [Results and terminal](#results-and-terminal) · [Tasks](#tasks) · [Android](#android) · [Build from source](#build-from-source)

## Start a chat

1. Unzip the [Mac app](https://github.com/kslive/riff/releases/download/v0.1.38/Riff-macOS.zip), move `Riff.app` to Applications and open it. This build is locally signed and has no Apple notarization. See the [installation notes](docs/guide.md).
2. Press **⌘I**, choose a project folder and click **+** beside the Mac. Pick an agent you already use in your terminal, a model and a reasoning level where supported.
3. Send a task. While an agent is busy, **Enter** queues a message. **⌘Enter** sends the first queued message immediately and keeps your draft. If the queue is empty, it sends the draft.

> [!IMPORTANT]
> Kimi and OMP chats start in **Ask**. Codex and Claude start in **Full access** where supported. Check the permissions menu before sending your first message. The selected folder is a starting directory. Commands run with your user account’s permissions.

Choose **Settings → Appearance → Language** to switch between English and Russian. Each device remembers its own choice.

## Assistant

> “Which chats need my input?”
>
> “Ask @Track export to save the tracks as WAV and attach the report.”

![Assistant finding two conversations, a pending choice and a completed assignment](docs/release/assistant.en.png)

A status question looks up existing work without starting another run. Choose a chat with **@** or describe it by project, title or agent. If several chats match, Assistant asks which one you mean.

Assistant has its own profile, account, model and reasoning settings. A Claude assistant can hand a task to an existing Codex chat. Codex continues with that chat’s history. The assignment card shows whether it is running, waiting for you, disconnected or finished. Open the card to see the source conversation. Permission requests stay with you.

**Voice input.** Dictate a task in English or Russian. TinyASR transcribes speech locally on Mac and Android. Read the live transcript as you speak. Riff sends it automatically after a pause. Tap the pencil to keep a draft or the cross to cancel. You can turn off automatic sending in Voice settings.

**Android notifications.** See which Mac and chat need attention. Open a result or question with a tap, turn on short previews and check how many Macs are online. Approval requests still require a decision inside Riff. [Set up notifications](docs/guide.md#agent-notifications).

## Agents

![The model and reasoning selector next to two parallel checks by Kimi and GLM](docs/release/agents.en.png)

- **Profiles.** Riff looks for Codex, Claude Code, Kimi and OMP, including configured OMP providers such as GLM and DeepSeek. The model picker uses the selected profile’s catalog. With OMP groups, switch members between turns.
- **Chat settings.** Select a model, reasoning level or Fast mode in an existing chat. The host shares the selection with your other devices before you send a message. Running and queued requests keep their original settings. Chat settings sync when the host and both clients run 0.1.13 or later.
- **Subagents.** Ask Kimi to check rotation and GLM to check the cover screen. Use `/orchestration` or ask in plain language. Inspect each worker’s activity, answer its questions and review results in the parent chat. Chats share the available agent slots on their Mac. The number of free slots depends on CPU capacity and the agents already running. When one finishes, fails or stops, the coordinator can start another in the same turn. Planning mode keeps workers idle.
- **Tools.** Type `/mcp` to inspect available MCP servers and tools. Use the sidebar to check provider quotas and CLI updates. Provider authentication and billing stay with each provider.

## Results and terminal

![An HTML preview in its own tab beside a test report, video and terminal](docs/release/tabs.en.png)

Open a report from **Progress**. Switch between the HTML preview, a recording, a screenshot and a terminal without losing your place in the conversation. The attached file is a snapshot. Save a copy or open it externally if needed. Embedded HTML previews keep scripts disabled.

The terminal is a live shell in the chat’s working directory. Background commands have separate status and output. Conversation history opens together, with command details loaded on demand.

**Interactive panels.** Ask an agent to build a release checklist for phone, foldable and tablet. Pin the panel and keep its state between sessions. Start from the [review plugin example](examples/review-plugin.json). Agents can also add interactive diagrams and comparisons directly to a conversation. Choose readings under **Usage → Plugin metrics** to keep them in the sidebar. [Add metrics to a panel](docs/plugin-metrics.md).

## Tasks

![Tasks sorted into waiting for input, running, in review and done](docs/release/board.en.png)

The **Tasks** board separates jobs waiting for a decision from running work and finished results. Open a card to return to its chat. In Progress you can follow the plan, inspect recent activity and answer the exact question holding up the next step.

- Find conversations by title, project or profile. Pin an active chat and keep its tabs when you switch projects.
- Expand or collapse a folder on Mac or Android. Riff automatically remembers the choice on your other devices. Collapsed folders still show active chats and pending questions.
- Use the **cup** in the sidebar to keep the Mac awake while an agent is working, always, or according to normal system settings.
- Open **Myness** to inspect a running simulator or app window. You can interact with an Android emulator. Mac windows, screens and the iOS Simulator are view-only.

## Compute

[Compute](docs/compute.md) appears in the plugin drawer when at least two Macs are connected to Riff. On a Mac that can help, press **⌘I** and enable **Share while idle**. Sharing is off by default.

Open a project chat on any connected Mac. Keep the primary Mac awake to relay work between Macs. Ask Riff to “Build the site on a spare Mac” or “Distribute tests across idle Macs.” Riff checks the load and selects helpers. Builds, tests and custom tools require a trusted checkout of the same commit with `riff.compute.json`. Dependency setup has a separate permission. Review caches, tools and outputs under **Compute → Storage**. Prepared C/C++ files and PNG thumbnails work without a checkout.

## Android

![The chat list, a player preview and an agent question on Android](docs/release/mobile.en.png)

Install the [ARM64 APK](https://github.com/kslive/riff/releases/download/v0.1.38/Riff-arm64.apk) and scan an invitation from **⌘I** on your Mac. Answer a question from your phone or compare the chat and its output side by side on a foldable or tablet. Agents keep working on the Mac when you close the Android app.

**Optional second Mac.** One Mac is enough for the desktop app. To work with another machine, install [Riff Server](docs/guide.md#another-mac) there and pair it. Each host uses its own files and agent profiles. Pair only devices you trust.

## Releases and updates

[Release history and checksums](docs/releases.md) · [Offline gallery and release notes](https://github.com/kslive/riff/releases/download/v0.1.38/Riff-Releases.html) · [Update guide](docs/updates.md)

Open **Settings → Management → Riff** and choose **Check**. From 0.1.9 the Mac can fetch public releases without a GitHub login. Android receives signed updates from the paired Mac and asks before installation. Keep your existing installation to preserve pairing.

## Build from source

With Node.js, npm and stable Rust installed, run the tests and open the local demo.

```sh
npm ci --ignore-scripts
npm test
cargo test --locked
open out/design.html
```

For the native apps see [Mac and Android build instructions](docs/guide.md#build-from-source). Development builds use separate signing identities. See [Contributing](CONTRIBUTING.md) for tests, screenshots and reporting issues.

## License

Riff’s original code, documentation and artwork are available under the [MIT License](LICENSE). [Third-party components](docs/notices.md) retain their licenses, including the standalone TinyASR helper and its [source archive](https://github.com/kslive/riff/releases/download/v0.1.38/tinyasr-cli-source.tar.gz). Riff is an independent project.
