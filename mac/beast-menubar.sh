#!/usr/bin/env bash
# beast-menubar.sh — xbar / SwiftBar plugin for the Mac menubar: how many Claude sessions need you, how many are
# working, today's API-equivalent cost. Click a line to open that session in chat.
#
# Install: brew install --cask swiftbar   (or xbar), then copy this file into the plugin folder as
#   beast.30s.sh   (the "30s" in the name is the refresh interval) and chmod +x it.
# Set BEAST_URL to your dashboard's HTTPS address (tailscale serve), e.g. https://myserver.tailxxxx.ts.net — required.
# If your dashboard pairs devices, run it once in a terminal: BEAST_URL=<address> ./beast.30s.sh pair <code>
# <xbar.title>Beast Code</xbar.title>
# <xbar.desc>Claude sessions that need you</xbar.desc>
URL="${BEAST_URL:-}"
[ -n "$URL" ] || { echo "✦ ?"; echo "---"; echo "set BEAST_URL in this script (your dashboard URL) | color=red"; exit 0; }
TOKEN="$HOME/.config/beast-dash/token"
if [ "${1:-}" = pair ]; then
  body="$(python3 -c 'import json,sys; print(json.dumps({"code": sys.argv[1], "label": "Mac menu bar", "kind": "tool"}))' "${2:?usage: beast-menubar.sh pair <code>}")"
  mkdir -p "${TOKEN%/*}"
  curl -s -m 8 -H 'content-type: application/json' -d "$body" "$URL/api/pair" | (umask 077; python3 -c '
import json,os,sys
d=json.loads(sys.stdin.read() or "{}")
if not d.get("token"): sys.exit(d.get("error") or "the dashboard did not answer")
with open(sys.argv[1]+".new","w") as f: f.write(d["token"]+"\n")
os.replace(sys.argv[1]+".new",sys.argv[1]); print("paired")' "$TOKEN")
  exit $?
fi
auth=""; [ -r "$TOKEN" ] && auth="header = \"Authorization: Bearer $(cat "$TOKEN")\""
j="$(curl -K <(printf '%s\n' "$auth") -s -m 4 "$URL/api/badge")" || { echo "✦ –"; echo "---"; echo "dashboard unreachable | color=red"; exit 0; }
case "$j" in *'"pair":true'*) echo "✦ –"; echo "---"; echo "not paired: run this script with pair <code> | color=red"; echo "Open Beast Code | href=$URL/"; exit 0;; esac
need=$(echo "$j" | python3 -c 'import json,sys; print(json.load(sys.stdin)["need"])' 2>/dev/null || echo "?")
work=$(echo "$j" | python3 -c 'import json,sys; print(json.load(sys.stdin)["working"])' 2>/dev/null || echo "?")
cost=$(echo "$j" | python3 -c 'import json,sys; print("$%.0f" % json.load(sys.stdin)["today"])' 2>/dev/null || echo "")
if [ "$need" != "0" ]; then echo "✦ $need | color=#34d399"; else echo "✦ $work"; fi
echo "---"
echo "$need need you · $work working · $cost today"
echo "$j" | python3 -c '
import json,sys,urllib.parse
d=json.load(sys.stdin); u=sys.argv[1]
safe=lambda v: " ".join(str(v).replace("|", "¦").split())
for s in d["needList"]:
    name=safe(s.get("label") or s["name"].replace("claude-",""))
    print("%s · %s | href=%s/?term=%s color=#34d399" % (name, safe(s["state"]), u, urllib.parse.quote(s["name"])))
    if s.get("msg"): print("  %s | size=11 color=gray" % safe(s["msg"])[:80])
if d.get("crashes"): print("▶ %d dev server(s) died | color=red href=%s/" % (d["crashes"], u))
' "$URL"
echo "---"
echo "Open Beast Code | href=$URL/"
