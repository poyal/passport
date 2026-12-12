#!/bin/bash
# A transient per-user job can use the signed-in CLI without exposing login
# material to the SSH controller. Never install an agent in Library.
set -eu
umask 077
root=$(pwd -P)
payload=$(cd "$(dirname "$0")" && pwd -P)
node=$1
[[ "$root" =~ ^/[A-Za-z0-9/_.-]+$ && "$payload" =~ ^/[A-Za-z0-9/_.-]+$ && "$node" =~ ^/[A-Za-z0-9/_.-]+$ ]]
test -x "$node"
test "$(dirname "$payload")" = "$root"
test -d "$root/home" && test -d "$root/temp"
dir=$(mktemp -d "$root/bridge.XXXXXXXX")
domain="gui/$(id -u)"
label="io.passport.lab.${dir##*.}"
active=0
reader=
writer=
cleanup() {
  if [ "$active" = 1 ]; then
    launchctl bootout "$domain/$label" || true
    if launchctl print "$domain/$label" >/dev/null 2>&1; then echo "lab job still registered" >&2; exit 1; fi
  fi
  if [ -n "$reader" ]; then kill "$reader" 2>/dev/null || true; fi
  if [ -n "$writer" ]; then kill "$writer" 2>/dev/null || true; fi
  rm -f "$dir"/{job.plist,job.sh,in,out,status}
  rmdir "$dir"
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
mkfifo "$dir/in" "$dir/out"
cat >"$dir/job.sh" <<'LAUNCH'
set -u
export PASSPORT_LAB_ACCOUNT="$HOME" HOME="$PWD/home" TMPDIR="$PWD/temp"
export PATH="$(dirname "$1"):/usr/bin:/bin:/usr/sbin:/sbin" LANG=en_US.UTF-8
"$1" "$2/live-host.mjs" claude <"$3/in" >"$3/out"
echo "$?" >"$3/status"
LAUNCH
cat >"$dir/job.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>$label</string>
<key>ProgramArguments</key><array>
<string>/bin/bash</string><string>$dir/job.sh</string>
<string>$node</string><string>$payload</string><string>$dir</string>
</array>
<key>WorkingDirectory</key><string>$root</string>
<key>StandardErrorPath</key><string>$root/host-errors.log</string>
<key>RunAtLoad</key><true/>
</dict></plist>
PLIST
echo "lab $label" >&2
launchctl bootstrap "$domain" "$dir/job.plist"
active=1
cat "$dir/out" &
reader=$!
exec 3<&0
{ cat <&3; printf '%s\n' '{"name":"finish"}'; } >"$dir/in" &
writer=$!
wait "$reader"
reader=
kill "$writer" 2>/dev/null || true
wait "$writer" || true
writer=
for ((i=0;i<50;i++)); do
  if [ -s "$dir/status" ]; then exit "$(cat "$dir/status")"; fi
  sleep 0.1
done
exit 1
