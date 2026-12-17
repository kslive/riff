# Riff · User guide

**English** · [Русский](guide.ru.md) · [Get Riff](../README.md) · [Releases](releases.md)

Riff follows your device language by default. It uses Russian on a Russian system and English otherwise. In **Settings → Appearance → Language**, choose English, Russian or **System default**. The change applies immediately on this device. Dictation has its own language setting.

## Main Mac

1. Unzip `Riff-macOS.zip`, move `Riff.app` to Applications and open it. Choose **Set up this Mac** or press **⌘I**. Choose a working folder and address. Existing installations can keep their profile.
2. The first setup enables the primary Mac, agents, terminal and Myness. Turn off anything you do not need before inviting another device. Commands run with the privileges of the signed-in user. The working folder is the starting location. The shell can also access other files available to that user.
3. Click **+** beside the Mac, choose an agent profile and select a model. Available reasoning levels depend on the provider. New chats use full access where the profile supports it. To review actions, open the shield menu and select **Ask** before sending a message.

## Another Mac

This step is optional. Sign in on the second Mac and make sure its provider CLIs work for that account. Download the [server package](releases.md) and check it against the release checksums. Extract the archive and run this from its parent directory as the signed-in user.

```sh
bash Riff-Server/install-server.sh --install
```

Open **⌘N → Nearby** on the main Mac. Choose the server and use a trusted SSH connection or a one-time invitation. Discovering a computer does not grant access. The server requires a signed-in session and can start agents and terminal commands. The graphical client is optional on these Macs.

## Android

Install `Riff-arm64.apk` on an ARM64 phone or tablet running Android 9 or later. On the main Mac, press **⌘I** or open **Connect a Mac → Show this Mac’s QR code**. Scan the invitation QR code or enter it manually within three minutes. The primary Mac routes traffic to the other linked Macs while it is online. Keep the existing app installed when [updating](updates.md).

## Everyday controls

| To do this | Use |
| --- | --- |
| Delegate to a conversation | **Assistant** above the device list. Choose a target with `@` or name a chat by voice. |
| Steer a busy agent | **Enter** queues a message. **⌘Enter** sends the first queued message and keeps your draft. If the queue is empty, it sends the draft immediately. |
| Review a question or file | Open **Progress**. Files and terminals open in their own tabs next to the chat. |
| Review work across Macs | Choose **Tasks**. On a phone, swipe in from the left to open the sidebar. |
| Inspect a simulator | Open **Myness**. Android emulator input is supported. Mac windows, screens and the iOS Simulator are view-only. |
| Check tools and quotas | Type `/mcp` in the relevant chat. Open **Usage** in the sidebar for usage. The download icon checks CLI updates. |
| Inspect a command | Expand the action group and select the command. Available output depends on the provider. |
| Keep the Mac awake | Choose the cup in the sidebar, then always, while an agent works, or off. |
| Change text size | Use **⌘−** or **⌘+** on Mac, or **Settings → Appearance**. |
| Update Riff itself | Open **Settings → Management → Riff** and choose **Check**. |

Provider accounts and prices belong to each provider. Riff has no shared sign-in. Stopping a host ends its terminal sessions.

### Dictation

Choose the microphone beside the composer or open Assistant. The bundled TinyASR helper transcribes English and Russian on the Mac. Review the draft before sending it. macOS requests microphone access on first use.

## Build from source

Use Node.js, npm and stable Rust. Tests use temporary profiles and local agent fixtures.

```sh
npm ci --ignore-scripts
npm test
open out/design.html
cargo test --locked
cargo build --locked
python3 test/roundtrip.py
python3 test/chat_queue.py
python3 test/network.py
```

**Mac** · Use the Apple developer tools on Apple Silicon. Run `COVE_MAC_ONLY=1 bash scripts/mac.sh` for the desktop and server packages. Offline builds can set `COVE_TINYASR_DIR` to a directory with the [pinned helper and models](../scripts/tinyasr.py). The build checks their hashes and writes the app and archives to `out/`.

**Android** · Set `ANDROID_HOME` and install JDK 17, Android SDK Platform 36, Build Tools 36.0.0 and NDK 27.1.12297006. The script verifies ZXing. A local development signature cannot replace the publisher’s APK.

```sh
rustup target add aarch64-linux-android
bash scripts/android.sh
adb install -r out/Riff-arm64.apk
```

Install the browser engines with `npx playwright install chromium webkit`. Use `npm run test:ui`, `npm run test:live` and the platform suites `npm run test:mac` or `npm run test:android`. See [updates](updates.md) for signing and verification.
