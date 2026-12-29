# Riff · User guide

**English** · [Русский](guide.ru.md) · [Get Riff](../README.md) · [Releases](releases.md)

Riff follows your device language by default. It uses Russian on a Russian system and English otherwise. In **Settings → Appearance → Language**, choose English, Russian or **System default**. The change applies immediately on this device. Dictation has its own language setting.

## Main Mac

1. Unzip `Riff-macOS.zip`, move `Riff.app` to Applications and open it. Choose **Set up this Mac** or press **⌘I**. Choose a working folder and address. Existing installations can keep their profile.
2. The first setup enables the primary Mac, agents, terminal and Myness. Turn off anything you do not need before inviting another device. Commands run with the privileges of the signed-in user. The working folder is the starting location. The shell can also access other files available to that user.
3. Click **+** beside the Mac, choose an agent profile and select a model. Available reasoning levels depend on the provider. New Kimi and OMP chats start in **Ask**. Codex and Claude start in **Full access** where supported. Use the permissions menu beside the message field to set the mode for the next turn.

If your router assigns a new address to the selected Wi-Fi or Ethernet interface, Riff keeps local chats running. Paired devices can reconnect without a new pairing. If an unused QR code was open when the address changed, create a new code. With several possible interfaces, older settings may require you to select the network again.

## Photos and files

Click **+** beside the message field and select up to six files totalling **100 MB** (104,857,600 bytes). On Android you can also choose photos from the gallery. Wait for the previews before sending. For large files, update the app, the primary Mac and the linked Mac that runs the chat. The progress bar shows how much the destination has received. Cancelling leaves the files in the draft.

The agent gets the original JPEG, PNG or WebP file and a smaller copy for image recognition when needed. Riff converts HEIC to JPEG. The model’s own input limits still apply.

Select a photo in a draft or message to enlarge it. Use the arrows to browse the other images in the message. Captions and other files appear separately. For new uploads, the Mac running the chat keeps reduced JPEG previews without the original metadata in the chat’s encrypted storage. Update that Mac as well as the viewing device. Older messages and files without a preview still show the file name.

## Another Mac

This step is optional. Sign in on the second Mac and make sure its provider CLIs work for that account. Download the [server package](releases.md) and check it against the release checksums. Extract the archive and run this from its parent directory as the signed-in user.

```sh
bash Riff-Server/install-server.sh --install
```

Open **⌘N → Nearby** on the main Mac. Choose the server and use a trusted SSH connection or a one-time invitation. Discovering a computer does not grant access. The server requires a signed-in session and can start agents and terminal commands. The graphical client is optional on these Macs.

## Android

Install `Riff-arm64.apk` on an ARM64 phone or tablet running Android 9 or later. On the main Mac, press **⌘I** or open **Connect a Mac → Show this Mac’s QR code**. Scan the invitation QR code or enter it manually within three minutes. The primary Mac routes traffic to the other linked Macs while it is online. Keep the existing app installed when [updating](updates.md).

### Agent notifications

**On Mac**, open **Settings → Agent notifications**, turn notifications on and allow them in macOS. Riff sends a test notification the first time you grant access. If you previously denied access, use the macOS notification settings link to allow notifications for Riff.

Keep Riff running to receive notifications from this Mac and linked Macs. You can close the window. Riff stays quiet for the chat you are reading. Click a banner to open the corresponding conversation. You still approve actions separately. Chat names and message text are hidden by default. You can enable previews, turn off sound or send another test notification in the same section.

**On Android**

1. Update the main Mac, then the Android app. Keep Riff running on the main Mac and make sure your phone can reach it. If you also use the standalone server, update it when its agents are idle.
2. Allow notifications when Riff offers them after pairing, or open **Settings → Agent notifications** on Android. You can turn them off there. The quiet connection notification has a stop button too.
3. Tap a notification to open the matching chat or Assistant. A tap never approves a request. Android has separate channels for questions and results, so you can keep questions audible and silence routine updates.

If notifications stop arriving, open **Settings → Agent notifications** and tap **On** again. This restores the quiet connection notification if you dismissed it. **Send a test notification** checks whether the phone can display results. Check the connection to your main Mac separately in the quiet notification. If Android has disabled a category, Riff shows its name. You can turn it back on in **Android notification settings**.

Riff reports completed, stopped and failed turns, questions, permission requests and terminal offers. Your main Mac collects these states from linked hosts over the paired connection. The phone needs no additional pairing or cloud messaging account. The notification identifies the chat and Mac. It can show elapsed time, actions, attachments, steps or the type of permission requested. A reply can arrive while a longer plan is still in progress. Expand the quiet notification to see how many Macs are online, check active chats and open **Settings**.

**Status only** is the default. To see the first part of the final answer or question and short options, select **Settings → Agent notifications → Content → Reply and question previews**. This choice applies to this Android device. The phone requests text only for a new event over its existing connection. The saved notification cursor contains no message text. Android controls lock screen visibility and notification history. Excerpts can contain sensitive information. Switching back to **Status only** clears current agent notifications.

For full details update Riff on the main Mac, the Mac running the agent and the Android device. If a Mac only supports status updates, the phone still opens the original chat.

When first enabled, only pending requests appear. After a connection loss Riff checks the latest state of each chat. Several changes while offline may produce a single alert. Deep sleep and battery restrictions can delay delivery. After a force stop, reopen Riff. When enabled, Riff tries to resume after a restart or app update.

## Everyday controls

| To do this | Use |
| --- | --- |
| Delegate to a conversation | **Assistant** above the device list. Choose a target with `@` or name a chat by voice. |
| Add a second Codex account | On the Mac that runs the chat, open **Settings → Agents → Add Codex account**. Give the login a name, choose **Add and sign in** and finish signing in with ChatGPT. Choose an account under **Codex** for a new chat or the Assistant. The same numbers appear in chats and **Usage**, where you can pin each account’s limits separately. Repeat on each Mac you want to use. |
| Reply to a message | Hover over your message or an answer from the agent and click **Reply**. On Android, tap the arrow or swipe left. Select the quote to jump back to that message. Use **×** or **Esc** to remove the quote and keep the draft. |
| Steer a busy agent | **Enter** queues a message. **⌘Enter** sends the first queued message and keeps your draft. If the queue is empty, it sends the draft immediately. |
| Check background commands | A command that runs for at least 1.5 seconds appears above the message box. Open the list to see running commands. Quick agent commands stay in the activity log. |
| Answer questions | Open **Progress → Questions**. You can review previous decisions under **Answers**. |
| Review a file | Open **Progress → Results**. Files and terminals open in their own tabs next to the chat. |
| Review work across Macs | Choose **Tasks**. On a phone, swipe in from the left to open the sidebar. |
| See activity in a collapsed folder or Mac | A blue ring shows running chats and an orange dot marks pending input. Counts appear for multiple chats and include nested folders. Workers in one chat count together. |
| Find unread results | A chat with a green dot stays in Tasks → Review. Opening the board keeps it unread. Open the chat and scroll to the latest reply to clear the dot and move the card to Done across paired devices. If the connection drops, Riff syncs the read when you reconnect. Update both clients, the primary Mac and the Mac that owns the chat. |
| Keep the same folders open across devices | Expand or collapse a sidebar folder or project. Riff syncs each one automatically, including nested folders. Search and moving chats preserve the layout. Offline changes sync on reconnect unless a newer choice is already saved on the Mac. Use 0.1.35 or later on both clients, the primary Mac and the Mac that owns the folder. |
| Set up builds and remove outputs | Add a trusted checkout under **⌘I**. Enable dependency setup separately. To clear generated files, open **Compute → Storage**. [Task examples](compute.md) |
| Share work with idle Macs | Ask in a project chat on any connected Mac. Keep the primary Mac online to relay requests. [Compute](compute.md) appears in the plugin drawer when at least two Macs are connected to Riff. |
| Inspect a simulator | Open **Myness**. Android emulator input is supported. Mac windows, screens and the iOS Simulator are view-only. |
| Request Screen Recording | Select a chat on the source Mac, then choose **Myness → Windows and screen → Request access**. Confirm in macOS on the source Mac and select **Check again**. For a simulator, choose its device tile. It works without Mac Screen Recording. |
| Pin a plugin reading | Open **Usage → Plugin metrics** on the Mac that owns the panel. Click a reading to pin or unpin it. The list appears when a plugin publishes metrics. [Plugin API](plugin-metrics.md) |
| Check tools and quotas | Type `/mcp` in the relevant chat. Open **Usage** in the sidebar for usage. The download icon checks CLI updates. |
| Inspect a command | Expand the action group and select the command. Available output depends on the provider. |
| Keep the Mac awake | Choose the cup in the sidebar, then always, while an agent works, or off. |
| Change text size | Use **⌘−** or **⌘+** on Mac, or **Settings → Appearance**. |
| Update Riff itself | Open **Settings → Management → Riff** and choose **Check**. If the update is already installed on the Mac, choose **Restart**. [About updates](updates.md) |

The agent receives the selected text and its author with your reply. For messages longer than 24 KiB, Riff includes the beginning and the end. A quote includes the caption and file names. Attach a file again if you want to send its contents. Update both the client and the Mac running the chat to 0.1.66 or later.

Provider accounts and prices belong to each provider. Riff has no shared sign-in. Stopping a host ends its terminal sessions.

### Skills and agent activity

Build 68 includes [24 built-in skills](../agents/riff-skills). Update the Mac running the agent, even if you read the chat on a phone. New profiles and existing conversations get access automatically. There is no need to type a skill name.

In **Progress**, *offered* means Riff included an instruction with the turn. *Requested* means the agent read it through the built-in tool. Neither label verifies the result. Skills leave execution, publishing and cross-Mac permissions unchanged.

If an agent starts a multi-step task without a plan, the host can create a provisional plan from observed operations. The agent can refine it and add estimates. After a minute of silence, the panel shows the age of the last confirmation. A successful command or final reply alone cannot complete the task. Pending questions and shared files stay in the same journal.

Open **Subagents** to see active helpers. Once they finish, open **Recent subagents** for their source, model, time and status. An interrupted task may have no confirmed outcome.

#### Custom skills

From Riff 0.1.63 (build 74), you can keep reusable instructions on the Mac that runs the chat. Update Riff or Riff Server there and update the client you use to review drafts.

1. In a regular chat, ask any supported agent to create a skill. Try “Create a skill called `release-check` for all chats on this Mac. When I ask you to check release readiness, compare the version, tests and changelog. List any missing checks.”
2. Select **Review skill** in the reply. Check the instructions and choose **All chats on this Mac** or only the chat’s current folder. Select **Save and enable**. You can also write a skill in **Settings → Skills** for the selected Mac.
3. In a new or existing chat, enter `/skill` to pick a skill, or send `/skill release-check Check version 2.0`. Riff can also suggest a skill when distinctive words in the message match its description. Use the command when several descriptions overlap.

To revise a skill, ask the agent to edit it by name. The saved version stays active until you review the draft. Settings also lets you edit, disable or delete the skill. Changes take effect on subsequent turns without restarting. Previously sent instructions can remain in a provider’s conversation history.

Skills stay in the local Riff workspace. A folder rule applies to that exact folder, including chats started from a paired phone, and excludes its subfolders. Other Macs keep their own catalogs. Subagents can read enabled guidance. Only you can save a draft. The selected provider receives the instructions, so leave out passwords and keys. Skill text never grants permissions.

Select **Thinking** in chat to open a summary shared by the provider. Select it again to collapse the text. A running task may show only **Thinking…**. If an older entry saved only a duration, its text cannot be recovered. Riff does not save private reasoning.

**Progress → Activity** shows the agent’s notes. Expand **Agent actions** in chat to inspect commands and output. If Progress or Tasks takes more than eight seconds to load, select **Reload** to try again.

Sent documents and archives appear as cards. Older messages may contain only a filename without a size. Ask the agent to attach the final copy to **Results** for download.

**Check expanded commands before sharing a screenshot.** All profiles show new commands and their output without masking. Keys and passwords can appear there. Any device with access to this chat can open those details. Previously masked text cannot be recovered.

### Estimates and parallel work

Ask the agent to revise the remaining estimates or add a step in **Progress**. The agent can update the current plan and keep the same results and history. Each estimate includes time already spent on that step. If an estimate runs out, the panel calls for a new one. Overlapping intervals count once toward elapsed time. When several steps run together, **Progress** shows both the estimated time left and the total remaining work. Two agents with 20 and 28 minutes left have about 28 minutes to go and 48 minutes of work. Steps that haven’t started yet count in sequence until they start together. The estimate excludes waits. If a step has no current estimate, the panel labels the remaining figures as partial.

In **Progress → Results**, even large HTML reports with embedded pictures open as scrollable pages. Scripts stay disabled. Switch to source to read the markup in chunks. Codex file citations show the file name. If exactly one result in this chat has that name, select the citation to open the saved copy.

In a long conversation, **Progress** shows the current steps while earlier activity loads from the Mac running the chat. If an earlier version rejected an update with `journal is full`, update Riff on that Mac and ask the agent to verify the results and record the missing changes in the same plan. Saved reports and file numbers stay in place.

An agent can ask several questions at once. The number on **Progress** counts open questions for this chat and its subagents. Questions and answers stay in the panel. Permission requests still appear in the chat.

Answer in any order. Pick an option below a question or open it to write your own answer. Each question keeps a separate draft in the current window. Answering on another device closes just that question. Under **Subagent questions**, select a task to see that agent’s questions. Work on independent steps can continue while you decide.

New Riff subagents in this project inherit the main agent’s current access mode, including **Full access** if the Mac and the selected profile support it. An unsupported mode falls back to **Ask**. Check the shield menu before delegating. The same profile also inherits the model, reasoning effort and speed. Other profiles keep their own model settings.

Open **Subagents** to see how many helpers are working or waiting for you. **Riff** lists separate child sessions. **Built-in** lists helpers reported by Codex and Claude Code, including those started inside a child session. Each section shows counts by model. A **Session** label identifies the parent model when the provider omits the helper’s model. Only Riff child sessions have an individual stop button here.

Open the model menu to see which speeds Codex offers for the selected account and model. Faster modes can use more of your allowance. Changing speed leaves reasoning effort unchanged.

### Interrupted turns

With Kimi Code 2.11.0, Riff waits for the follow-up to a background command. The reply appears under **Kimi background response** without another message from you. The initiating message’s access mode applies until its background work finishes. Profile restrictions still apply. The next message uses its own mode. You can stop the wait. If Kimi explicitly reports that it is busy before accepting your message, Riff briefly waits and tries again. If delivery is uncertain, check the last actions before sending anything again.

When a turn fails, Riff shows the reason if the provider supplies a recognized error. Progress pauses the active step. Open saved results from the conversation and check the last actions before sending a new message. Riff never replays the interrupted request automatically.

### When a usage limit is reached

Select **Continue automatically** on the pause card. To apply this to all agents, open **Usage**, choose the Mac and select **Continue when the limit resets**. This setting starts off and affects new pauses only. You can override it for each pause.

The Mac that owns the chat waits until the reset time or until the provider confirms that quota is available again. You can close the phone app. A sleeping Mac checks after it wakes. If more than a day has passed since the reset, continue manually. If the provider supplies neither a reset time nor confirmation, the task stays paused.

Riff asks the same agent once to check the results and continue. A second refusal requires another choice. Clear the checkbox or send a new message to cancel the wait. Progress questions and approval requests still need your answer.

### Share a conversation with another agent

Right-click a chat on Mac or long-press it on Android. Choose **Copy session ID**. Paste it into a message to another agent on the same Mac and ask the agent to read the conversation. Each chat has a distinct ID even when titles match.

Update Riff on the Mac that owns the chats. The `session_read` tool can read user and assistant messages for this turn only. It excludes tool activity and file contents. Share the ID only with an agent you trust with that text. Paste it again to grant access on a later turn. Group chats stay within the same group.

### Copy or delete a chat

On Mac or Android, choose a chat on the Mac that stores your sessions. Ask the agent to “bring my open Project chats from Orca into Riff” or “copy the Notes chat from Paseo”. If multiple sessions have the same title, specify the open tab or the project. Finish the current turn in the source app first. You need a matching agent profile on that Mac.

Riff makes a separate copy of the visible text (up to 20,000 messages and 16 MiB per chat). Attachments, tool logs and the other app’s progress records stay in the source. Importing the same session twice returns the existing copy. Nothing runs in the new chat until you send a message. Where supported, Riff branches from the original Codex or Claude session. Otherwise it uses the recent messages as context.

To remove a chat, right-click its name on Mac or press and hold it on Android. Choose **Delete chat**, check the Mac and chat name, then confirm. Stop any running agents and close the chat’s terminals first. This permanently deletes the chat, its progress and saved copies of results from Riff on the host. Paired devices update when they connect. Project files, independent branches and the original source chat stay intact.

### Dictation

Choose the microphone beside the composer or open Assistant. TinyASR transcribes English and Russian on the device on both Mac and Android. The models are included. Grant microphone access at first use. Read the live transcript while speaking. Riff sends your message after a pause by default. Tap the pencil to keep a draft, or cancel to restore the previous one. To review every message, select **Keep as a draft** in Voice control. In **Settings → Voice control**, choose the language or use dictation only to avoid triggering voice commands.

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
python3 test/limit_continue.py
python3 test/session_import.py
python3 test/chat_delete.py
python3 test/network.py
```

**Mac** · Use the Apple developer tools on Apple Silicon. Run `COVE_MAC_ONLY=1 bash scripts/mac.sh` for the desktop and server packages. Offline builds can set `COVE_TINYASR_DIR` to a directory with the [pinned helper and models](../scripts/tinyasr.py). The build checks their hashes and writes the app and archives to `out/`.

**Android** · Set `ANDROID_HOME` and install JDK 17, Android SDK Platform 36, Build Tools 36.0.0 and NDK 27.1.12297006. The script checks the hashes of ZXing, the TinyASR source archive and the models. It builds the standalone speech helper with the NDK. You can reuse the pinned source and models via `COVE_TINYASR_DIR`. A local development signature cannot replace the publisher’s APK.

```sh
rustup target add aarch64-linux-android
bash scripts/android.sh
adb install -r out/Riff-arm64.apk
```

For offline speech and notification tests on a test emulator, set `ANDROID_SERIAL` to its emulator ID and run `bash test/android-offline.sh` after installing the build. The test uses the Milena and Samantha voices on macOS. Run `python3 test/notifications.py target/debug/cove` after `cargo build` to test the encrypted notification feed with isolated hosts.

Install the browser engines with `npx playwright install chromium webkit`. Use `npm run test:ui`, `npm run test:live` and the platform suites `npm run test:mac` or `npm run test:android`. See [updates](updates.md) for signing and verification.
