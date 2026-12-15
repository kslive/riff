#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/channel.sh
app="$PWD/out/Cove.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" out/Cove.iconset
export MACOSX_DEPLOYMENT_TARGET=14.0
cargo build --locked --release
npm run build
cp mac/Info.plist "$app/Contents/"
plutil -replace CFBundleShortVersionString -string "${COVE_VERSION%%-*}" "$app/Contents/Info.plist"
plutil -replace CFBundleVersion -string "$COVE_BUILD" "$app/Contents/Info.plist"
bundle="$app/Contents/Resources/Releases"
if [ -n "${COVE_PUBLISHER:-}" ] && [ -f out/Cove-arm64.apk.json ]; then
    target/release/cove release verify android-arm64 out >/dev/null
    mkdir -p "$bundle"
    cp out/Cove-arm64.apk out/Cove-arm64.apk.json "$bundle/"
elif [ -d "$bundle" ]; then
    mv "$bundle" "out/previous-bundle-$(date +%s)"
fi
cp out/native.html "$app/Contents/Resources/cove.html"
node scripts/notices.mjs aarch64-apple-darwin
cp out/aarch64-apple-darwin-NOTICE.txt "$app/Contents/Resources/NOTICE.txt"
cp target/release/cove "$app/Contents/MacOS/cove-host"
swift mac/icon.swift
iconutil -c icns out/Cove.iconset -o "$app/Contents/Resources/Cove.icns"
swiftc -swift-version 5 -O -file-prefix-map "$HOME=/home/build" -import-objc-header mac/bridge.h mac/main.swift mac/Transfers.swift mac/WorkspaceFiles.swift mac/Surfaces.swift mac/Dictation.swift mac/WorkspaceVault.swift mac/Updates.swift target/release/libcove_core.a -framework AppKit -framework WebKit -framework Security -framework CoreImage -framework Speech -framework AVFoundation -framework ScreenCaptureKit -liconv -o "$app/Contents/MacOS/Cove"
# Strip linker maps for static Rust archives before signing.
strip -S -x "$app/Contents/MacOS/Cove"
codesign --force -s - "$app/Contents/MacOS/cove-host"
codesign --force -s - "$app"
codesign --verify --strict --deep "$app"
"$app/Contents/MacOS/Cove" --self-test
ditto -c -k --norsrc --keepParent "$app" out/Cove-macOS.zip
python3 scripts/check-package.py out/Cove-macOS.zip
sign_feed_asset macos-arm64
