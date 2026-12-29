#!/usr/bin/env bash
# On a disposable Android 16 AVD, pair Riff to a test Mac and turn alerts on.
# The old app permanently switched alerts off on a single rejected start.
set -euo pipefail
: "${ANDROID_HOME:?Set ANDROID_HOME}" "${ANDROID_SERIAL:?Select the test emulator}"
[[ "$ANDROID_SERIAL" =~ ^emulator-[0-9]+$ ]]
adb="$ANDROID_HOME/platform-tools/adb"
[[ "$("$adb" emu avd name | tr -d '\r' | sed -n '1p')" == RiffTests ]]
pkg=app.cove.workspace
foreground() {
    "$adb" shell dumpsys activity services "$pkg/.AgentAlerts" | grep -q 'isForeground=true foregroundId=101'
}
op() {
    "$adb" shell cmd appops get "$pkg" START_FOREGROUND | tr -d '\r' |
        sed -n 's/^START_FOREGROUND: \([a-z]*\).*/\1/p'
}
restart() {
    "$adb" shell am stop-app "$pkg"
    "$adb" shell am start -W -n "$pkg/.MainActivity" >/dev/null
}
foreground || { echo "Precondition failed. Start with an active test connection." >&2; exit 1; }
previous="$(op)"
case "$previous" in
    allow|default) ;;
    *) echo "Unexpected foreground service policy" >&2; exit 1 ;;
esac
restore() { "$adb" shell cmd appops set "$pkg" START_FOREGROUND "$previous"; }
trap restore EXIT
"$adb" shell am stop-app "$pkg"
"$adb" shell cmd appops set "$pkg" START_FOREGROUND deny
[[ "$(op)" == deny ]]
"$adb" shell am start -W -n "$pkg/.MainActivity" >/dev/null
sleep 4
if foreground; then echo "Start was not rejected" >&2; exit 1; fi
restore
trap - EXIT
restart
for ((i = 0; i < 30; i++)); do
    if foreground; then
        echo "PASS alerts restart after a temporary foreground service restriction"
        exit 0
    fi
    sleep .5
done
echo "Riff did not restore the previous opt-in after reopening" >&2
exit 1
