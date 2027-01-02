// Render a GitHub archive, bilingual release notes and a portable page.
// Only the demo artwork and the explicit package metadata go into the page.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { strict as assert } from 'node:assert'
const read = (f) => readFileSync(f, 'utf8')
const url = 'https://github.com/kslive/riff'
const releases = JSON.parse(read('docs/release/versions.json'))
const compute = JSON.parse(read('docs/release/compute.json'))
const latest = releases[0]
const tag = (r) => r.tag || 'v' + r.version
const link = (r) => url + '/releases/tag/' + tag(r)
const asset = (r, name) => url + '/releases/download/' + tag(r) + '/' + name
const code = url + '/blob/' + tag(latest) + '/'
const ext = (lang) => (lang === 'ru' ? '.ru' : '')
const output = 'out/releases'
mkdirSync(output, { recursive: true })
const hash = (v) => createHash('sha256').update(v).digest('hex')
const data = (file, type) => 'data:' + type + ';base64,' + readFileSync(file).toString('base64')
const icon = data('docs/release/mark.png', 'image/png')
const packageNames = { mac: 'macOS', android: 'Android', server: 'Riff Server' }
const sizes = (p, l) =>
  (p.bytes / 1e6).toFixed(1).replace('.', l === 'ru' ? ',' : '.') + (l === 'ru' ? ' МБ' : ' MB')
const date = (r, l) =>
  new Date(r.date + 'T00:00:00Z').toLocaleDateString(l === 'ru' ? 'ru-RU' : 'en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
const archiveURL = (lang) => code + 'docs/releases' + ext(lang) + '.md'
const text = {
  en: {
    title: 'Riff releases',
    archive: 'Releases',
    install: 'Install',
    license: 'License',
    release: 'Release',
    prerelease: 'Preview',
    build: 'Build',
    headline: 'Coding agents in one workspace.',
    summary: 'Run tasks on your Mac. Follow progress, answer questions and review results on Android.',
    footprint:
      'Riff uses the system WebKit and Android WebView. Both downloads include offline speech recognition.',
    language: 'Language',
    size: 'Size',
    updates: 'Updates',
    prev: 'Previous screenshot',
    next: 'Next screenshot',
    primary: 'Download for Mac',
    secondary: 'Android APK',
    guide: 'User guide',
    all: 'All',
    checks: 'Checksums',
    offline: 'Offline release page',
    download: 'Download',
    access: 'Open source · MIT · Apple Silicon and ARM64',
    action: 'Copy SHA-256',
    copied: 'Copied',
    manualCopy: 'Select and copy this checksum',
    platforms: {
      mac: 'Apple Silicon · macOS 14+',
      android: 'Phone or tablet · ARM64 · Android 9+',
      server: 'Background host · Apple Silicon · macOS 14+',
    },
    tabs: ['Workspace', 'Assistant', 'Agents', 'Tabs', 'Tasks', 'Android'],
    captions: [
      'Run a command alongside your chat. Inspect the output and open a preview while the agent keeps working.',
      'Ask which tasks need your input. Use @ to send an instruction to an existing chat and follow its reply.',
      'Pick a model and reasoning effort. Ask Kimi and GLM to check different screens in parallel.',
      'Keep a test report, a recording, an HTML preview and a terminal in separate tabs inside the chat.',
      'Find the question blocking a build, answer it and return to the board to see what’s ready for review.',
      'Get an alert when an agent needs your input. Tap it to open the chat, inspect a report or reply from Android.',
    ],
    assistantTitle: 'What needs my input?',
    assistantIntro:
      'Ask Assistant by voice or text. It can look up a task by title, project or agent. A status question leaves running jobs alone.',
    assistantPrompt: '“Ask @Track export to save the tracks as WAV and attach the report.”',
    assistantResult:
      'The original chat keeps its agent and history. Open the assignment card to review the result or a permission request. Dictate offline in English or Russian on Mac or Android.',
    features: 'Features',
    tour: 'Explore Riff',
    open: 'Enlarge screenshot',
    close: 'Close',
    gallery: 'Screenshots',
    alt: [
      'A chat, a radio player preview, terminal test results and a Progress panel.',
      'Assistant showing two questions and a completed assignment on Mac and Android.',
      'Model and reasoning controls, two parallel agent checks and a question.',
      'Separate tabs for an HTML player preview, a report, a video and a terminal.',
      'The task board grouped by status.',
      'A chat list, a player and a pending question on Android.',
    ],
    slides: 'These screenshots show fictional projects in the English interface. Switch languages in Settings → Appearance → Language.',
    notes: {
      79: [
        'Return to your chat and send without a jump',
        [
          'When Android reopens Riff, it checks your saved connection first. If your Mac is offline, you can retry without scanning a new QR code.',
          'Each Mac appears with its chosen name and chats together. If you open another chat while a Mac is loading, Riff keeps your choice and your draft.',
          'Messages and the delivery indicator appear together. The message stays in place when the Mac confirms it. Transitions respect your reduced motion setting.',
        ],
      ],
      78: [
        'Answer several questions in Progress',
        [
          'An agent can ask several questions at once. Open Progress to see them and answer in any order. The badge counts open questions, including those from subagents.',
          'Each question keeps its own draft in the current window. Answering on another device closes just that question. Review past decisions under Answers. Permission requests still appear in chat.',
          'Update the app on your device and Riff or Riff Server on the Mac that runs the chat. Older servers support one open question at a time.',
        ],
      ],
      77: [
        'Reply to a specific message',
        [
          'Hover over one of your messages or an answer from the agent and click Reply. On Android you can also swipe left on the message.',
          'Check the quote above the draft. The agent receives the original message alongside your reply, even if it waits in the queue. Select the quote in the chat to jump back to the original.',
          'Update the app on your device and Riff or Riff Server on the Mac that runs the chat.',
        ],
      ],
      76: [
        'Send messages while subagents are busy',
        [
          'Start a new chat or continue an existing one even when all slots for subagents on the Mac are in use.',
          'Follow-ups in a running chat still use that chat’s queue. Riff checks available capacity when an agent requests another subagent.',
          'Update Riff or Riff Server on the Mac that runs the chat. The fix also applies to messages sent from Android.',
        ],
      ],
      75: [
        'Android notifications recover after a temporary interruption',
        [
          'If Android prevents the notification service from starting, Riff keeps your choice and tries again the next time you open the app. If you turned notifications off, they stay off.',
          'Open Settings → Agent notifications. Tap On to restore a dismissed connection indicator, then Send a test notification to check the results channel. Riff lists any categories disabled in Android settings.',
          'Update the Mac running the agent as well. Riff now sends the main reply even when its automatic checklist stays open. Subagents stay quiet.',
        ],
      ],
      74: [
        'Custom skills for any agent on this Mac',
        [
          'Ask an agent to turn a routine into a skill. Review the draft in the chat, then save it for one folder or all chats on the Mac running the agent.',
          'Type /skill to choose an instruction or let Riff suggest one from its description. Edit, disable or delete it in Settings → Skills. Existing chats pick up changes on the next turn.',
          'Update the Mac running Riff or Riff Server and the client you use to review drafts. Each Mac keeps its own catalog. Skills leave agent permissions unchanged.',
        ],
      ],
      73: [
        'Kimi keeps the selected access mode during background work',
        [
          'With Kimi Code 2.11.0, Full access now stays in effect through the last background reply. Riff no longer switches to Ask while Kimi is still working.',
          'Each queued message keeps its own access mode. Profile restrictions and explicit approval requests still apply.',
          'Update Riff or Riff Server on the Mac that runs Kimi. Updating Android alone leaves the Mac unchanged.',
        ],
      ],
      72: [
        'Kimi background replies and longer messages',
        [
          'With Kimi Code 2.11.0, a background command can finish after the first reply. Riff now shows the follow-up in the same chat without waiting for another message.',
          'If Kimi says it is busy before accepting a message, Riff waits and tries again. If delivery is uncertain, Riff shows the problem and leaves the decision to you.',
          'You can send or edit up to 128 KiB of UTF-8 text in a message. For longer text, attach a file.',
          'Update Riff or Riff Server on the Mac that runs Kimi. Updating the Android client alone leaves the Mac unchanged.',
        ],
      ],
      71: [
        'Faster chat and Progress replies, stable scrolling and subagent access',
        [
          'Sent text stays readable. As soon as the Mac confirms a message or an answer in Progress, you can move on while the chat list refreshes. Android reserves capacity for these actions even during downloads.',
          'A background command appears as a floating button. Starting or finishing a command keeps your reading position and the message field in place.',
          'New Riff subagents in the same project inherit the main agent’s access mode across profiles, including full access. A profile that cannot use that mode asks for permission. Model and speed settings stay specific to each profile.',
          'Update the device you chat on and the Mac running the agent. Check the main agent’s access mode before delegating.',
        ],
      ],
      70: [
        'Stable interface scale on Android',
        [
          'Pinching with two fingers keeps the chat, toolbar and message field at their normal size, even after you rotate the phone.',
          'You can still enlarge a photo in the viewer or change the chat text size in Settings.',
          'Install the Android update over your current version. The Mac app includes the same signed APK for paired phones.',
        ],
      ],
      69: [
        'Expandable summaries and stable subagent lists',
        [
          'Open Thinking to read the summary shared by the provider. The text stays open as new messages arrive. A completed step with no summary leaves no timer in the chat.',
          'Chat separates active subagents from recent ones. The list keeps your place as helpers start or stop. Claude Code reports built-in helpers even when a session resumes without the original start event.',
          'Progress and Tasks show a loading view on the first frame. If a panel stalls, you can retry it. Activity shows the agent’s notes and excludes automatic command and tool receipts, including in history.',
          'Update the Mac running the agent and the device you use to read the chat. Older entries that stored only a duration cannot recover the summary. As in build 68, expanded commands can include credentials. Check them before sharing.',
        ],
      ],
      68: [
        'Built-in skills, subagents and file cards',
        [
          'The Mac running your task provides 24 built-in skills. New and existing chats can use instructions for the current phase without any setup.',
          'Progress shows host operations and when they were last confirmed. If an agent skips planning, Riff can start a provisional plan from observed work. The agent still needs to verify the result.',
          'Chat lists active and recent subagents. A thinking indicator appears when the provider reports that phase. Expand a public summary if one is available. Sent archives and documents appear as file cards.',
          'Expanded details show the original text and output of new commands across all profiles, including any keys or passwords they contain. Check before sharing a screenshot or copying output. Previously masked text cannot be recovered.',
        ],
      ],
      67: [
        'Keep your place when resizing a Mac chat',
        [
          'Riff resizes the conversation and restores its scroll position together. This addresses an empty chat area after widening a window, including when the sidebar shows only icons.',
          'If you are following a live reply, its latest text stays in view. If you scroll back, Riff keeps the passage or table row you were reading in view while new text arrives.',
          'Dragging a side panel reflows the visible messages without rebuilding the conversation history on every frame. Update the Mac where you read the chat.',
        ],
      ],
      66: [
        'Read full answers and keep the Assistant ring moving',
        [
          'Progress shows the complete text of each option before you send it. Long choices, recommendations and saved answers wrap in narrow panels. Quick replies grow with the text.',
          'The Assistant ring keeps moving while you read, including when you collapse the sidebar to icons. It pauses in background windows and respects reduced motion and the setting to turn animations off.',
          'This update includes the subagent counts by model, photo previews, large HTML reports and compact Codex file citations from 0.1.54. You can update directly from an earlier version.',
        ],
      ],
      65: [
        'Subagents by model, photos in chat and large HTML reports',
        [
          'Open Subagents to see the total working or waiting for you. Riff child sessions and built-in helpers have separate counts by model. The list includes helpers that Codex or Claude Code reports inside a child session. A Session label identifies the parent model when the helper’s model is unknown.',
          'Preview new photos in drafts, queued messages and sent messages. Open a picture to zoom or browse the other images. Update the Mac running the chat and your viewing device to see saved previews. Older messages keep their file names.',
          'Large HTML reports with embedded images open as scrollable pages in Results. Switch to source to read the markup in chunks. Scripts stay disabled.',
          'Codex file citations show the file name. When exactly one result in the chat has that name, select it to open the saved copy.',
        ],
      ],
      64: [
        'Find unread replies in Tasks',
        [
          'Chats with a green dot stay in Review until you open the chat and see the latest reply. You can browse the board and inspect a card without marking the reply as read.',
          'Reading a reply on one paired device clears the dot and moves the card to Done on the others. If you lose your connection, Riff syncs when you reconnect. A delayed read never clears a newer reply.',
          'Update the devices you use, the primary Mac and the Mac running the chat. Open any replies you read before the update once more to clear their dots on other devices.',
        ],
      ],
      62: [
        'Scroll through long HTML reports in Riff',
        [
          'On Mac, the mouse wheel and trackpad now scroll the full HTML report inside its tab. You can keep Progress open alongside it.',
          'We fixed how Riff covers the preview during loading. The report stays isolated, and its scripts remain disabled.',
          'This release includes the Progress estimates and Claude Code improvements from 0.1.51. For the scrolling fix, update the client that displays the report.',
        ],
      ],
      61: [
        'Keep chats running when the Mac changes IP address',
        [
          'When your router assigns a new address to the selected Wi-Fi or Ethernet interface, local tasks keep running. Paired devices can reconnect without pairing again. Create a fresh QR code if an invitation was open during the change.',
          'On Mac and Android, you can let Riff resume a paused chat once the provider confirms a quota reset. Choose this for one pause or for future pauses across all agents on that Mac.',
          'Claude Code displays the available model versions and account limits. Sending a follow-up during a reply preserves the session, and Riff keeps listening for background results.',
          'Copy a Riff session ID from the chat menu to let another agent on the same Mac read the conversation. A dot beside a finished chat marks a result you haven’t viewed yet.',
          'Progress shows time to finish and total work separately when steps overlap. Estimates stay visible in long plans. Claude Code gets a reminder to check the plan during long stretches of tool use. A plan now holds up to 256 steps.',
          'Shift+Enter sends multiline messages without moving the draft. Notifications focus on the main chat. You can turn on short summaries.',
          'Update Riff Server on additional Macs for the agent, networking and build scheduling fixes. Custom Python launchers for OMP now use the local omp-imports.json file.',
        ],
      ],
      51: [
        'The message box follows the Android keyboard',
        [
          'On Android 11 and later, the message box moves with the keyboard as it opens and closes. The chat header stays in place.',
          'If you’re reading earlier messages, you keep your place. If you’re at the bottom, the latest message stays in view.',
          'In landscape, the message box leaves room for the Send button even with a multiline draft. Update the Android app to get the fix.',
        ],
      ],
      49: [
        'Mac updates and chat spacing',
        [
          'When a signed update is already installed on the Mac, Riff offers Restart. It verifies the installed files and checks whether the local host is busy before closing.',
          'If an older version keeps offering the same update, save your drafts, finish local work, quit with ⌘Q and reopen Riff from Applications.',
          'On Mac, the latest message or the working indicator stays close to the message box, even in a short conversation. Background commands take up space only when their button is visible.',
        ],
      ],
      48: [
        'Progress in long conversations',
        [
          'Long conversations now keep their earlier activity in a separate archive. A full history in one chat no longer blocks step updates, revised estimates or new files in other chats.',
          'On Mac and Android, Progress shows current steps while earlier activity loads. Saved answers, file numbers and time spent on parallel steps stay in place.',
          'Update the Mac running the chat or its Riff Server. Existing plans are handled automatically. If an older version rejected a report, ask the agent to verify the result and submit the missing change again.',
        ],
      ],
      47: [
        'A steadier background command indicator',
        [
          'On Mac and Android, quick agent commands stay in the activity log without moving the conversation.',
          'Commands appear above the message box after running for at least 1.5 seconds. Short commands no longer make the count jump while a longer job is running.',
          'A delayed chat update or a single missed terminal check no longer hides a running command.',
        ],
      ],
      46: [
        'Share work from any connected Mac and see dictation as you speak',
        [
          'Open a project chat on any connected Mac and ask Compute to run a build or test on idle Macs. Keep the primary Mac online to relay the request. Helpers still require permission and a compatible project for builds.',
          'A single chat can use more than three subagents. Riff checks available slots across all chats on that Mac before each launch.',
          'On Mac and Android, follow the live transcript and pause to send. Tap the pencil to keep a draft or the cross to cancel. Choose Keep as a draft in Voice control to turn off automatic sending.',
          'On small screens, the input stays close to the working indicator when there are no background commands.',
          'Update the Mac app, Riff Server and Android client to 0.1.36 to use these features together.',
        ],
      ],
      45: [
        'Folders remember their state across devices',
        [
          'Expand or collapse a sidebar folder on your Mac or Android device. Riff syncs that choice automatically and keeps it after you reopen the app.',
          'Nested folders and project groups remember their own state. Searching, renaming a folder or moving a chat leaves your choices intact.',
          'If the connection drops, Riff saves your change locally. On reconnect, a newer choice already saved on another device takes priority.',
          'Update the Mac app, Riff Server and Android client to 0.1.35 for two-way sync.',
        ],
      ],
      44: [
        'See active chats in collapsed folders and share project builds',
        [
          'Collapsed folders and Mac groups show running chats and pending replies. Counts include nested folders and group workers by chat.',
          'Ask Compute to run a site build, an Android task, an iOS Simulator test or a project tool on idle Macs. Riff chooses helpers with a matching trusted checkout and enough resources.',
          'Add a project under ⌘I and review its riff.compute.json tasks. Dependency setup requires separate permission. Existing processes stay on their original Mac.',
          'Open Compute → Storage to review temporary files, outputs, caches and tools per Mac. Riff keeps modified outputs and blocks cleanup during a job.',
          'Update the Mac app, Riff Server and Android client to use the new controls together.',
        ],
      ],
      43: [
        'Revise estimates while work continues',
        [
          'Agents estimate each step in Progress and can revise the current plan without losing completed steps, answers or files. If an estimate is missing or has run out, the panel flags it for review.',
          'Independent steps can run together while a question is open. Progress counts overlapping time once and shows the remaining workload separately.',
          'A newly saved profile is available in open chats. Subagents using the same profile and project inherit the active model, reasoning effort, speed and permitted access.',
          'The Codex picker shows the speeds available for the selected account and model, including Ultrafast where supported. Speed and reasoning effort are separate settings.',
          'Update the Mac app, each Riff Server and the Android app to use these changes across devices.',
        ],
      ],
      42: compute.en,
      41: [
        'Use two Codex accounts on the same Mac',
        [
          'Open Settings → Agents → Add Codex account. Name the second account and sign in with ChatGPT on each Mac where you want to use it.',
          'Choose an account for a new chat or the Assistant. Account numbers distinguish conversations even when both use the same model. Existing chats keep their original login.',
          'Usage shows separate five-hour and weekly limits when Codex supplies them. Pin either window for each account. Riff refreshes limits and models after sign-in.',
        ],
      ],
      40: [
        'Retry a subagent without sending another message',
        [
          'A chat can run three subagents at once. Each one frees its place when it finishes, fails to start or stops. The coordinator can use that place again in the same request.',
          'The coordinator can check which subagents are still running and how many places are available. Opening a terminal alone does not confirm that an agent has started.',
          'Update the Mac that runs the chat. Linked devices use its new behavior immediately.',
        ],
      ],
      39: [
        'Send up to 100 MB of attachments per message',
        [
          'Attach one large file or up to six files totalling 100 MB on Mac and Android. Riff sends large files in chunks and gives the agent access to the completed files on the Mac that runs the chat.',
          'Track the transfer in the message field. Cancel or retry a failed upload without losing your draft.',
          'For large attachments, update the client, the primary Mac and the Mac running the chat.',
        ],
      ],
      38: [
        'Photo previews and more control over agent permissions',
        [
          'Use + on Mac or Android to attach up to six files. Photos appear in the draft as they load. Riff resizes large images on the device and keeps attachments in the right chat if you switch away.',
          'Kimi now offers Ask, Auto-review and Full access. OMP profiles, including GLM and DeepSeek, offer Ask and Full access. New Kimi and OMP chats start in Ask. The host must allow terminal access for Full access to be available.',
          'Open a chat at the latest reply with the message field ready for typing. Long plans fit in the Progress panel. On macOS you can enable local alerts for activity on linked Macs.',
          'Agents can check Myness permissions on the Mac that owns a chat. View an active iOS simulator without granting access to the entire screen.',
          'Update the app and each linked Riff Server to get the new permission choices. Wait for active requests to finish before restarting a server.',
        ],
      ],
      30: [
        'See new versions right in Riff',
        [
          'A small banner on Mac and Android shows the new version and lets you start the update. Watch the download progress without leaving your chat.',
          'Close the banner to hide it until the next version. You can still update in Settings at any time.',
        ],
      ],
      29: [
        'Open chats on another Mac without a blank screen',
        [
          'While a chat opens, Riff shows the selected Mac and a short excerpt of the last reply when available. You can retry a failed request without losing your draft.',
          'On Mac and Android, recent messages appear first. Older messages load in the background without moving your place in the conversation.',
        ],
      ],
      28: [
        'Keep sidebar readings together as you resize',
        [
          'Pinned limits and plugin readings share the same rows on Mac and Android. The last reading stays with a neighbor when space allows.',
          'Riff fits the numbers and units first, then uses spare room for the bars. Widening the sidebar keeps readings on the same line until more can fit.',
        ],
      ],
      27: [
        'Import and delete chats on Mac and Android',
        [
          'Ask an agent on the Mac that holds your Orca or Paseo chats to bring them into Riff. It copies visible messages and leaves the originals in place. A repeat request finds the existing copy.',
          'Right-click a chat on Mac or press and hold it on Android, then choose Delete chat. Confirm the chat and Mac to remove its history, progress and saved result copies from Riff across devices. Project files stay in place.',
          'Riff keeps pinned accounts from the same provider together when space allows. Limits and plugin readings use consistent gaps on narrow sidebars.',
          'The Mac app refreshes less often in the background. Decorative animations pause during idle time. Agents keep working.',
          'Update Riff on the connected Macs and your phone. Agents track tasks in the Riff Progress panel even when importing from another app.',
        ],
      ],
      26: [
        'See what needs your attention on Android',
        [
          'See which Mac and chat need attention, the type of permission requested and how far a task has progressed. The quiet notification counts online Macs, active chats and pending requests.',
          'Open Settings → Agent notifications → Content to turn on reply and question previews. Status only remains the default. Tap a notification to open the matching chat.',
          'When another client is using a Codex chat, Riff waits up to three minutes for it to become available. You can cancel while waiting. The message and its attachments are submitted only once.',
          'Pinned limits and plugin readings share the same rows. Availability stays a count such as 2/5 in both display modes. Browser completion markers stay out of chat history.',
          'Update the main Mac, linked servers and Android for all notification details. Older servers continue to send status updates.',
        ],
      ],
      25: [
        'Pin plugin readings in the sidebar',
        [
          'Open Usage → Plugin metrics to choose individual readings. Each Mac remembers your selection across paired devices. Existing quota pins stay in place.',
          'Plugins can publish numbers or point to fields in their saved state. Agents can add readings to an installed panel without rebuilding Riff.',
          'Update Riff on the viewing device and on the Mac that owns the plugin. If the Mac runs Riff Server, update the server package there.',
        ],
      ],
      24: [
        'Browse folders without losing the connection',
        [
          'Riff opens one folder at a time. A slow volume can time out while other devices keep using the same Mac.',
          'An update check returns promptly when the host is busy. Active agents and terminals keep running.',
          'Update Riff on the Mac that runs your chats. For a standalone host, install the new Riff Server package. Existing pairings stay in place.',
        ],
      ],
      23: [
        'Model settings follow the chat',
        [
          'Choose a model, reasoning level or Fast mode. Other devices see the change before you send a message, including in Assistant.',
          'A reconnect keeps the latest saved selection. Running and queued messages keep the settings you sent them with.',
          'Expand Agent actions as commands arrive to inspect each command and its output.',
          'Update the host and both clients to 0.1.13 for two-way sync.',
        ],
      ],
      22: [
        'Agent notifications and offline dictation on Android',
        [
          'Update the main Mac first, then Android. Open Settings → Agent notifications on the phone and allow notifications. Keep Riff running on the main Mac.',
          'Get a notification when an agent finishes, stops, needs permission or asks a question. Tap it to open the right chat on the right Mac. Open the Android channel settings to silence results while keeping questions audible.',
          'Dictate in English or Russian on your phone. The APK includes TinyASR and its models. Audio stays on the device.',
          'Update standalone Riff Server installations after active jobs finish for full status support.',
        ],
      ],
      21: [
        'Reliable reconnection and reasoning levels',
        [
          'If a Mac stops responding, Riff keeps the current chat in view and reloads its state on reconnect. A network retry never sends a message or command twice.',
          'Codex has more time to start tools when resuming a chat. You can cancel while it loads. Git branch checks run in the background.',
          'On Android, pick a reasoning level by name. Chat and Assistant use the levels reported by the selected model. A temporary change in the model list no longer silently lowers your choice.',
          'Update the main Mac before Android. If you run Riff Server separately, install its matching package after active jobs finish.',
        ],
      ],
      20: [
        'QR invitations, updates and language settings',
        [
          'Open a QR invitation on a running Mac. A short reply from the local server no longer leaves the invitation waiting or blocks the next app update.',
          'If a QR request is stuck in 0.1.9, save drafts, let tasks finish, quit with ⌘Q and reopen Riff. Install this update before requesting another code.',
          'Riff follows your device language. Choose English or Russian in Settings → Appearance → Language on Mac or Android. Chats, file names and agent replies stay as written.',
        ],
      ],
      19: [
        'Open source and automatic updates',
        [
          'Riff is now available under MIT. Build the Mac and Android apps from source and try the demo without connecting an account.',
          'The Mac can check public releases without GitHub CLI or a login. Riff verifies signed Mac and Android packages separately.',
          'Explore Assistant, reasoning levels, parallel agents and result tabs in six illustrated walkthroughs in English and Russian.',
        ],
      ],
      18: [
        'Chat history, message queue and Android',
        [
          'Pick up a chat on Android. Open a file from Progress or answer a question from the agent while a build runs.',
          'Open the full conversation at once. Command details load as you expand them. Tool activity no longer splits words in a reply.',
          'Use Enter to queue a message while the agent is busy. Press ⌘Enter to send the first queued message now, or the current draft if the queue is empty.',
          'Riff checks signed builds for Mac and Android separately. A Mac-only release no longer hides the latest Android package.',
        ],
      ],
      14: [
        'Background server for Mac',
        [
          'Run the full app on one Mac and install just the server on the others. Open files from Progress in separate tabs next to the conversation.',
          'Discover agent profiles and MCP tools on each Mac. Keep the computer awake while a job is running.',
        ],
      ],
      5: [
        'First paired preview',
        [
          'Connect a Mac to Android, review tasks, open terminals and inspect shared results.',
          'This archive uses the original package names. For a new installation, use the latest release.',
        ],
      ],
    },
    setup: [
      [
        'macOS',
        'Unzip Riff, move it to Applications and open it. Press ⌘I to choose a project. Click + to start a chat. The app is locally signed and has no Apple notarization.',
      ],
      [
        'Android',
        'Install the APK and scan the invitation QR code from ⌘I on your Mac. To keep your connections, install updates over the existing app.',
      ],
      [
        'Optional server',
        'Extract the server ZIP on the other Mac. Run the command below as the signed-in user, then press ⌘N on the main Mac.',
      ],
    ],
    update:
      'Check for updates in Settings → Management → Riff. The Mac can fetch public releases without a login or import signed packages from a folder. Android downloads from that Mac and asks before installing. The server updates separately.',
    trust:
      'Pair only devices you trust. New chats use full access where supported. Choose Ask in the shield menu before sending a message if you want to review actions.',
    rights: 'MIT License.',
    third: 'Third-party notices',
    terms: 'Riff license',
    learn: 'Update guide',
    package: 'Package',
    current: 'Latest',
  },
  ru: {
    title: 'Релизы Riff',
    archive: 'Релизы',
    install: 'Установка',
    license: 'Лицензия',
    release: 'Релиз',
    prerelease: 'Превью',
    build: 'Сборка',
    headline: 'Агенты для разработки в одном окне.',
    summary: 'Запускай задачи на Mac. Следи за ходом работы, отвечай на вопросы и проверяй результат на Android.',
    footprint:
      'Riff использует системные WebKit и Android WebView. В обеих сборках есть офлайн-диктовка.',
    language: 'Язык',
    size: 'Размер',
    updates: 'Обновления',
    prev: 'Предыдущее изображение',
    next: 'Следующее изображение',
    primary: 'Скачать для Mac',
    secondary: 'APK для Android',
    guide: 'Руководство',
    all: 'Все',
    checks: 'Контрольные суммы',
    offline: 'Страница релизов для скачивания',
    download: 'Скачать',
    access: 'Открытый код · MIT · Apple Silicon и ARM64',
    action: 'Скопировать SHA-256',
    copied: 'Скопировано',
    manualCopy: 'Выдели и скопируй контрольную сумму',
    platforms: {
      mac: 'Apple Silicon · macOS 14+',
      android: 'Телефон или планшет · ARM64 · Android 9+',
      server: 'Фоновый сервер · Apple Silicon · macOS 14+',
    },
    tabs: ['Обзор', 'Ассистент', 'Агенты', 'Вкладки', 'Задачи', 'Android'],
    captions: [
      'Запусти команду рядом с чатом. Пока агент работает, можно изучить вывод и открыть макет.',
      'Спроси, где нужен твой ответ. Укажи через @, в какой чат передать задание, и следи за результатом.',
      'Выбери модель и глубину рассуждения. Поручи Kimi и GLM параллельно проверить разные экраны.',
      'Переключайся между отчётом, записью экрана, HTML-макетом и терминалом во вкладках чата.',
      'Найди вопрос, который задерживает сборку, ответь и вернись на доску за готовыми результатами.',
      'Если агенту нужен ответ, на Android придёт уведомление. Нажми на него, чтобы открыть чат, проверить отчёт и ответить.',
    ],
    assistantTitle: 'Где нужен мой ответ?',
    assistantIntro:
      'Спроси Ассистента голосом или текстом. Он найдёт задачу по названию, проекту или агенту. Запрос о статусе не запускает работу заново.',
    assistantPrompt: '«Попроси @Экспорт дорожек сохранить звук в WAV и приложить отчёт».',
    assistantResult:
      'В исходном чате сохраняются агент и история. Открой карточку поручения, чтобы проверить результат или запрос прав. На Mac и Android можно диктовать по-русски и по-английски без интернета.',
    features: 'Возможности',
    tour: 'Знакомство с Riff',
    open: 'Увеличить изображение',
    close: 'Закрыть',
    gallery: 'Иллюстрации',
    alt: [
      'Чат, макет плеера, результаты тестов в терминале и панель прогресса.',
      'Ассистент показывает два вопроса и результат поручения на Маке и Android.',
      'Выбор модели и глубины рассуждения, две параллельные проверки и вопрос агента.',
      'Отдельные вкладки для HTML-макета, отчёта, видео и терминала.',
      'Доска задач с группировкой по статусу.',
      'Список чатов, плеер и вопрос агента на Android.',
    ],
    slides: 'На снимках показаны вымышленные проекты в русском интерфейсе. Сменить язык можно в разделе «Настройки → Оформление → Язык».',
    notes: {
      79: [
        'Возврат в чат и отправка без скачков',
        [
          'После перезапуска на Android Riff сначала проверяет сохранённое подключение. Если Мак недоступен, можно повторить попытку без нового QR-кода.',
          'Выбранное имя Мака появляется вместе с его чатами. Если за время загрузки ты открыл другой чат, Riff оставит его на экране и сохранит черновик.',
          'При отправке сообщение и индикатор появляются вместе. Когда Мак подтверждает отправку, текст остаётся на месте. Переходы учитывают настройку уменьшения движения.',
        ],
      ],
      78: [
        'Несколько вопросов в «Прогрессе»',
        [
          'Агент может задать сразу несколько вопросов. Открой «Прогресс» и отвечай в любом порядке. Счётчик на значке учитывает и вопросы субагентов.',
          'У каждого вопроса свой черновик в текущем окне. Ответ с другого устройства закрывает только выбранный вопрос. История решений хранится во вкладке «Ответы». Запросы разрешений по-прежнему появляются в чате.',
          'Обнови приложение на своём устройстве и Riff или Riff Server на Маке, где работает чат. Старый сервер позволяет держать открытым только один вопрос.',
        ],
      ],
      77: [
        'Ответ на конкретное сообщение',
        [
          'Наведи курсор на своё сообщение или реплику агента и нажми стрелку «Ответить». На Android можно также смахнуть сообщение влево.',
          'Над черновиком появится цитата. Агент получит исходный текст вместе с ответом, даже если он попадёт в очередь. Нажми на цитату в чате, чтобы вернуться к оригиналу.',
          'Обнови приложение на своём устройстве и Riff или Riff Server на Маке, где работает чат.',
        ],
      ],
      76: [
        'Отправка сообщений при полной загрузке субагентов',
        [
          'Теперь можно начать новый чат или продолжить существующий, даже если на Маке заняты все места для субагентов.',
          'Если агент уже отвечает, следующее сообщение по-прежнему попадает в очередь этого чата. При запуске нового субагента Riff проверяет нагрузку на Мак.',
          'Обнови Riff или Riff Server на Маке, где работает чат. Исправление действует и для сообщений с Android.',
        ],
      ],
      75: [
        'Восстановление уведомлений на Android',
        [
          'Если Android временно запрещает запуск службы уведомлений, Riff сохраняет настройку и повторяет попытку при следующем открытии приложения. Если ты сам выключил уведомления, они останутся выключенными.',
          'Открой «Настройки → Уведомления агентов». Нажми «Включено», чтобы вернуть смахнутое уведомление о связи, затем «Отправить пробное уведомление», чтобы проверить показ результатов. Riff подскажет, какие категории отключены в Android.',
          'Обнови также Riff или Riff Server на Маке с агентом. Теперь уведомление об ответе основного агента приходит, даже если Riff оставил открытым автоматически созданный план. Субагенты по-прежнему не присылают отдельных уведомлений.',
        ],
      ],
      74: [
        'Свои скиллы для любого агента на Маке',
        [
          'Попроси агента оформить твои правила в виде скилла. Проверь черновик в чате и сохрани для одной папки или всех чатов на Маке, где работает агент.',
          'Введи /skill для выбора вручную или доверь Riff подбор по описанию. Изменить, выключить или удалить скилл можно в «Настройки → Скиллы». Открытые чаты подхватят изменения со следующего хода.',
          'Обнови Riff или Riff Server на Маке с агентом и приложение, где проверяешь черновики. У каждого Мака свой каталог. Права агентов остаются прежними.',
        ],
      ],
      73: [
        'Kimi сохраняет выбранный режим доступа в фоне',
        [
          'В Kimi Code 2.11.0 «Полный доступ» теперь действует до последнего фонового ответа. Riff больше не переключает Kimi в режим «Спрашивать» посреди работы.',
          'У каждого сообщения в очереди остаётся свой режим. Ограничения профиля и отдельные запросы подтверждения сохраняются.',
          'Обнови Riff или Riff Server на том Маке, где работает Kimi. Одного обновления Android для этого исправления недостаточно.',
        ],
      ],
      72: [
        'Фоновые ответы Kimi и длинные сообщения',
        [
          'В Kimi Code 2.11.0 фоновая команда может закончиться после первого ответа. Теперь продолжение появляется в том же чате, даже если ты больше ничего не пишешь.',
          'Если Kimi сообщил, что занят и не принял сообщение, Riff подождёт и повторит отправку. Если неизвестно, дошло ли сообщение, Riff покажет ошибку и оставит решение за тобой.',
          'В сообщениях и при правке очереди можно использовать до 128 КиБ текста в UTF-8. Более длинный текст можно прикрепить файлом.',
          'Обнови Riff или Riff Server на том Маке, где работает Kimi. Обновление Android само по себе не меняет версию на Маке.',
        ],
      ],
      71: [
        'Быстрая отправка в чате и «Прогрессе», плавная прокрутка и права субагентов',
        [
          'Текст сообщения больше не сереет. Сразу после подтверждения с Мака можно писать дальше. Ответ в «Прогрессе» тоже виден сразу, пока обновляется список чатов. На Android для отправки выделены отдельные потоки.',
          'Кнопка фоновой команды появляется поверх чата. При запуске и завершении команды переписка и поле ввода остаются на месте.',
          'Новые субагенты Riff в том же проекте наследуют режим доступа главного агента, в том числе полный доступ, даже с другим профилем. Если профиль не поддерживает этот режим, он запросит разрешение. Модель и скорость у каждого профиля свои.',
          'Обнови устройство, на котором читаешь чат, и Мак, на котором работает агент. Перед делегированием проверь режим доступа главного агента.',
        ],
      ],
      70: [
        'Масштаб интерфейса на Android',
        [
          'При сведении и разведении пальцев чат, кнопки и поле ввода сохраняют обычный размер. Это работает и после поворота телефона.',
          'Фотографии по-прежнему можно увеличивать в просмотрщике, а размер текста в чате менять в настройках.',
          'Установи обновление Android поверх текущей версии. Приложение для Мака содержит тот же подписанный APK для подключённых телефонов.',
        ],
      ],
      69: [
        'Раскрываемые сводки и прокрутка списка субагентов',
        [
          'Нажми «Размышление», чтобы прочитать сводку от модели. Текст остаётся открытым, пока приходят новые сообщения. Если сводки нет, после завершения этапа в чате не остаётся пустого таймера.',
          'В чате видно, кто из субагентов работает и кто уже закончил. Список сохраняет место при обновлении. Riff учитывает встроенных помощников Claude Code и при возобновлении чата без исходного события запуска.',
          'В «Прогрессе» и «Задачах» сразу виден экран загрузки. Если панель не открылась, можно повторить попытку. В «Активности» остались заметки агента. Служебные записи команд и инструментов исключены и в истории.',
          'Обнови Мак с агентом и устройство, на котором читаешь чат. Если раньше сохранилось только время, текст сводки восстановить нельзя. Как и в сборке 68, в раскрытых командах могут быть ключи и пароли. Проверь их перед отправкой снимка экрана.',
        ],
      ],
      68: [
        'Встроенные навыки, субагенты и карточки файлов',
        [
          'В Riff встроены 24 навыка. На Маке, где идёт работа, агент получает инструкции для текущего этапа. Они доступны и в существующих чатах после обновления, без ручной настройки.',
          '«Прогресс» показывает операции хоста и время последнего подтверждения. Если агент пропустил создание плана, Riff соберёт предварительный план из наблюдаемых действий. Проверку результата агент отмечает отдельно.',
          'В чате видны работающие и недавние субагенты. Если провайдер сообщает о размышлении, Riff показывает этот этап. При наличии публичной сводки её можно раскрыть. Отправленные документы и архивы получили отдельные карточки.',
          'В деталях новых команд видны исходный текст и вывод для всех профилей. Ключи и пароли в этом выводе тоже видны. Проверь содержимое перед копированием и отправкой снимка экрана. Ранее скрытые данные не восстанавливаются.',
        ],
      ],
      67: [
        'Чат на Маке сохраняет место чтения при изменении размера окна',
        [
          'После растягивания окна переписка могла исчезнуть с экрана, в том числе при свёрнутой боковой панели. Теперь Riff переносит строки и восстанавливает прокрутку в одном кадре.',
          'Если ты следишь за ответом агента, его конец остаётся на экране. При чтении выше по переписке Riff сохраняет место в абзаце или строку таблицы, пока поступает новый текст.',
          'При перетягивании границы боковой панели Riff сохраняет сообщения на экране и пропускает повторный разбор истории. Обнови Мак, на котором читаешь чат.',
        ],
      ],
      66: [
        'Полные ответы в «Прогрессе» и анимация «Ассистента»',
        [
          'В «Прогрессе» можно прочитать каждый вариант целиком до отправки. В узкой панели длинные варианты, рекомендации и сохранённые ответы переносятся на новые строки. Кнопки быстрых ответов растут по высоте вместе с текстом.',
          'Кольцо «Ассистента» продолжает вращаться при чтении, в том числе когда боковая панель свёрнута до значков. В фоновом окне анимация приостанавливается. Настройки уменьшения движения и отключения анимации сохраняются.',
          'В обновление вошли и изменения 0.1.54 — счётчики субагентов по моделям, просмотр фото в чате, большие HTML-отчёты и короткие ссылки Codex на файлы. С более ранней версии можно обновиться сразу.',
        ],
      ],
      65: [
        'Субагенты по моделям, фото в чате и большие HTML-отчёты',
        [
          'В меню «Субагенты» видно, сколько помощников работает или ждёт ответа. У дочерних сессий Riff и встроенных помощников свои счётчики по моделям. В список входят и помощники, о которых Codex или Claude Code сообщили из дочерней сессии. Если модель помощника неизвестна, пометка «Сессия» указывает на модель родителя.',
          'Новые фото видны в черновике, очереди и переписке. Нажми на снимок, чтобы увеличить его или пролистать другие фото. Для сохранённых миниатюр обнови Мак с чатом и устройство, с которого читаешь переписку. В старых сообщениях останутся имена файлов.',
          'Большие HTML-отчёты со встроенными картинками открываются в «Результатах» как страницы с прокруткой. Исходный код можно смотреть по частям. Скрипты остаются отключены.',
          'В ссылках Codex на файлы видно только имя. Если в чате есть ровно один результат с таким именем, по нажатию откроется сохранённая копия.',
        ],
      ],
      64: [
        'Непрочитанные ответы в «Задачах»',
        [
          'Чаты с зелёной точкой остаются в колонке «Проверить», пока ты не откроешь чат и не увидишь последний ответ. Просмотр доски и карточки не снимает отметку.',
          'Когда ты читаешь ответ на одном устройстве, на остальных исчезает точка и карточка переходит в «Готово». После обрыва связи Riff синхронизирует отметки при следующем подключении. Запоздалая отметка не скроет новый ответ.',
          'Обнови свои устройства, основной Мак и Мак с чатом. Если на другом устройстве осталась точка у ответа, прочитанного до обновления, открой этот ответ ещё раз.',
        ],
      ],
      62: [
        'Прокрутка длинных HTML-отчётов во вкладке Riff',
        [
          'На Маке длинный HTML-отчёт можно прокрутить до конца колёсиком мыши или трекпадом. Панель «Прогресс» можно оставить открытой рядом.',
          'Исправили показ страницы во время загрузки. Отчёт по-прежнему открывается изолированно, выполнение скриптов отключено.',
          'В выпуск вошли оценки времени в «Прогрессе» и улучшения Claude Code из 0.1.51. Для исправления прокрутки достаточно обновить клиент, в котором открыт отчёт.',
        ],
      ],
      61: [
        'Чаты продолжают работать при смене IP на Маке',
        [
          'Если роутер выдаст новый адрес выбранному подключению Wi-Fi или Ethernet, локальные задачи продолжат работу. Устройства сохранят привязку. Если в момент смены адреса был открыт QR-код, создай новый.',
          'На Маке и Android можно разрешить Riff продолжить чат после подтверждённого сброса лимита. Выбери эту опцию для одной паузы или для всех следующих пауз у агентов на этом Маке.',
          'Riff показывает доступные версии моделей и лимиты аккаунта Claude Code. Если отправить уточнение во время ответа, сессия сохраняется. Riff продолжает принимать результаты фоновых задач.',
          'Скопируй ID сессии из меню чата, чтобы другой агент на том же Маке мог прочитать разговор. Точка справа у завершённого чата означает, что ты ещё не открывал результат.',
          'При параллельной работе «Прогресс» показывает и время до конца, и общий объём работы. Прогноз виден даже в длинных планах. Claude Code получает напоминание свериться с планом, если долго работает без отчёта. В плане теперь до 256 шагов.',
          'При отправке через Shift+Enter многострочный текст больше не прыгает. Уведомления приходят по основному чату, для них можно включить короткие итоги.',
          'Обнови Riff Server на дополнительных Маках, чтобы получить исправления сети, работы агентов и приоритета сборок. Для пользовательских скриптов Python в OMP теперь нужен локальный файл omp-imports.json.',
        ],
      ],
      51: [
        'Поле ввода движется вместе с клавиатурой на Android',
        [
          'На Android 11 и новее поле ввода поднимается и опускается вместе с клавиатурой. Заголовок чата остаётся на месте.',
          'Если читаешь историю, чат сохраняет место прокрутки. Если ты в конце переписки, последнее сообщение остаётся видимым.',
          'В альбомной ориентации кнопка отправки остаётся доступной даже с многострочным черновиком. Для исправления достаточно обновить приложение на Android.',
        ],
      ],
      49: [
        'Обновление на Маке и отступ в чате',
        [
          'Если подписанное обновление уже установлено на Маке, Riff предлагает «Перезапустить». Перед выходом приложение проверяет файлы и занятость локального сервера.',
          'Если старая версия снова предлагает то же обновление, сохрани черновики, заверши локальную работу, выйди через ⌘Q и открой Riff из папки «Программы».',
          'На Маке последнее сообщение или строка «В работе» остаётся рядом с полем ввода даже в коротком чате. Место под фоновые команды появляется, только когда видна их кнопка.',
        ],
      ],
      48: [
        'Прогресс в длинных чатах',
        [
          'Riff сохраняет ранние записи длинных чатов в отдельном архиве. Теперь история одного чата не мешает обновлять шаги, уточнять оценки и прикладывать файлы в других чатах.',
          'На Маке и Android «Прогресс» сразу показывает текущие шаги и подгружает историю. Сохраняются ответы, номера файлов и время работы над параллельными шагами.',
          'Обнови Riff или Riff Server на Маке, где идёт работа. Существующие планы обновятся автоматически. Если старая версия отклонила отчёт, попроси агента проверить результат и повторно внести пропущенное изменение.',
        ],
      ],
      47: [
        'Плашка фоновых команд без мигания',
        [
          'На Маке и Android короткие команды агента остаются в истории действий. Переписка больше не прыгает при каждом запуске.',
          'На плашку над полем ввода попадают команды, которые выполняются от 1,5 секунды. Пока идёт долгая сборка, короткие команды не меняют счётчик.',
          'Запоздалое обновление чата или один пропущенный ответ терминала больше не скрывают работающую команду.',
        ],
      ],
      46: [
        'Мощности с любого подключённого Мака и текст во время диктовки',
        [
          'Попроси в чате проекта на любом подключённом Маке передать сборку или тесты свободным Макам. Для связи оставь основной Мак включённым. Помощникам по-прежнему нужны разрешение владельца и подходящая копия проекта для сборки.',
          'В одном чате могут работать больше трёх субагентов. Перед запуском Riff проверяет, сколько мест свободно с учётом всех чатов на этом Маке.',
          'На Маке и Android текст виден во время диктовки. После паузы Riff отправляет сообщение. Карандаш оставит текст в черновике, крестик отменит запись. Чтобы отключить автоотправку, выбери «Оставить в черновике» в настройках голосового управления.',
          'На небольших экранах поле ввода теперь ближе к строке «В работе», когда нет фоновых команд.',
          'Обнови приложение для Mac, Riff Server и клиент Android до 0.1.36, чтобы все изменения работали вместе.',
        ],
      ],
      45: [
        'Папки запоминают своё состояние на всех устройствах',
        [
          'Сверни или раскрой папку в боковой панели на Маке или Android. Riff автоматически передаст выбор другим устройствам и запомнит его после перезапуска.',
          'Riff отдельно запоминает, какие вложенные папки и проекты открыты. Поиск, переименование и перенос чатов на это не влияют.',
          'Если связь пропадёт, Riff сохранит изменение на устройстве. Когда связь вернётся, более свежий выбор с другого устройства останется в силе.',
          'Для двусторонней синхронизации обнови приложение для Mac, Riff Server и клиент Android до 0.1.35.',
        ],
      ],
      44: [
        'Работа в свёрнутых папках и сборки на свободных Маках',
        [
          'На свёрнутой папке и в строке Мака видно, где идёт работа и где ждут ответа. Счётчик учитывает вложенные папки и объединяет субагентов одного чата.',
          'Попроси «Мощности» собрать сайт, выполнить задачу Android, запустить тест на симуляторе iOS или инструмент проекта. Riff подберёт свободные Маки с подходящей доверенной копией и запасом ресурсов.',
          'Добавь проект через ⌘I и проверь задания в riff.compute.json. Установка зависимостей включается отдельно. Запущенные процессы остаются на своём Маке.',
          'В разделе «Мощности → Хранилище» можно отдельно убрать временные файлы, результаты, кэш и инструменты на каждом Маке. Riff сохраняет изменённые результаты и блокирует очистку во время задания.',
          'Для совместной работы обнови приложение для Mac, Riff Server и клиент Android.',
        ],
      ],
      43: [
        'Переоценка задач по ходу работы',
        [
          'Агент оценивает каждый шаг в «Прогрессе» и может менять оценки в текущем плане. Выполненные шаги, ответы и файлы сохраняются. Панель подскажет, когда оценка отсутствует или время вышло.',
          'Пока вопрос открыт, независимые шаги могут идти параллельно. «Прогресс» считает совпадающие интервалы один раз и отдельно показывает объём оставшейся работы.',
          'Новый профиль сразу доступен в открытых чатах. В том же профиле и проекте субагенты наследуют выбранную модель, глубину рассуждений, скорость и разрешённый режим доступа.',
          'Меню Codex показывает доступные для аккаунта и модели скорости, включая «Ультрабыстро», если модель его поддерживает. Глубина рассуждений и скорость настраиваются отдельно.',
          'Чтобы изменения работали на всех устройствах, обнови приложение для Mac, каждый Riff Server и приложение для Android.',
        ],
      ],
      42: compute.ru,
      41: [
        'Два аккаунта Codex на одном Маке',
        [
          'Открой «Настройки → Агенты → Добавить аккаунт Codex». Задай имя и войди через ChatGPT на каждом Маке, где нужен второй аккаунт.',
          'Выбирай аккаунт для нового чата или ассистента. Номер рядом со значком Codex помогает различать чаты с одинаковой моделью. Старые чаты сохраняют свой вход.',
          'В «Лимитах» можно отдельно закрепить расход за 5 часов и за неделю для каждого аккаунта, если Codex передаёт эти данные. После входа Riff обновляет лимиты и список моделей.',
        ],
      ],
      40: [
        'Повторный запуск субагента без нового сообщения',
        [
          'В чате могут одновременно работать три субагента. Как только один из них завершит работу, остановится или не сможет запуститься, его место освободится. Координатор сможет повторить попытку в том же запросе.',
          'Координатор видит, кто ещё работает и сколько мест свободно. Открытие терминала само по себе не подтверждает запуск субагента.',
          'Обнови Мак, на котором идёт чат. Изменение сразу заработает и для подключённых устройств.',
        ],
      ],
      39: [
        'До 100 МБ вложений в одном сообщении',
        [
          'На Mac и Android можно прикрепить один большой файл или до шести файлов общим размером до 100 МБ. Riff передаёт их по частям. Агент получает доступ к файлам на Маке с чатом после завершения загрузки.',
          'Ход передачи виден в поле сообщения. При отмене или сбое вложения остаются в черновике, и отправку можно повторить.',
          'Для больших вложений обнови приложение, основной Мак и Мак с чатом.',
        ],
      ],
      38: [
        'Миниатюры фото и новые режимы доступа для агентов',
        [
          'На Mac и Android нажми «+» и выбери до шести файлов. В черновике появятся миниатюры. Riff уменьшит крупные фото на устройстве и сохранит вложения в исходном чате, если переключиться во время загрузки.',
          'У Kimi доступны «Спрашивать», «Автопроверка» и «Полный доступ». У профилей OMP, включая GLM и DeepSeek, есть «Спрашивать» и «Полный доступ». Новые чаты Kimi и OMP начинаются в режиме «Спрашивать». Для полного доступа владелец Мака должен разрешить терминал.',
          'Чат открывается на последнем ответе, и можно сразу печатать. Длинные планы помещаются в панели «Прогресс». На macOS можно включить локальные уведомления о работе агентов на подключённых Маках.',
          'Агенты могут проверить разрешения Myness на том Маке, где открыт чат. Для просмотра запущенного симулятора iOS не нужно разрешать запись всего экрана.',
          'Чтобы появились новые режимы доступа, обнови приложение и каждый подключённый Riff Server. Перед перезапуском сервера дождись завершения активных запросов.',
        ],
      ],
      30: [
        'Обновления прямо в Riff',
        [
          'На Mac и Android под заголовком появляется плашка с номером новой версии. Начни обновление и следи за загрузкой прямо в чате.',
          'Закрой плашку, чтобы скрыть её до следующей версии. Установить обновление по-прежнему можно в настройках.',
        ],
      ],
      29: [
        'Чаты с других Маков открываются без пустого экрана',
        [
          'Пока загружается переписка, Riff показывает имя выбранного Мака и фрагмент последнего ответа, если он доступен. При ошибке можно повторить загрузку, сохранив черновик.',
          'На Mac и Android сначала появляются последние сообщения. Более ранняя переписка загружается в фоне, а место чтения сохраняется.',
        ],
      ],
      28: [
        'Лимиты и метрики при изменении ширины панели',
        [
          'Закреплённые лимиты и метрики плагинов занимают общие строки на Mac и Android. Если места хватает, последний показатель остаётся рядом с соседним.',
          'Сначала Riff размещает числа и единицы измерения. Полоски занимают свободное место. При расширении панели показатели больше не переносятся из-за появления полосок.',
        ],
      ],
      27: [
        'Импорт и удаление чатов на Mac и Android',
        [
          'Попроси агента перенести диалоги из Orca или Paseo в чате того Мака, где они хранятся. Riff скопирует видимую переписку и сохранит оригиналы. Повторный запрос не создаст дубликаты.',
          'Нажми на чат правой кнопкой на Маке или удерживай его на Android. Выбери «Удалить чат» и проверь название чата и Мак. После подтверждения история, прогресс и копии результатов исчезнут из Riff на всех устройствах. Файлы проекта сохранятся.',
          'Если позволяет ширина панели, закреплённые профили одного провайдера остаются рядом. У лимитов и метрик плагинов ровные отступы даже в узкой колонке.',
          'В фоне приложение на Маке реже запрашивает обновления. Во время простоя декоративные анимации останавливаются. Агенты продолжают работать.',
          'Обнови Riff на подключённых Маках и телефоне. Агенты ведут задачи в «Прогрессе» Riff, в том числе при переносе чатов из других приложений.',
        ],
      ],
      26: [
        'Подробные уведомления на Android',
        [
          'Видно, из какого чата пришло уведомление, какое разрешение запросил агент и сколько шагов выполнено. В тихом уведомлении видны Маки в сети, активные чаты и запросы, которые ждут ответа.',
          'В разделе «Настройки → Уведомления агентов → Содержание» можно включить отрывки ответов и вопросов. По умолчанию виден только статус. Нажатие открывает нужный чат.',
          'Если чат Codex занят другим клиентом, Riff ждёт до трёх минут. Ожидание можно отменить. После освобождения чата сообщение с вложениями отправится один раз.',
          'Лимиты и метрики плагинов размещаются в общих строках. Число доступных профилей видно в виде 2/5 в обоих режимах. Служебные строки браузера скрыты в истории чата.',
          'Для всех подробностей обнови основной Mac, подключённые серверы и Android. Со старыми серверами продолжат приходить статусы.',
        ],
      ],
      25: [
        'Метрики плагинов в боковой панели',
        [
          'Открой «Лимиты → Метрики плагинов» и выбери, что закрепить. Каждый Мак запоминает выбор для связанных устройств. Закреплённые квоты сохранятся.',
          'Плагины могут передавать числа или ссылаться на поля своего состояния. Агент может добавить показатели к установленной панели без пересборки Riff.',
          'Обнови Riff на устройстве просмотра и на Маке с плагином. Если на этом Маке работает Riff Server, обнови серверный пакет.',
        ],
      ],
      24: [
        'Связь сохраняется при открытии папок',
        [
          'Riff читает только открытую папку. Если диск долго не отвечает, остальные устройства могут продолжать работу с этим Маком.',
          'Если сервер занят, проверка обновления быстро завершается. Работающие агенты и терминалы остаются активными.',
          'Обнови Riff на Маке, где работают чаты. Если на нём стоит только Riff Server, обнови серверный пакет. Повторно подключать устройства не нужно.',
        ],
      ],
      23: [
        'Общие настройки модели в чате',
        [
          'Выбери модель, глубину рассуждения или режим Fast. Другие устройства увидят выбор ещё до отправки сообщения. В Ассистенте это тоже работает.',
          'При переподключении сохраняется последний выбор. Текущий ответ и сообщения в очереди сохраняют прежние настройки.',
          'В чате можно раскрыть «Действия агента» и посмотреть вывод каждой команды, пока агент работает.',
          'Для двусторонней синхронизации обнови сервер и оба клиента до 0.1.13.',
        ],
      ],
      22: [
        'Уведомления агентов и офлайн-диктовка на Android',
        [
          'Сначала обнови основной Mac, затем Android. На телефоне открой Настройки → Уведомления агентов и разреши уведомления. Оставь Riff запущенным на основном Маке.',
          'Если агент закончил работу, остановился, просит разрешение или ждёт ответа, нажми на уведомление, чтобы открыть его чат. В Android можно отключить звук для результатов и оставить его для вопросов.',
          'Диктуй на русском или английском прямо на телефоне. TinyASR и модели уже в APK. Звук остаётся на устройстве.',
          'Если Riff Server установлен отдельно, обнови его после завершения активных задач, чтобы получать все статусы.',
        ],
      ],
      21: [
        'Восстановление связи и уровни рассуждения',
        [
          'Если Mac перестал отвечать, Riff оставляет чат на экране и обновляет его при восстановлении связи. Повторный запрос состояния не дублирует сообщения и команды.',
          'У Codex больше времени на запуск инструментов при открытии чата. Ожидание можно прервать. Проверка веток Git идёт в фоне.',
          'На Android уровень рассуждения теперь можно выбрать по названию. Чаты и Ассистент учитывают возможности выбранной модели. При временном изменении списка Riff сохраняет выбор и предупреждает, если уровень недоступен.',
          'Сначала обнови основной Mac, затем Android. Если используешь отдельный Riff Server, установи его пакет после завершения активных задач.',
        ],
      ],
      20: [
        'Приглашения по QR, обновления и язык интерфейса',
        [
          'Кнопка «Показать QR этого Мака» работает и при запущенном сервере. Короткий ответ сервера больше не задерживает показ кода и установку обновлений.',
          'Если в 0.1.9 завис запрос QR, сохрани черновики, дождись завершения задач и выйди через ⌘Q. Снова открой Riff и установи обновление до следующего запроса QR.',
          'Riff учитывает язык устройства. На Mac и Android можно выбрать русский или английский в разделе «Настройки → Оформление → Язык». Текст чатов, имена файлов и ответы агентов сохраняются в исходном виде.',
        ],
      ],
      19: [
        'Открытый код и обновления',
        [
          'Riff выходит под лицензией MIT. Приложения для Mac и Android можно собрать из исходников, а демоверсию запустить без учётной записи.',
          'Mac проверяет открытые релизы без GitHub CLI и входа в аккаунт. Riff проверяет подписи пакетов для Mac и Android отдельно.',
          'Шесть иллюстраций на русском и английском показывают Ассистента, глубину рассуждения, параллельную работу агентов и вкладки с результатами.',
        ],
      ],
      18: [
        'История чата, очередь сообщений и Android',
        [
          'Продолжай чат на Android. Пока идёт сборка, открой файл из «Прогресса» или ответь на вопрос агента.',
          'История чата открывается целиком. Подробности команд загружаются при раскрытии. Действия агента больше не разрывают слова в ответе.',
          'Пока агент работает, Enter ставит сообщение в очередь. По ⌘Enter сразу отправляется первое сообщение из очереди. Если очередь пуста, отправится черновик.',
          'Riff проверяет подписанные сборки Mac и Android отдельно. Выпуск только для Mac больше не скрывает последнее обновление Android.',
        ],
      ],
      14: [
        'Фоновый сервер для Mac',
        [
          'На основном Маке работает приложение, остальным хватает сервера. Файлы из «Прогресса» открываются во вкладках чата.',
          'На каждом Маке Riff находит профили агентов и инструменты MCP. Можно запретить переход в сон, пока агент работает.',
        ],
      ],
      5: [
        'Первое превью с привязкой устройств',
        [
          'Появилось подключение Android к Маку, просмотр задач, терминалов и результатов работы.',
          'В архиве сохранены исходные имена пакетов. Для первой установки используй последний релиз.',
        ],
      ],
    },
    setup: [
      [
        'macOS',
        'Распакуй Riff, перенеси в «Программы» и открой. Нажми ⌘I, выбери папку проекта и нажми + для нового чата. У приложения локальная подпись без нотариального заверения Apple.',
      ],
      [
        'Android',
        'Установи APK и отсканируй QR-код приглашения из меню ⌘I на Маке. Чтобы сохранить привязки, ставь обновления поверх приложения.',
      ],
      [
        'Сервер по желанию',
        'Распакуй архив сервера на другом Маке. Выполни команду ниже под своей учётной записью, затем нажми ⌘N на основном Маке.',
      ],
    ],
    update:
      'Открой Настройки → Управление → Riff и нажми «Проверить». Mac скачивает открытые релизы без входа в GitHub. Можно также выбрать папку с подписанными пакетами. Android скачивает их с этого Мака и запрашивает подтверждение. Сервер обновляется отдельно.',
    trust:
      'Подключай только доверенные устройства. В новых чатах у совместимых агентов полный доступ. Чтобы подтверждать действия, выбери «Спрашивать» в меню щита перед отправкой сообщения.',
    rights: 'Лицензия MIT.',
    third: 'Сторонние компоненты',
    terms: 'Лицензия Riff',
    learn: 'Обновление и OTA',
    package: 'Пакет',
    current: 'Последняя',
  },
}
const filename = (lang, s) => s + ext(lang) + '.md'
const art = ['workspace', 'assistant', 'agents', 'tabs', 'board', 'mobile']
const header = (lang) =>
  lang === 'ru' ? '[English](releases.md) · **Русский**' : '**English** · [Русский](releases.ru.md)'
const license = (l) => (l === 'ru' ? 'LICENSE.ru.md' : 'LICENSE')
function markdown(r, l, tagPage = false) {
  const t = text[l],
    [title, items] = t.notes[r.build]
  const image = (name, i, alt = t.alt[i]) =>
    '![' +
    alt +
    '](' +
    (tagPage ? url + '/raw/' + tag(r) + '/docs/' : '') +
    'release/' +
    name +
    '.' +
    l +
    '.png)'
  const heading = tagPage
    ? '## ' + (l === 'ru' ? 'Русский' : 'English') + ' · ' + title
    : '## [' + r.version + ' · ' + title + '](' + link(r) + ')'
  const overview = [
    heading,
    '**' +
      date(r, l) +
      '** · ' +
      t.build +
      ' ' +
      r.build +
      ' · ' +
      (tag(r).endsWith('-preview') ? t.prerelease : t.release),
  ]
  if (r === latest) overview.push('**' + t.headline + '** ' + t.summary, image('hero', 0))
  overview.push(items.map((v) => '- ' + v).join('\n'))
  if (r.build === 44) {
    const label = l === 'ru' ? 'Подготовка проекта и очистка результатов' : 'Set up builds and clean up outputs'
    const root = tagPage ? url + '/blob/' + tag(r) + '/docs/' : ''
    overview.push('[' + label + '](' + root + filename(l, 'compute') + ')')
  }
  if (r.build === 42) {
    const label = l === 'ru' ? 'Как пользоваться «Мощностями»' : 'Getting started with Compute'
    const alt = l === 'ru' ? 'Мощности · пример распределения работы' : 'Compute · sample workload'
    const root = tagPage ? url + '/blob/' + tag(r) + '/docs/' : ''
    overview.push(image('compute', 0, alt), '[' + label + '](' + root + filename(l, 'compute') + ')')
  }
  const table = ['| ' + t.package + ' | ' + t.download + ' | ' + t.size + ' |', '| --- | --- | ---: |']
  for (const [k, p] of Object.entries(r.packages)) {
    table.push(
      '| ' +
        packageNames[k] +
        ' · ' +
        t.platforms[k] +
        ' | [`' +
        p.file +
        '`](' +
        asset(r, p.file) +
        ') | ' +
        sizes(p, l) +
        ' |',
    )
  }
  overview.push(table.join('\n'))
  const links = ['[' + t.checks + '](' + asset(r, 'SHA256SUMS') + ')']
  if (r === latest) {
    links.push(
      '[' + t.guide + '](' + (tagPage ? code + 'docs/' : '') + filename(l, 'guide') + ')',
      '[' + t.learn + '](' + (tagPage ? code + 'docs/' : '') + filename(l, 'updates') + ')',
      '[' + t.offline + '](' + asset(r, 'Riff-Releases.html') + ')',
    )
    const root = tagPage ? code : '../'
    links.push('[' + t.tour + '](' + root + filename(l, 'README') + ')')
    overview.push(
      '### ' + t.tabs[1] + ' · ' + t.assistantTitle,
      t.assistantIntro,
      '> ' + t.assistantPrompt,
      image('assistant', 1),
      t.assistantResult,
      '### ' + t.features,
      [2, 3, 4, 5].map((i) => '- **' + t.tabs[i] + '** · ' + t.captions[i]).join('\n'),
      t.footprint,
      t.update,
      '> ' + t.trust,
      t.slides,
    )
  }
  overview.push(links.join(' · '))
  return overview.join('\n\n')
}
for (const [i, r] of releases.entries()) {
  assert.match(r.version, /^\d+[.]\d+[.]\d+$/)
  assert(Number.isSafeInteger(r.build) && r.build > 0 && (!i || r.build < releases[i - 1].build))
  assert(['v' + r.version, 'v' + r.version + '-preview'].includes(tag(r)))
  assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/)
  assert(Object.keys(r.packages).every((key) => Object.hasOwn(packageNames, key)))
  for (const [key, p] of Object.entries(r.packages)) {
    assert.match(p.file, /^[a-zA-Z0-9][a-zA-Z0-9.-]+$/)
    assert(Number.isSafeInteger(p.bytes) && p.bytes > 0)
    assert.match(p.sha256, /^[a-f0-9]{64}$/)
    if (r === latest && process.argv[2]) {
      const bytes = readFileSync(process.argv[2] + '/' + p.file)
      assert.equal(bytes.length, p.bytes)
      assert.equal(hash(bytes), p.sha256)
      const repo = new URL(url).pathname.slice(1)
      const binaries = {
        mac: ['Riff.app/Contents/MacOS/Riff', 'Riff.app/Contents/MacOS/riff-host'],
        server: ['Riff-Server/riff-host'],
      }
      for (const binary of binaries[key] || []) {
        const executable = execFileSync('unzip', ['-p', process.argv[2] + '/' + p.file, binary], {
          maxBuffer: 64 * 1024 * 1024,
        })
        assert(executable.includes(repo), `Rebuild ${binary} with COVE_RELEASE_REPO=${repo}`)
      }
    }
  }
}
for (const l of ['en', 'ru']) {
  const t = text[l]
  for (const copy of [t.tabs, t.captions, t.alt]) assert.equal(copy.length, art.length)
  const archive = [
    '# ' + t.title,
    header(l) + ' · [Riff](../' + filename(l, 'README') + ') · [GitHub Releases](' + url + '/releases)',
    t.access,
    ...releases.map((r) => markdown(r, l)),
    '[© 2026 Riff. ' +
      t.rights +
      '](../' +
      license(l) +
      ') · [' +
      t.third +
      '](' +
      filename(l, 'notices') +
      ')',
  ]
  writeFileSync('docs/' + filename(l, 'releases'), archive.join('\n\n') + '\n')
}
const notes = [
  '**[macOS](' +
    asset(latest, latest.packages.mac.file) +
    ') · [Android](' +
    asset(latest, latest.packages.android.file) +
    ') · [English](' +
    archiveURL('en') +
    ') · [Русский](' +
    archiveURL('ru') +
    ') · [MIT](' +
    code +
    'LICENSE)**',
  ...['en', 'ru'].map((l) => markdown(latest, l, true)),
  '[License](' +
    code +
    'LICENSE) · [Лицензия](' +
    code +
    'LICENSE.ru.md) · [TinyASR source](' +
    asset(latest, 'tinyasr-cli-source.tar.gz') +
    ')',
]
writeFileSync(output + '/notes.md', notes.join('\n\n') + '\n')
const artwork = Object.fromEntries(
  ['ru', 'en'].map((l) => [
    l,
    art.map((name) => data('out/release-art/' + name + '.' + l + '.jpg', 'image/jpeg')),
  ]),
)
const payload = JSON.stringify({ url, text, artwork, releases, packageNames }).replaceAll('<', '\\u003c')
const template = read('scripts/release-page.html')
const html = template.replaceAll('@@ICON@@', icon).replace('@@DATA@@', () => payload)
assert(!html.includes('@@'))
writeFileSync(output + '/Riff-Releases.html', html)
console.log('Bilingual release page · ' + Buffer.byteLength(html) + ' bytes')
