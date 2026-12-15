#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
: "${COVE_PUBLISHER:?Select a private directory outside the source tree}"
channel="${COVE_CHANNEL:-preview}"
[[ "$channel" =~ ^[0-9a-z-]+$ ]]
umask 077
mkdir -p "$COVE_PUBLISHER"
folder="$(cd "$COVE_PUBLISHER" && pwd -P)"
case "$folder/" in "$PWD/"*) echo "Publisher directory must live outside this checkout" >&2; exit 1;; esac
cargo build --locked --bin cove
target/debug/cove release key "$folder/$channel.key" >"$folder/$channel.pub"
if [ ! -f "$folder/$channel.jks" ]; then
    if [ ! -f "$folder/apk.pass" ]; then openssl rand -hex 48 >"$folder/apk.pass"; fi
    keytool -genkeypair -dname "CN=Cove $channel" -alias local -keystore "$folder/$channel.jks" \
        -storetype PKCS12 -storepass:file "$folder/apk.pass" -keypass:file "$folder/apk.pass" \
        -keyalg RSA -keysize 3072 -validity 10000 -noprompt
fi
echo "Signing identities ready. Back up this directory privately."
