#!/usr/bin/env bash
# local-key.sh <port> — the key of this machine for the dashboard, as a curl config: curl -K <(bin/local-key.sh 8787) …
# Prints nothing when another user holds the port, so the key never reaches a program that took it during a restart.
port="${1:?usage: local-key.sh <port>}"; key="${0%/*}/../state/local-token"
[ -r "$key" ] || exit 0
if [ -r /proc/net/tcp ]; then
  owner="$(awk -v at="0100007F:$(printf '%04X' "$port")" '$2 == at && $4 == "0A" { print $8; exit }' /proc/net/tcp)"
  [ "$owner" = "$UID" ] || exit 0
else
  PATH="$PATH:/usr/sbin" lsof -nP -a -u "$UID" -iTCP@127.0.0.1:"$port" -sTCP:LISTEN -t >/dev/null 2>&1 || exit 0
fi
printf 'header = "Authorization: Bearer %s"\n' "$(cat "$key")"
