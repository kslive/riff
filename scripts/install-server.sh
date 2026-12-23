#!/bin/bash
# Install in the signed-in user's launchd domain. No sudo, app bundle, pairing
# or changes to shell startup files are needed on the remote Mac.
set -euo pipefail
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
label=app.riff.server
domain="gui/$(id -u)"
service="$domain/$label"
root="$HOME/Library/Application Support/Riff Server"
state="$root/State"
plist="$HOME/Library/LaunchAgents/$label.plist"
bin="$root/bin/riff-host"
source_dir="$(cd "$(dirname "$0")" && pwd -P)"
die(){ printf '%s\n' "$1" >&2; exit 1; }
alive(){ launchctl print "$service" >/dev/null 2>&1; }
admin(){ "$bin" "$1" --state "$state"; }
reserve(){
  if [[ "$(admin prepare_update)" != '{"ready":true}' ]];then
    die "Riff is busy. Wait for the agents, terminal and updates to finish."
  fi
}
[[ $(id -u) != 0 && $(uname -s) == Darwin && $(uname -m) == arm64 ]] || die 'Run as the signed-in Apple Silicon Mac user.'
[[ $HOME == /* && -d $HOME && $HOME != / ]] || die 'Missing home folder.'
mode="${1:---install}"
case "$mode" in
  --status) admin status; exit ;;
  --power-project|--power-clear-outputs) shift; "$bin" "${mode#--}" "$@" --state "$state"; exit ;;
  --power-on|--power-off|--power-status|--power-projects|--power-storage|--power-clear-work|--power-clear-cache|--power-clear-tools) admin "${mode#--}"; exit ;;
  --invite) admin invite; exit ;;
  --revoke) admin revoke; exit ;;
  --stop)
    if alive;then
      reserve
      launchctl bootout "$service" || { admin cancel_update || true; exit 1; }
    fi
    if [[ -f "$plist" && "$(plutil -extract ProgramArguments.0 raw "$plist")" == "$bin" ]];then
      mv "$plist" "$root/disabled.plist"
    fi
    echo 'Riff Server stopped. Private data retained.'
    exit ;;
  --install|--check|--compact-progress) ;;
  *) die 'Usage: install-server.sh [--install|--check|--compact-progress|--status|--invite|--revoke|--power-on|--power-off|--power-status|--power-projects|--power-project|--power-storage|--power-clear-work|--power-clear-cache|--power-clear-tools|--power-clear-outputs|--stop]' ;;
esac
[[ $(sw_vers -productVersion|cut -d. -f1) -ge 14 ]] || die 'macOS 14 or newer required.'
(cd "$source_dir" && shasum -c --status SHA256SUMS)
for item in riff-host riff-surfaces;do
  [[ -f "$source_dir/$item" && ! -L "$source_dir/$item" ]] || die "Missing $item"
  codesign --verify --strict "$source_dir/$item"
done
launchctl print "$domain" >/dev/null || die 'Sign in on this Mac first.'
[[ ! -L "$root" && ! -L "$root/bin" && ! -L "$state" && ! -L "$root/Panels" && ! -L "$plist" ]] || die 'Unexpected symbolic link.'
if [[ -f "$plist" ]]; then
  [[ "$(plutil -extract ProgramArguments.0 raw "$plist")" == "$bin" ]] || die 'Another job uses this label.'
elif alive;then
  die 'Another job uses this label.'
fi
if [[ -e "$root/bin" && ! -x "$bin" ]];then die 'Unexpected installation folder.'; fi
if [[ "$mode" == --check ]];then
  echo 'Riff Server package and user domain verified'
  exit 0
fi
if [[ "$mode" == --compact-progress ]];then
  [[ -d "$state" && -x "$bin" && ! -L "$state/runs.json" && ! -L "$state/journal.lock" ]] || die 'Expected an installed server with local state.'
  [[ "$(stat -f %u "$state")" == "$(id -u)" && "$(stat -f %OLp "$state")" == "700" ]] || die 'A private server directory is required.'
  # Use the verified package even while the installed server runs an older build.
  exec "$source_dir/riff-host" compact-progress --state "$state"
fi
mkdir -p "$HOME/Library/LaunchAgents" "$state" "$root/Panels"
for dir in "$root" "$state" "$root/Panels"; do
  [[ "$(stat -f %u "$dir")" == "$(id -u)" && "$(stat -f %OLp "$dir")" == "700" ]] || die "A private installation directory is required."
done
stage=$(mktemp -d "$root/.install.XXXXXXXX")
mkdir "$stage/bin"
for item in riff-host riff-surfaces install-server.sh; do
  install -m 700 "$source_dir/$item" "$stage/bin/$item"
done
install -m 600 "$source_dir/NOTICE.txt" "$stage/bin/NOTICE.txt"
install -m 600 "$source_dir/SHA256SUMS" "$stage/bin/SHA256SUMS"
(cd "$stage/bin" && shasum -c --status SHA256SUMS)
name="$(scutil --get ComputerName 2>/dev/null || hostname -s)"
name="$(printf '%s' "$name" | LC_CTYPE=en_US.UTF-8 /usr/bin/colrm 24)"
args=("$bin" host --service --bind lan:48376 --name "${name:-Mac}" --state "$state" --panels "$root/Panels" --project "$HOME" --agents --terminal --usage --updates --devices --desktop)
job="$stage/job.plist"
plutil -create xml1 "$job"
plutil -insert Label -string "$label" "$job"
plutil -insert ProgramArguments -xml '<array/>' "$job"
for i in "${!args[@]}";do plutil -insert "ProgramArguments.$i" -string "${args[i]}" "$job";done
plutil -insert WorkingDirectory -string "$HOME" "$job"
plutil -insert EnvironmentVariables -xml '<dict/>' "$job"
plutil -insert EnvironmentVariables.PATH -string '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin' "$job"
plutil -insert EnvironmentVariables.SHELL -string /bin/zsh "$job"
plutil -insert EnvironmentVariables.LANG -string en_US.UTF-8 "$job"
# User-requested shells and compilers inherit launchd's policy. Background
# clamps their CPU and I/O even when the Mac is idle.
plutil -insert ProcessType -string Standard "$job"
plutil -insert KeepAlive -bool YES "$job"
plutil -insert RunAtLoad -bool YES "$job"
plutil -insert ThrottleInterval -integer 15 "$job"
plutil -insert Umask -integer 63 "$job"
plutil -lint "$job" >/dev/null
old=0
reserved=0
changing=0
finished=0
cleanup(){
  if (( finished==0 && changing )); then
    if alive;then launchctl bootout "$service" >/dev/null 2>&1 || true;fi
    if [[ ! -e "$stage/job.plist" && -e "$plist" ]];then mv "$plist" "$stage/rejected.plist";fi
    if [[ ! -e "$stage/bin" && -d "$root/bin" ]];then mv "$root/bin" "$stage/rejected";fi
    if [[ -d "$stage/previous" ]];then mv "$stage/previous" "$root/bin";fi
    if [[ -f "$stage/previous.plist" ]];then mv "$stage/previous.plist" "$plist";fi
    if (( old ));then launchctl bootstrap "$domain" "$plist" || true;fi
  elif (( finished==0 && reserved ));then
    admin cancel_update >/dev/null || true
  fi
  if [[ "$stage" == "$root"/.install.* ]];then rm -rf "$stage";fi
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
if alive;then
  old=1
  reserve
  reserved=1
  launchctl bootout "$service"
fi
changing=1
if [[ -e "$plist" ]];then mv "$plist" "$stage/previous.plist";fi
if [[ -d "$root/bin" ]];then mv "$root/bin" "$stage/previous";fi
mv "$stage/bin" "$root/bin"
mv "$job" "$plist"
launchctl bootstrap "$domain" "$plist"
for ((i=0;i<100;i++)); do
  if probe="$(admin status 2>/dev/null)";then
    finished=1
    printf '%s\n' "$probe"
    exit 0
  fi
  sleep .2
done
die 'Riff Server failed to respond. Restoring previous installation.'
