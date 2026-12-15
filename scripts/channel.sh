#!/usr/bin/env bash
# Common release options. Never read a signing secret into a build environment.
export COVE_BUILD="${COVE_BUILD:-1}" COVE_VERSION="${COVE_VERSION:-0.1.0-preview}" COVE_CHANNEL="${COVE_CHANNEL:-preview}"
[[ "$COVE_BUILD" =~ ^[1-9][0-9]{0,9}$ && "$COVE_BUILD" -le 2100000000 ]] || { echo "Invalid build number" >&2; exit 1; }
[[ "$COVE_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ && "$COVE_CHANNEL" =~ ^[0-9a-z-]+$ ]] || { echo "Invalid version or channel" >&2; exit 1; }
if [ -n "${COVE_PUBLISHER:-}" ]; then
    COVE_RELEASE_KEY="$(cat "$COVE_PUBLISHER/$COVE_CHANNEL.pub")"
    export COVE_RELEASE_KEY
fi
if [ -n "${COVE_RELEASE_KEY:-}" ]; then
    [[ "$COVE_RELEASE_KEY" =~ ^[A-Za-z0-9_-]{43}$ ]] || { echo "Invalid update public key" >&2; exit 1; }
fi
export RUSTFLAGS="${RUSTFLAGS:-} --remap-path-prefix=$HOME=/home/build"
sign_feed_asset() {
    if [ -n "${COVE_PUBLISHER:-}" ]; then
        local tool=target/release/cove
        if [ ! -x "$tool" ] || [ "$1" = android-arm64 ]; then
            cargo build --locked --bin cove --release
        fi
        "$tool" release sign "$COVE_PUBLISHER/$COVE_CHANNEL.key" "$1" out "$COVE_BUILD" "$COVE_VERSION"
        "$tool" release verify "$1" out >/dev/null
    fi
}
