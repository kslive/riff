#!/usr/bin/env bash
# Install the locally built APK on a test emulator before running this script.
# Only synthetic recordings are used. No permission grants, accounts or real microphones.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${ANDROID_HOME:?Set ANDROID_HOME}" "${ANDROID_SERIAL:?Select an Android emulator with ANDROID_SERIAL}"
[[ "$ANDROID_SERIAL" =~ ^emulator-[0-9]+$ ]]
adb="$ANDROID_HOME/platform-tools/adb"
bt="$ANDROID_HOME/build-tools/${BUILD_TOOLS:-36.0.0}"
jar="$ANDROID_HOME/platforms/android-36/android.jar"
tmp="$(mktemp -d)"
remote="/data/local/tmp/riff-smoke-${tmp##*/}"
trap 'rm -rf "$tmp"; "$adb" shell rm -rf "$remote"' EXIT
base=$("$adb" shell pm path app.cove.workspace | head -1 | tr -d '\r' | cut -d: -f2)
[[ "$base" == /data/app/*/base.apk ]]
"$adb" shell mkdir "$remote"
"$adb" pull "$base" "$tmp/installed.apk" >/dev/null
unzip -jq "$tmp/installed.apk" 'assets/TinyASR/*.tzf' 'assets/TinyASR/*.onnx' -d "$tmp"
say -v Milena -r 155 -o "$tmp/ru.aiff" "Открой задачи и покажи последние сообщения на моём компьютере"
say -v Samantha -r 145 -o "$tmp/en.aiff" "Open my calendar and tell me what time it is"
for lang in ru en; do
    afconvert -f WAVE -d LEI16@16000 -c 1 "$tmp/$lang.aiff" "$tmp/$lang.wav"
done
python3 - "$tmp" <<'PY'
import sys,wave
from pathlib import Path
where=Path(sys.argv[1])
for lang in ("ru","en"):
    with wave.open(str(where/(lang+".wav"))) as stream:
        (where/(lang+".pcm")).write_bytes(stream.readframes(stream.getnframes()))
(where/"silence.pcm").write_bytes(bytes(32000))
PY
mkdir "$tmp/classes"
javac -encoding UTF-8 -source 8 -target 8 -bootclasspath "$bt/core-lambda-stubs.jar:$jar" -classpath out/android/classes -d "$tmp/classes" test/AndroidOffline.java
"$bt/d8" --min-api 28 --lib "$jar" --classpath out/android/classes --output "$tmp/smoke.jar" "$tmp"/classes/app/cove/workspace/*.class
"$adb" push "$tmp"/{*.pcm,*.tzf,*.onnx,smoke.jar} "$remote/" >/dev/null
"$adb" shell chmod 444 "$remote/smoke.jar"
"$adb" shell "CLASSPATH=$base:$remote/smoke.jar app_process / app.cove.workspace.AndroidOffline ${base%/*}/lib/arm64/libtinyasr.so $remote"
