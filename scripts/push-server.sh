#!/bin/bash
# Pass a known SSH alias and the local, verified Riff Server package.
# The transfer defaults to verification and never returns a pairing secret.
set -euo pipefail
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
target="${1:-}"
package="${2:-out/Riff-Server.zip}"
mode="${3:---check}"
if [[ ! $target =~ ^[a-zA-Z0-9_][a-zA-Z0-9@._-]*$ || ! -f $package || ( $mode != --install && $mode != --check && $mode != --compact-progress ) ]];then
  echo 'Usage: push-server.sh SSH_ALIAS Riff-Server.zip [--check|--compact-progress|--install]' >&2
  exit 2
fi
digest="$(shasum -a 256 < "$package"|cut -d' ' -f1)"
ssh -T -a -x -oBatchMode=yes -oStrictHostKeyChecking=yes -oConnectTimeout=8 \
    -oUpdateHostKeys=no -oPermitLocalCommand=no -oClearAllForwardings=yes \
    -oRemoteCommand=none "$target" "
    set -eu
    export PATH=/usr/bin:/bin:/usr/sbin:/sbin
    umask 077
    dir=\$(mktemp -d /tmp/riff-push.XXXXXXXX)
    trap 'rm -rf \"\$dir\"' EXIT
    cat > \"\$dir/package.zip\"
    test \"\$(shasum -a 256 < \"\$dir/package.zip\"|cut -d' ' -f1)\" = '$digest'
    ditto -x -k \"\$dir/package.zip\" \"\$dir\"
    \"\$dir/Riff-Server/install-server.sh\" $mode
    if test '$mode' = --install;then
        cd \"\$HOME/Library/Application Support/Riff Server/bin\"
        shasum -c --status \"\$dir/Riff-Server/SHA256SUMS\"
        codesign --verify --strict riff-host
        codesign --verify --strict riff-surfaces
    fi" < "$package"
