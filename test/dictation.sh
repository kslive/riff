#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
app="${1:-$tmp/Test.app}"
if [ "$#" = 0 ]; then python3 scripts/tinyasr.py "$app"; fi
swiftc -swift-version 5 -parse-as-library mac/TinyASR.swift test/dictation.swift -o "$tmp/recognize"
say -v Milena -r 155 -o "$tmp/ru.aiff" "Открой задачи и покажи последние сообщения на моём компьютере"
afconvert -f WAVE -d LEI16@48000 -c 2 "$tmp/ru.aiff" "$tmp/stereo.wav"
"$tmp/recognize" "$app" "$tmp/stereo.wav" ru-RU задачи покажи
"$tmp/recognize" "$app" "$tmp/ru.aiff" system задачи покажи
say -v Samantha -r 145 -o "$tmp/en.aiff" "Open my calendar and tell me what time it is"
"$tmp/recognize" "$app" "$tmp/en.aiff" en-US calendar time
say -v Lesya -r 145 -o "$tmp/uk.aiff" "Відкрий календар і покажи останні повідомлення"
"$tmp/recognize" "$app" "$tmp/uk.aiff" uk-UA календар покажи
python3 - "$tmp/silence.wav" <<'PY'
import sys,wave
with wave.open(sys.argv[1],"wb") as w:
    w.setparams((1,2,16000,0,'NONE',''))
    w.writeframes(bytes(32000))
PY
"$tmp/recognize" "$app" "$tmp/silence.wav" system -
