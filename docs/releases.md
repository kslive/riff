# Riff releases

**English** · [Русский](releases.ru.md) · [Riff](../README.md) · [GitHub Releases](https://github.com/kslive/riff/releases)

Open source · MIT · Apple Silicon and ARM64

## [0.1.68 · Return to your chat and send without a jump](https://github.com/kslive/riff/releases/tag/v0.1.68)

**2 January 2027** · Build 79 · Release

**Coding agents in one workspace.** Run tasks on your Mac. Follow progress, answer questions and review results on Android.

![A chat, a radio player preview, terminal test results and a Progress panel.](release/hero.en.png)

- When Android reopens Riff, it checks your saved connection first. If your Mac is offline, you can retry without scanning a new QR code.
- Each Mac appears with its chosen name and chats together. If you open another chat while a Mac is loading, Riff keeps your choice and your draft.
- Messages and the delivery indicator appear together. The message stays in place when the Mac confirms it. Transitions respect your reduced motion setting.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.68/Riff-macOS.zip) | 50.7 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.68/Riff-arm64.apk) | 38.8 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.68/Riff-Server.zip) | 3.9 MB |

### Assistant · What needs my input?

Ask Assistant by voice or text. It can look up a task by title, project or agent. A status question leaves running jobs alone.

> “Ask @Track export to save the tracks as WAV and attach the report.”

![Assistant showing two questions and a completed assignment on Mac and Android.](release/assistant.en.png)

The original chat keeps its agent and history. Open the assignment card to review the result or a permission request. Dictate offline in English or Russian on Mac or Android.

### Features

- **Agents** · Pick a model and reasoning effort. Ask Kimi and GLM to check different screens in parallel.
- **Tabs** · Keep a test report, a recording, an HTML preview and a terminal in separate tabs inside the chat.
- **Tasks** · Find the question blocking a build, answer it and return to the board to see what’s ready for review.
- **Android** · Get an alert when an agent needs your input. Tap it to open the chat, inspect a report or reply from Android.

Riff uses the system WebKit and Android WebView. Both downloads include offline speech recognition.

Check for updates in Settings → Management → Riff. The Mac can fetch public releases without a login or import signed packages from a folder. Android downloads from that Mac and asks before installing. The server updates separately.

> Pair only devices you trust. New chats use full access where supported. Choose Ask in the shield menu before sending a message if you want to review actions.

These screenshots show fictional projects in the English interface. Switch languages in Settings → Appearance → Language.

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.68/SHA256SUMS) · [User guide](guide.md) · [Update guide](updates.md) · [Offline release page](https://github.com/kslive/riff/releases/download/v0.1.68/Riff-Releases.html) · [Explore Riff](../README.md)

## [0.1.67 · Answer several questions in Progress](https://github.com/kslive/riff/releases/tag/v0.1.67)

**29 December 2026** · Build 78 · Release

- An agent can ask several questions at once. Open Progress to see them and answer in any order. The badge counts open questions, including those from subagents.
- Each question keeps its own draft in the current window. Answering on another device closes just that question. Review past decisions under Answers. Permission requests still appear in chat.
- Update the app on your device and Riff or Riff Server on the Mac that runs the chat. Older servers support one open question at a time.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.67/Riff-macOS.zip) | 50.7 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.67/Riff-arm64.apk) | 38.8 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.67/Riff-Server.zip) | 3.9 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.67/SHA256SUMS)

## [0.1.66 · Reply to a specific message](https://github.com/kslive/riff/releases/tag/v0.1.66)

**29 December 2026** · Build 77 · Release

- Hover over one of your messages or an answer from the agent and click Reply. On Android you can also swipe left on the message.
- Check the quote above the draft. The agent receives the original message alongside your reply, even if it waits in the queue. Select the quote in the chat to jump back to the original.
- Update the app on your device and Riff or Riff Server on the Mac that runs the chat.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.66/Riff-macOS.zip) | 50.7 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.66/Riff-arm64.apk) | 38.8 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.66/Riff-Server.zip) | 3.9 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.66/SHA256SUMS)

## [0.1.65 · Send messages while subagents are busy](https://github.com/kslive/riff/releases/tag/v0.1.65)

**29 December 2026** · Build 76 · Release

- Start a new chat or continue an existing one even when all slots for subagents on the Mac are in use.
- Follow-ups in a running chat still use that chat’s queue. Riff checks available capacity when an agent requests another subagent.
- Update Riff or Riff Server on the Mac that runs the chat. The fix also applies to messages sent from Android.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.65/Riff-macOS.zip) | 50.6 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.65/Riff-arm64.apk) | 38.8 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.65/Riff-Server.zip) | 3.9 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.65/SHA256SUMS)

## [0.1.64 · Android notifications recover after a temporary interruption](https://github.com/kslive/riff/releases/tag/v0.1.64)

**29 December 2026** · Build 75 · Release

- If Android prevents the notification service from starting, Riff keeps your choice and tries again the next time you open the app. If you turned notifications off, they stay off.
- Open Settings → Agent notifications. Tap On to restore a dismissed connection indicator, then Send a test notification to check the results channel. Riff lists any categories disabled in Android settings.
- Update the Mac running the agent as well. Riff now sends the main reply even when its automatic checklist stays open. Subagents stay quiet.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.64/Riff-macOS.zip) | 50.6 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.64/Riff-arm64.apk) | 38.8 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.64/Riff-Server.zip) | 3.9 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.64/SHA256SUMS)

## [0.1.63 · Custom skills for any agent on this Mac](https://github.com/kslive/riff/releases/tag/v0.1.63)

**28 December 2026** · Build 74 · Release

- Ask an agent to turn a routine into a skill. Review the draft in the chat, then save it for one folder or all chats on the Mac running the agent.
- Type /skill to choose an instruction or let Riff suggest one from its description. Edit, disable or delete it in Settings → Skills. Existing chats pick up changes on the next turn.
- Update the Mac running Riff or Riff Server and the client you use to review drafts. Each Mac keeps its own catalog. Skills leave agent permissions unchanged.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.63/Riff-macOS.zip) | 50.6 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.63/Riff-arm64.apk) | 38.8 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.63/Riff-Server.zip) | 3.9 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.63/SHA256SUMS)

## [0.1.62 · Kimi keeps the selected access mode during background work](https://github.com/kslive/riff/releases/tag/v0.1.62)

**27 December 2026** · Build 73 · Release

- With Kimi Code 2.11.0, Full access now stays in effect through the last background reply. Riff no longer switches to Ask while Kimi is still working.
- Each queued message keeps its own access mode. Profile restrictions and explicit approval requests still apply.
- Update Riff or Riff Server on the Mac that runs Kimi. Updating Android alone leaves the Mac unchanged.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.62/Riff-macOS.zip) | 50.6 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.62/Riff-arm64.apk) | 38.8 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.62/Riff-Server.zip) | 3.8 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.62/SHA256SUMS)

## [0.1.61 · Kimi background replies and longer messages](https://github.com/kslive/riff/releases/tag/v0.1.61)

**26 December 2026** · Build 72 · Release

- With Kimi Code 2.11.0, a background command can finish after the first reply. Riff now shows the follow-up in the same chat without waiting for another message.
- If Kimi says it is busy before accepting a message, Riff waits and tries again. If delivery is uncertain, Riff shows the problem and leaves the decision to you.
- You can send or edit up to 128 KiB of UTF-8 text in a message. For longer text, attach a file.
- Update Riff or Riff Server on the Mac that runs Kimi. Updating the Android client alone leaves the Mac unchanged.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.61/Riff-macOS.zip) | 50.6 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.61/Riff-arm64.apk) | 38.8 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.61/Riff-Server.zip) | 3.8 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.61/SHA256SUMS)

## [0.1.60 · Faster chat and Progress replies, stable scrolling and subagent access](https://github.com/kslive/riff/releases/tag/v0.1.60)

**26 December 2026** · Build 71 · Release

- Sent text stays readable. As soon as the Mac confirms a message or an answer in Progress, you can move on while the chat list refreshes. Android reserves capacity for these actions even during downloads.
- A background command appears as a floating button. Starting or finishing a command keeps your reading position and the message field in place.
- New Riff subagents in the same project inherit the main agent’s access mode across profiles, including full access. A profile that cannot use that mode asks for permission. Model and speed settings stay specific to each profile.
- Update the device you chat on and the Mac running the agent. Check the main agent’s access mode before delegating.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.60/Riff-macOS.zip) | 50.5 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.60/Riff-arm64.apk) | 38.8 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.60/Riff-Server.zip) | 3.8 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.60/SHA256SUMS)

## [0.1.59 · Stable interface scale on Android](https://github.com/kslive/riff/releases/tag/v0.1.59)

**26 December 2026** · Build 70 · Release

- Pinching with two fingers keeps the chat, toolbar and message field at their normal size, even after you rotate the phone.
- You can still enlarge a photo in the viewer or change the chat text size in Settings.
- Install the Android update over your current version. The Mac app includes the same signed APK for paired phones.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.59/Riff-macOS.zip) | 50.5 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.59/Riff-arm64.apk) | 38.8 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.59/Riff-Server.zip) | 3.8 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.59/SHA256SUMS)

## [0.1.58 · Expandable summaries and stable subagent lists](https://github.com/kslive/riff/releases/tag/v0.1.58)

**24 December 2026** · Build 69 · Release

- Open Thinking to read the summary shared by the provider. The text stays open as new messages arrive. A completed step with no summary leaves no timer in the chat.
- Chat separates active subagents from recent ones. The list keeps your place as helpers start or stop. Claude Code reports built-in helpers even when a session resumes without the original start event.
- Progress and Tasks show a loading view on the first frame. If a panel stalls, you can retry it. Activity shows the agent’s notes and excludes automatic command and tool receipts, including in history.
- Update the Mac running the agent and the device you use to read the chat. Older entries that stored only a duration cannot recover the summary. As in build 68, expanded commands can include credentials. Check them before sharing.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.58/Riff-macOS.zip) | 50.5 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.58/Riff-arm64.apk) | 38.8 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.58/Riff-Server.zip) | 3.8 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.58/SHA256SUMS)

## [0.1.57 · Built-in skills, subagents and file cards](https://github.com/kslive/riff/releases/tag/v0.1.57)

**23 December 2026** · Build 68 · Release

- The Mac running your task provides 24 built-in skills. New and existing chats can use instructions for the current phase without any setup.
- Progress shows host operations and when they were last confirmed. If an agent skips planning, Riff can start a provisional plan from observed work. The agent still needs to verify the result.
- Chat lists active and recent subagents. A thinking indicator appears when the provider reports that phase. Expand a public summary if one is available. Sent archives and documents appear as file cards.
- Expanded details show the original text and output of new commands across all profiles, including any keys or passwords they contain. Check before sharing a screenshot or copying output. Previously masked text cannot be recovered.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.57/Riff-macOS.zip) | 50.5 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.57/Riff-arm64.apk) | 38.8 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.57/Riff-Server.zip) | 3.8 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.57/SHA256SUMS)

## [0.1.56 · Keep your place when resizing a Mac chat](https://github.com/kslive/riff/releases/tag/v0.1.56)

**23 December 2026** · Build 67 · Release

- Riff resizes the conversation and restores its scroll position together. This addresses an empty chat area after widening a window, including when the sidebar shows only icons.
- If you are following a live reply, its latest text stays in view. If you scroll back, Riff keeps the passage or table row you were reading in view while new text arrives.
- Dragging a side panel reflows the visible messages without rebuilding the conversation history on every frame. Update the Mac where you read the chat.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.56/Riff-macOS.zip) | 50.3 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.56/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.56/Riff-Server.zip) | 3.7 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.56/SHA256SUMS)

## [0.1.55 · Read full answers and keep the Assistant ring moving](https://github.com/kslive/riff/releases/tag/v0.1.55)

**23 December 2026** · Build 66 · Release

- Progress shows the complete text of each option before you send it. Long choices, recommendations and saved answers wrap in narrow panels. Quick replies grow with the text.
- The Assistant ring keeps moving while you read, including when you collapse the sidebar to icons. It pauses in background windows and respects reduced motion and the setting to turn animations off.
- This update includes the subagent counts by model, photo previews, large HTML reports and compact Codex file citations from 0.1.54. You can update directly from an earlier version.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.55/Riff-macOS.zip) | 50.3 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.55/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.55/Riff-Server.zip) | 3.7 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.55/SHA256SUMS)

## [0.1.54 · Subagents by model, photos in chat and large HTML reports](https://github.com/kslive/riff/releases/tag/v0.1.54)

**23 December 2026** · Build 65 · Release

- Open Subagents to see the total working or waiting for you. Riff child sessions and built-in helpers have separate counts by model. The list includes helpers that Codex or Claude Code reports inside a child session. A Session label identifies the parent model when the helper’s model is unknown.
- Preview new photos in drafts, queued messages and sent messages. Open a picture to zoom or browse the other images. Update the Mac running the chat and your viewing device to see saved previews. Older messages keep their file names.
- Large HTML reports with embedded images open as scrollable pages in Results. Switch to source to read the markup in chunks. Scripts stay disabled.
- Codex file citations show the file name. When exactly one result in the chat has that name, select it to open the saved copy.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.54/Riff-macOS.zip) | 50.3 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.54/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.54/Riff-Server.zip) | 3.7 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.54/SHA256SUMS)

## [0.1.53 · Find unread replies in Tasks](https://github.com/kslive/riff/releases/tag/v0.1.53)

**23 December 2026** · Build 64 · Release

- Chats with a green dot stay in Review until you open the chat and see the latest reply. You can browse the board and inspect a card without marking the reply as read.
- Reading a reply on one paired device clears the dot and moves the card to Done on the others. If you lose your connection, Riff syncs when you reconnect. A delayed read never clears a newer reply.
- Update the devices you use, the primary Mac and the Mac running the chat. Open any replies you read before the update once more to clear their dots on other devices.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.53/Riff-macOS.zip) | 49.8 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.53/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.53/Riff-Server.zip) | 3.5 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.53/SHA256SUMS)

## [0.1.52 · Scroll through long HTML reports in Riff](https://github.com/kslive/riff/releases/tag/v0.1.52)

**23 December 2026** · Build 62 · Release

- On Mac, the mouse wheel and trackpad now scroll the full HTML report inside its tab. You can keep Progress open alongside it.
- We fixed how Riff covers the preview during loading. The report stays isolated, and its scripts remain disabled.
- This release includes the Progress estimates and Claude Code improvements from 0.1.51. For the scrolling fix, update the client that displays the report.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.52/Riff-macOS.zip) | 49.8 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.52/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.52/Riff-Server.zip) | 3.5 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.52/SHA256SUMS)

## [0.1.51 · Keep chats running when the Mac changes IP address](https://github.com/kslive/riff/releases/tag/v0.1.51)

**23 December 2026** · Build 61 · Release

- When your router assigns a new address to the selected Wi-Fi or Ethernet interface, local tasks keep running. Paired devices can reconnect without pairing again. Create a fresh QR code if an invitation was open during the change.
- On Mac and Android, you can let Riff resume a paused chat once the provider confirms a quota reset. Choose this for one pause or for future pauses across all agents on that Mac.
- Claude Code displays the available model versions and account limits. Sending a follow-up during a reply preserves the session, and Riff keeps listening for background results.
- Copy a Riff session ID from the chat menu to let another agent on the same Mac read the conversation. A dot beside a finished chat marks a result you haven’t viewed yet.
- Progress shows time to finish and total work separately when steps overlap. Estimates stay visible in long plans. Claude Code gets a reminder to check the plan during long stretches of tool use. A plan now holds up to 256 steps.
- Shift+Enter sends multiline messages without moving the draft. Notifications focus on the main chat. You can turn on short summaries.
- Update Riff Server on additional Macs for the agent, networking and build scheduling fixes. Custom Python launchers for OMP now use the local omp-imports.json file.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.51/Riff-macOS.zip) | 49.8 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.51/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.51/Riff-Server.zip) | 3.5 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.51/SHA256SUMS)

## [0.1.41 · The message box follows the Android keyboard](https://github.com/kslive/riff/releases/tag/v0.1.41)

**22 December 2026** · Build 51 · Release

- On Android 11 and later, the message box moves with the keyboard as it opens and closes. The chat header stays in place.
- If you’re reading earlier messages, you keep your place. If you’re at the bottom, the latest message stays in view.
- In landscape, the message box leaves room for the Send button even with a multiline draft. Update the Android app to get the fix.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.41/Riff-macOS.zip) | 49.0 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.41/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.41/Riff-Server.zip) | 3.2 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.41/SHA256SUMS)

## [0.1.39 · Mac updates and chat spacing](https://github.com/kslive/riff/releases/tag/v0.1.39)

**21 December 2026** · Build 49 · Release

- When a signed update is already installed on the Mac, Riff offers Restart. It verifies the installed files and checks whether the local host is busy before closing.
- If an older version keeps offering the same update, save your drafts, finish local work, quit with ⌘Q and reopen Riff from Applications.
- On Mac, the latest message or the working indicator stays close to the message box, even in a short conversation. Background commands take up space only when their button is visible.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.39/Riff-macOS.zip) | 46.9 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.39/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.39/Riff-Server.zip) | 3.2 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.39/SHA256SUMS)

## [0.1.38 · Progress in long conversations](https://github.com/kslive/riff/releases/tag/v0.1.38)

**21 December 2026** · Build 48 · Release

- Long conversations now keep their earlier activity in a separate archive. A full history in one chat no longer blocks step updates, revised estimates or new files in other chats.
- On Mac and Android, Progress shows current steps while earlier activity loads. Saved answers, file numbers and time spent on parallel steps stay in place.
- Update the Mac running the chat or its Riff Server. Existing plans are handled automatically. If an older version rejected a report, ask the agent to verify the result and submit the missing change again.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.38/Riff-macOS.zip) | 46.9 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.38/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.38/Riff-Server.zip) | 3.2 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.38/SHA256SUMS)

## [0.1.37 · A steadier background command indicator](https://github.com/kslive/riff/releases/tag/v0.1.37)

**20 December 2026** · Build 47 · Release

- On Mac and Android, quick agent commands stay in the activity log without moving the conversation.
- Commands appear above the message box after running for at least 1.5 seconds. Short commands no longer make the count jump while a longer job is running.
- A delayed chat update or a single missed terminal check no longer hides a running command.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.37/Riff-macOS.zip) | 46.9 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.37/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.37/Riff-Server.zip) | 3.2 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.37/SHA256SUMS)

## [0.1.36 · Share work from any connected Mac and see dictation as you speak](https://github.com/kslive/riff/releases/tag/v0.1.36)

**20 December 2026** · Build 46 · Release

- Open a project chat on any connected Mac and ask Compute to run a build or test on idle Macs. Keep the primary Mac online to relay the request. Helpers still require permission and a compatible project for builds.
- A single chat can use more than three subagents. Riff checks available slots across all chats on that Mac before each launch.
- On Mac and Android, follow the live transcript and pause to send. Tap the pencil to keep a draft or the cross to cancel. Choose Keep as a draft in Voice control to turn off automatic sending.
- On small screens, the input stays close to the working indicator when there are no background commands.
- Update the Mac app, Riff Server and Android client to 0.1.36 to use these features together.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.36/Riff-macOS.zip) | 46.9 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.36/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.36/Riff-Server.zip) | 3.2 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.36/SHA256SUMS)

## [0.1.35 · Folders remember their state across devices](https://github.com/kslive/riff/releases/tag/v0.1.35)

**20 December 2026** · Build 45 · Release

- Expand or collapse a sidebar folder on your Mac or Android device. Riff syncs that choice automatically and keeps it after you reopen the app.
- Nested folders and project groups remember their own state. Searching, renaming a folder or moving a chat leaves your choices intact.
- If the connection drops, Riff saves your change locally. On reconnect, a newer choice already saved on another device takes priority.
- Update the Mac app, Riff Server and Android client to 0.1.35 for two-way sync.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.35/Riff-macOS.zip) | 46.8 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.35/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.35/Riff-Server.zip) | 3.2 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.35/SHA256SUMS)

## [0.1.34 · See active chats in collapsed folders and share project builds](https://github.com/kslive/riff/releases/tag/v0.1.34)

**19 December 2026** · Build 44 · Release

- Collapsed folders and Mac groups show running chats and pending replies. Counts include nested folders and group workers by chat.
- Ask Compute to run a site build, an Android task, an iOS Simulator test or a project tool on idle Macs. Riff chooses helpers with a matching trusted checkout and enough resources.
- Add a project under ⌘I and review its riff.compute.json tasks. Dependency setup requires separate permission. Existing processes stay on their original Mac.
- Open Compute → Storage to review temporary files, outputs, caches and tools per Mac. Riff keeps modified outputs and blocks cleanup during a job.
- Update the Mac app, Riff Server and Android client to use the new controls together.

[Set up builds and clean up outputs](compute.md)

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.34/Riff-macOS.zip) | 46.7 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.34/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.34/Riff-Server.zip) | 3.2 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.34/SHA256SUMS)

## [0.1.33 · Revise estimates while work continues](https://github.com/kslive/riff/releases/tag/v0.1.33)

**19 December 2026** · Build 43 · Release

- Agents estimate each step in Progress and can revise the current plan without losing completed steps, answers or files. If an estimate is missing or has run out, the panel flags it for review.
- Independent steps can run together while a question is open. Progress counts overlapping time once and shows the remaining workload separately.
- A newly saved profile is available in open chats. Subagents using the same profile and project inherit the active model, reasoning effort, speed and permitted access.
- The Codex picker shows the speeds available for the selected account and model, including Ultrafast where supported. Speed and reasoning effort are separate settings.
- Update the Mac app, each Riff Server and the Android app to use these changes across devices.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.33/Riff-macOS.zip) | 46.5 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.33/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.33/Riff-Server.zip) | 3.1 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.33/SHA256SUMS)

## [0.1.32 · Use idle Macs with Riff Compute](https://github.com/kslive/riff/releases/tag/v0.1.32)

**19 December 2026** · Build 42 · Release

- Compute appears in the plugin drawer when at least two Macs are connected to Riff. The map shows which Macs are helping, how busy they are and why others were skipped.
- To let a Mac help, press ⌘I on that Mac and enable Share while idle. Only when you ask in chat does Riff check which Macs are free and estimate how much time you could save, including network transfers.
- Ask Riff to compile preprocessed C17 or C++20 files or create PNG thumbnails across idle Macs on your local network. The primary Mac takes over unfinished work if a helper disconnects or its owner returns.

![Compute · sample workload](release/compute.en.png)

[Getting started with Compute](compute.md)

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.32/Riff-macOS.zip) | 46.4 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.32/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.32/Riff-Server.zip) | 3.0 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.32/SHA256SUMS)

## [0.1.31 · Use two Codex accounts on the same Mac](https://github.com/kslive/riff/releases/tag/v0.1.31)

**19 December 2026** · Build 41 · Release

- Open Settings → Agents → Add Codex account. Name the second account and sign in with ChatGPT on each Mac where you want to use it.
- Choose an account for a new chat or the Assistant. Account numbers distinguish conversations even when both use the same model. Existing chats keep their original login.
- Usage shows separate five-hour and weekly limits when Codex supplies them. Pin either window for each account. Riff refreshes limits and models after sign-in.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.31/Riff-macOS.zip) | 46.1 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.31/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.31/Riff-Server.zip) | 2.9 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.31/SHA256SUMS)

## [0.1.30 · Retry a subagent without sending another message](https://github.com/kslive/riff/releases/tag/v0.1.30)

**19 December 2026** · Build 40 · Release

- A chat can run three subagents at once. Each one frees its place when it finishes, fails to start or stops. The coordinator can use that place again in the same request.
- The coordinator can check which subagents are still running and how many places are available. Opening a terminal alone does not confirm that an agent has started.
- Update the Mac that runs the chat. Linked devices use its new behavior immediately.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.30/Riff-macOS.zip) | 46.1 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.30/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.30/Riff-Server.zip) | 2.9 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.30/SHA256SUMS)

## [0.1.29 · Send up to 100 MB of attachments per message](https://github.com/kslive/riff/releases/tag/v0.1.29)

**18 December 2026** · Build 39 · Release

- Attach one large file or up to six files totalling 100 MB on Mac and Android. Riff sends large files in chunks and gives the agent access to the completed files on the Mac that runs the chat.
- Track the transfer in the message field. Cancel or retry a failed upload without losing your draft.
- For large attachments, update the client, the primary Mac and the Mac running the chat.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.29/Riff-macOS.zip) | 46.1 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.29/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.29/Riff-Server.zip) | 2.9 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.29/SHA256SUMS)

## [0.1.28 · Photo previews and more control over agent permissions](https://github.com/kslive/riff/releases/tag/v0.1.28)

**18 December 2026** · Build 38 · Release

- Use + on Mac or Android to attach up to six files. Photos appear in the draft as they load. Riff resizes large images on the device and keeps attachments in the right chat if you switch away.
- Kimi now offers Ask, Auto-review and Full access. OMP profiles, including GLM and DeepSeek, offer Ask and Full access. New Kimi and OMP chats start in Ask. The host must allow terminal access for Full access to be available.
- Open a chat at the latest reply with the message field ready for typing. Long plans fit in the Progress panel. On macOS you can enable local alerts for activity on linked Macs.
- Agents can check Myness permissions on the Mac that owns a chat. View an active iOS simulator without granting access to the entire screen.
- Update the app and each linked Riff Server to get the new permission choices. Wait for active requests to finish before restarting a server.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.28/Riff-macOS.zip) | 46.1 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.28/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.28/Riff-Server.zip) | 2.9 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.28/SHA256SUMS)

## [0.1.20 · See new versions right in Riff](https://github.com/kslive/riff/releases/tag/v0.1.20)

**17 December 2026** · Build 30 · Release

- A small banner on Mac and Android shows the new version and lets you start the update. Watch the download progress without leaving your chat.
- Close the banner to hide it until the next version. You can still update in Settings at any time.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.20/Riff-macOS.zip) | 48.0 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.20/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.20/Riff-Server.zip) | 2.8 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.20/SHA256SUMS)

## [0.1.19 · Open chats on another Mac without a blank screen](https://github.com/kslive/riff/releases/tag/v0.1.19)

**17 December 2026** · Build 29 · Release

- While a chat opens, Riff shows the selected Mac and a short excerpt of the last reply when available. You can retry a failed request without losing your draft.
- On Mac and Android, recent messages appear first. Older messages load in the background without moving your place in the conversation.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.19/Riff-macOS.zip) | 48.0 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.19/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.19/Riff-Server.zip) | 2.8 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.19/SHA256SUMS)

## [0.1.18 · Keep sidebar readings together as you resize](https://github.com/kslive/riff/releases/tag/v0.1.18)

**17 December 2026** · Build 28 · Release

- Pinned limits and plugin readings share the same rows on Mac and Android. The last reading stays with a neighbor when space allows.
- Riff fits the numbers and units first, then uses spare room for the bars. Widening the sidebar keeps readings on the same line until more can fit.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.18/Riff-macOS.zip) | 48.0 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.18/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.18/Riff-Server.zip) | 2.8 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.18/SHA256SUMS)

## [0.1.17 · Import and delete chats on Mac and Android](https://github.com/kslive/riff/releases/tag/v0.1.17)

**17 December 2026** · Build 27 · Release

- Ask an agent on the Mac that holds your Orca or Paseo chats to bring them into Riff. It copies visible messages and leaves the originals in place. A repeat request finds the existing copy.
- Right-click a chat on Mac or press and hold it on Android, then choose Delete chat. Confirm the chat and Mac to remove its history, progress and saved result copies from Riff across devices. Project files stay in place.
- Riff keeps pinned accounts from the same provider together when space allows. Limits and plugin readings use consistent gaps on narrow sidebars.
- The Mac app refreshes less often in the background. Decorative animations pause during idle time. Agents keep working.
- Update Riff on the connected Macs and your phone. Agents track tasks in the Riff Progress panel even when importing from another app.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.17/Riff-macOS.zip) | 48.0 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.17/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.17/Riff-Server.zip) | 2.8 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.17/SHA256SUMS)

## [0.1.16 · See what needs your attention on Android](https://github.com/kslive/riff/releases/tag/v0.1.16)

**17 December 2026** · Build 26 · Release

- See which Mac and chat need attention, the type of permission requested and how far a task has progressed. The quiet notification counts online Macs, active chats and pending requests.
- Open Settings → Agent notifications → Content to turn on reply and question previews. Status only remains the default. Tap a notification to open the matching chat.
- When another client is using a Codex chat, Riff waits up to three minutes for it to become available. You can cancel while waiting. The message and its attachments are submitted only once.
- Pinned limits and plugin readings share the same rows. Availability stays a count such as 2/5 in both display modes. Browser completion markers stay out of chat history.
- Update the main Mac, linked servers and Android for all notification details. Older servers continue to send status updates.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.16/Riff-macOS.zip) | 47.9 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.16/Riff-arm64.apk) | 38.7 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.16/Riff-Server.zip) | 2.8 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.16/SHA256SUMS)

## [0.1.15 · Pin plugin readings in the sidebar](https://github.com/kslive/riff/releases/tag/v0.1.15)

**17 December 2026** · Build 25 · Release

- Open Usage → Plugin metrics to choose individual readings. Each Mac remembers your selection across paired devices. Existing quota pins stay in place.
- Plugins can publish numbers or point to fields in their saved state. Agents can add readings to an installed panel without rebuilding Riff.
- Update Riff on the viewing device and on the Mac that owns the plugin. If the Mac runs Riff Server, update the server package there.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.15/Riff-macOS.zip) | 47.9 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.15/Riff-arm64.apk) | 38.6 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.15/Riff-Server.zip) | 2.8 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.15/SHA256SUMS)

## [0.1.14 · Browse folders without losing the connection](https://github.com/kslive/riff/releases/tag/v0.1.14)

**17 December 2026** · Build 24 · Release

- Riff opens one folder at a time. A slow volume can time out while other devices keep using the same Mac.
- An update check returns promptly when the host is busy. Active agents and terminals keep running.
- Update Riff on the Mac that runs your chats. For a standalone host, install the new Riff Server package. Existing pairings stay in place.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.14/Riff-macOS.zip) | 47.8 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.14/Riff-arm64.apk) | 38.6 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.14/Riff-Server.zip) | 2.7 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.14/SHA256SUMS)

## [0.1.13 · Model settings follow the chat](https://github.com/kslive/riff/releases/tag/v0.1.13)

**17 December 2026** · Build 23 · Release

- Choose a model, reasoning level or Fast mode. Other devices see the change before you send a message, including in Assistant.
- A reconnect keeps the latest saved selection. Running and queued messages keep the settings you sent them with.
- Expand Agent actions as commands arrive to inspect each command and its output.
- Update the host and both clients to 0.1.13 for two-way sync.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.13/Riff-macOS.zip) | 47.8 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.13/Riff-arm64.apk) | 38.6 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.13/Riff-Server.zip) | 2.7 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.13/SHA256SUMS)

## [0.1.12 · Agent notifications and offline dictation on Android](https://github.com/kslive/riff/releases/tag/v0.1.12)

**17 December 2026** · Build 22 · Release

- Update the main Mac first, then Android. Open Settings → Agent notifications on the phone and allow notifications. Keep Riff running on the main Mac.
- Get a notification when an agent finishes, stops, needs permission or asks a question. Tap it to open the right chat on the right Mac. Open the Android channel settings to silence results while keeping questions audible.
- Dictate in English or Russian on your phone. The APK includes TinyASR and its models. Audio stays on the device.
- Update standalone Riff Server installations after active jobs finish for full status support.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.12/Riff-macOS.zip) | 47.8 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.12/Riff-arm64.apk) | 38.6 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.12/Riff-Server.zip) | 2.7 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.12/SHA256SUMS)

## [0.1.11 · Reliable reconnection and reasoning levels](https://github.com/kslive/riff/releases/tag/v0.1.11)

**17 December 2026** · Build 21 · Release

- If a Mac stops responding, Riff keeps the current chat in view and reloads its state on reconnect. A network retry never sends a message or command twice.
- Codex has more time to start tools when resuming a chat. You can cancel while it loads. Git branch checks run in the background.
- On Android, pick a reasoning level by name. Chat and Assistant use the levels reported by the selected model. A temporary change in the model list no longer silently lowers your choice.
- Update the main Mac before Android. If you run Riff Server separately, install its matching package after active jobs finish.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.11/Riff-macOS.zip) | 47.1 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.11/Riff-arm64.apk) | 2.2 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.11/Riff-Server.zip) | 2.7 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.11/SHA256SUMS)

## [0.1.10 · QR invitations, updates and language settings](https://github.com/kslive/riff/releases/tag/v0.1.10)

**17 December 2026** · Build 20 · Release

- Open a QR invitation on a running Mac. A short reply from the local server no longer leaves the invitation waiting or blocks the next app update.
- If a QR request is stuck in 0.1.9, save drafts, let tasks finish, quit with ⌘Q and reopen Riff. Install this update before requesting another code.
- Riff follows your device language. Choose English or Russian in Settings → Appearance → Language on Mac or Android. Chats, file names and agent replies stay as written.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.10/Riff-macOS.zip) | 47.0 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.10/Riff-arm64.apk) | 2.2 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.10/Riff-Server.zip) | 2.7 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.10/SHA256SUMS)

## [0.1.9 · Open source and automatic updates](https://github.com/kslive/riff/releases/tag/v0.1.9)

**16 December 2026** · Build 19 · Release

- Riff is now available under MIT. Build the Mac and Android apps from source and try the demo without connecting an account.
- The Mac can check public releases without GitHub CLI or a login. Riff verifies signed Mac and Android packages separately.
- Explore Assistant, reasoning levels, parallel agents and result tabs in six illustrated walkthroughs in English and Russian.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.9/Riff-macOS.zip) | 47.0 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.9/Riff-arm64.apk) | 2.2 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.9/Riff-Server.zip) | 2.7 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.9/SHA256SUMS)

## [0.1.8 · Chat history, message queue and Android](https://github.com/kslive/riff/releases/tag/v0.1.8-preview)

**16 December 2026** · Build 18 · Preview

- Pick up a chat on Android. Open a file from Progress or answer a question from the agent while a build runs.
- Open the full conversation at once. Command details load as you expand them. Tool activity no longer splits words in a reply.
- Use Enter to queue a message while the agent is busy. Press ⌘Enter to send the first queued message now, or the current draft if the queue is empty.
- Riff checks signed builds for Mac and Android separately. A Mac-only release no longer hides the latest Android package.

| Package | Download | Size |
| --- | --- | ---: |
| macOS · Apple Silicon · macOS 14+ | [`Riff-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-macOS.zip) | 46.9 MB |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Riff-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-arm64.apk) | 2.2 MB |
| Riff Server · Background host · Apple Silicon · macOS 14+ | [`Riff-Server.zip`](https://github.com/kslive/riff/releases/download/v0.1.8-preview/Riff-Server.zip) | 2.7 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.8-preview/SHA256SUMS)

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
- This archive uses the original package names. For a new installation, use the latest release.

| Package | Download | Size |
| --- | --- | ---: |
| Android · Phone or tablet · ARM64 · Android 9+ | [`Cove-arm64.apk`](https://github.com/kslive/riff/releases/download/v0.1.3-preview/Cove-arm64.apk) | 2.4 MB |
| macOS · Apple Silicon · macOS 14+ | [`Cove-macOS.zip`](https://github.com/kslive/riff/releases/download/v0.1.3-preview/Cove-macOS.zip) | 9.3 MB |

[Checksums](https://github.com/kslive/riff/releases/download/v0.1.3-preview/SHA256SUMS)

[© 2026 Riff. MIT License.](../LICENSE) · [Third-party notices](notices.md)
