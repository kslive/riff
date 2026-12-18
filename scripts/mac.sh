#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/channel.sh
app="$PWD/out/Riff.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" out/Riff.iconset
export MACOSX_DEPLOYMENT_TARGET=14.0
cargo build --locked --release
npm run build
cp mac/Info.plist "$app/Contents/"
cp -R mac/{en,ru}.lproj "$app/Contents/Resources/"
plutil -replace CFBundleShortVersionString -string "${COVE_VERSION%%-*}" "$app/Contents/Info.plist"
plutil -replace CFBundleVersion -string "$COVE_BUILD" "$app/Contents/Info.plist"
bundle="$app/Contents/Resources/Releases"
if [ "${COVE_MAC_ONLY:-0}" != 1 ] && [ -n "${COVE_PUBLISHER:-}" ] && [ -f out/Cove-arm64.apk.json ]; then
    target/release/cove release verify android-arm64 out >/dev/null
    mkdir -p "$bundle"
    cp out/Cove-arm64.apk out/Cove-arm64.apk.json "$bundle/"
elif [ -d "$bundle" ]; then
    mv "$bundle" "out/previous-bundle-$(date +%s)"
fi
python3 scripts/tinyasr.py "$app"
codesign --verify --strict "$app/Contents/Helpers/cove-tinyasr"
cp out/native.html "$app/Contents/Resources/cove.html"
node scripts/notices.mjs aarch64-apple-darwin
cp out/aarch64-apple-darwin-NOTICE.txt "$app/Contents/Resources/NOTICE.txt"
cp target/release/cove "$app/Contents/MacOS/riff-host"
swift mac/icon.swift
iconutil -c icns out/Riff.iconset -o "$app/Contents/Resources/Riff.icns"
swiftc -swift-version 5 -O -file-prefix-map "$HOME=/home/build" -import-objc-header mac/bridge.h mac/main.swift mac/Language.swift mac/Transfers.swift mac/WorkspaceFiles.swift mac/Surfaces.swift mac/Dictation.swift mac/TinyASR.swift mac/WorkspaceVault.swift mac/Sharing.swift mac/HostReplies.swift mac/Wake.swift mac/Updates.swift mac/AlertLedger.swift mac/AgentAlerts.swift target/release/libcove_core.a -framework IOKit -framework AppKit -framework WebKit -framework UserNotifications -framework Security -framework CoreImage -framework AVFoundation -framework ScreenCaptureKit -liconv -o "$app/Contents/MacOS/Riff"
# Strip linker maps for static Rust archives before signing.
strip -S -x "$app/Contents/MacOS/Riff"
codesign --force -s - "$app/Contents/MacOS/riff-host"
# Also ship a small, independent package for a Mac without the graphical client.
server="$PWD/out/Riff-Server"
mkdir -p "$server"
cp "$app/Contents/MacOS/riff-host" "$server/"
cp "$app/Contents/Resources/NOTICE.txt" "$server/"
swiftc -parse-as-library -D RIFF_SERVER -swift-version 5 -O -file-prefix-map "$HOME=/home/build" mac/Surfaces.swift mac/Language.swift -framework AppKit -framework ScreenCaptureKit -o "$server/riff-surfaces"
strip -S -x "$server/riff-surfaces"
codesign --force -s - "$server/riff-surfaces"
cp scripts/install-server.sh "$server/"
chmod +x "$server/install-server.sh"
(cd "$server"; shasum -a 256 riff-host riff-surfaces install-server.sh NOTICE.txt > SHA256SUMS)
ditto -c -k --norsrc --keepParent "$server" out/Riff-Server.zip
python3 scripts/check-package.py out/Riff-Server.zip
codesign --force -s - "$app"
codesign --verify --strict --deep "$app"
"$app/Contents/MacOS/Riff" --self-test
ditto -c -k --norsrc --keepParent "$app" out/Riff-macOS.zip
python3 scripts/check-package.py out/Riff-macOS.zip
sign_feed_asset macos-arm64
