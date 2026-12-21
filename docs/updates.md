# Updating Riff

**English** · [Русский](updates.ru.md) · [Downloads and checksums](releases.md)

## Update the app

Open **Settings → Management → Riff**. Choose **Check**. The download button in the Mac sidebar updates agent CLIs separately.

- **Main Mac** · From 0.1.9, Riff reads the public GitHub release list over HTTPS without a login. If the public list is unavailable, the Mac can try an existing GitHub CLI session. This also supports private forks. Riff never switches accounts. It checks the local folder every 90 seconds and normally checks GitHub every six hours. An unavailable source is retried after about five minutes. Check manually to retry immediately.
- **Android** · Checks the main Mac over its existing paired connection about every five minutes while the app is active. The phone needs no GitHub credentials. When you tap Update, Riff downloads the APK. Android may ask you to allow installations from Riff. Confirm the system dialog. If Android closes the app, reopen it. Do not uninstall first, since that deletes the pairing keys.
- **Additional Macs** · A paired Mac with the graphical app can receive a signed archive. Installation still requires local confirmation. A Mac running only **Riff Server** uses the separate server package.

### If Riff keeps offering the installed version

From 0.1.39, the Mac app checks both the running version and the copy at its launch location. If the installed build matches the signed update, choose **Restart**. Riff verifies the installed files and checks whether the local host is busy before quitting. If the copy changes during the check, Riff cancels the restart and refreshes the offer.

If the running version predates this fix, or the channel has no matching package, save your drafts, finish local work and quit with **⌘Q**. Open the updated copy in Applications. Closing the window alone can leave Riff running in the background.

If a QR request stopped responding in 0.1.9 or earlier, save any drafts, wait for active tasks to finish, quit Riff with **⌘Q** and reopen it. Start the update before requesting another QR code. Version 0.1.10 fixes this issue.

### If the release is unavailable

Check your connection and try again. Older builds use an authorized GitHub CLI session. You can also download the app package and matching JSON from the **same release**. On the Mac choose **Riff → Load Update from Folder…** and select that folder.

| Platform | Signed pair |
| --- | --- |
| macOS | `Riff-macOS.zip` and `Riff-macOS.zip.json` |
| Android | `Cove-arm64.apk` and `Cove-arm64.apk.json` |

For manual Android installs use `Riff-arm64.apk`. Both APK files contain the same bytes. The internal filename, app identifier and storage paths are retained for existing installations. Do not repack the ZIP. Release storage lives under `~/Library/Application Support/Cove/Releases` or `--releases DIR` on a standalone host. When migrating from the older app, close it first and preserve its storage and Keychain entry.

### Server only

Download `Riff-Server.zip` and verify its checksum against the trusted `SHA256SUMS`. The app’s signature covers the app archive only. From the main Mac you can use the following commands with a trusted SSH alias.

```sh
bash scripts/push-server.sh SSH_ALIAS Riff-Server.zip --check
bash scripts/push-server.sh SSH_ALIAS Riff-Server.zip --install
```

A busy host refuses replacement. Existing pairing keys stay in place.

The updated server stores long Progress histories in separate files on startup. If an older server is busy and reports `journal is full`, run `bash scripts/push-server.sh SSH_ALIAS Riff-Server.zip --compact-progress` from 0.1.38 or later. This uses the verified package and the journal lock while chats keep running. Install the update once the server is idle. Include the entire `State` directory, including hidden files, in backups.

### Myness after an update

macOS may ask for Screen Recording again because the [local signature identifies a single build](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements). For a running simulator, select its device tile in Myness. No Mac screen access is needed.

For Mac windows or a display, choose **Myness → Windows and screen → Request access**. On the Mac being viewed, confirm Screen Recording for `riff-host` (Riff Server) or **Riff** (the app). If macOS skips the prompt, use **Open settings**. Then choose **Check again**. An agent in a chat on that Mac can check `myness_status` without opening a window or capturing an image.

## Integrity and restart

The client checks the Ed25519 signature, channel, build, platform, file size and SHA-256. Transfers between paired devices use 384 KiB chunks with a 160 MiB limit. Android checks the package ID, version and signing certificate. macOS checks the bundle, code signature, team identifier and a WebKit preflight before swapping directories.

Finish any active local agents, terminals or CLI updates before restarting. A failed preflight leaves the old app in place. If the relaunch helper fails to start, Riff reverses the swap. There is no automatic rollback after the new app has launched. The Mac app has a local signature and is not notarized by Apple.

## Build a separate channel

Start with the [build requirements](guide.md#build-from-source). Keep the publisher folder private, outside the checkout and backed up. Preserve both the Android signing identity and the channel key. Each new build number must increase. This example creates your own channel. It cannot update official preview installations.

```sh
export COVE_PUBLISHER="$HOME/.config/riff-publisher"
export COVE_CHANNEL=preview
export COVE_BUILD=1
export COVE_VERSION=0.1.0-preview
# Optional external feed
# export COVE_RELEASE_REPO=owner/repository
bash scripts/create-publisher.sh
npm ci --ignore-scripts
bash scripts/android.sh
bash scripts/mac.sh
target/release/cove release verify android-arm64 out
target/release/cove release verify macos-arm64 out
```

Only the verification key belongs in clients. Publish the two signed pairs from `out/`. Without publisher settings, local builds use a test identity. To rehearse with an older client on the same channel, run the following tests against an isolated copy.

```sh
cargo test --locked ota::
python3 test/ota.py "$OLD_COVE" out
"$OLD_APP/Contents/MacOS/Riff" --test-upgrade "$PWD/out"
```

## Rebuild the release page

For official releases, run `export COVE_RELEASE_REPO=kslive/riff` before building the Mac app and Riff Server. When given a package directory, the release page generator uses `unzip` to check that the Mac app and both copies of the host contain the public repository name. This keeps future updates available.

The gallery uses the bundled fictional demo in an isolated browser. No device pairing or publisher credentials are needed. Install [the development dependencies](guide.md#build-from-source) and Playwright's Chromium and WebKit. When preparing a version, update [package metadata](release/versions.json) and both sets of [release notes](../scripts/releases.mjs), then run

```sh
npm run release:art
npm run release:page -- out
npm run test:release
```

The optional directory after `--` contains the final Mac, Android and server packages. The generator verifies their sizes and SHA-256 digests before writing the Markdown archives in `docs/`. It also writes `out/releases/notes.md` and the self-contained `out/releases/Riff-Releases.html` for GitHub Releases. The gallery and checksums work offline. Downloading a package requires a network connection.
