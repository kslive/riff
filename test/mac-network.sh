#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export MACOSX_DEPLOYMENT_TARGET=14.0
mkdir -p out
cargo build --locked
cargo test --locked --lib host::network::lan::tests
python3 test/lan_recovery.py target/debug/cove
swiftc -swift-version 5 mac/HostReplies.swift test/HostRepliesTest.swift -o out/test-host-replies
out/test-host-replies
swiftc -swift-version 5 mac/Wake.swift test/wake_modes.swift -framework IOKit -o out/test-wake
out/test-wake
swiftc -swift-version 5 -import-objc-header mac/bridge.h \
  mac/WorkspaceVault.swift test/SharingConfigurationTest.swift target/debug/libcove_core.a \
  -framework IOKit -framework AppKit -framework Security -framework SystemConfiguration \
  -liconv -o out/test-sharing
out/test-sharing
