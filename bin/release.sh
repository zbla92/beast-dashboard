#!/usr/bin/env bash
# release.sh [status|check|restarts] — release the version at the top of docs/guide/whats-new.md: gate, commit, push to main, tag, GitHub release,
# then the live install, restarted only when what the server has loaded changed. ~/.config/beast-dash/release.conf may set GH (another gh) and LIVE (the folder of the live install).
set -euo pipefail
cd "$(dirname "$0")/.."
CONF="$HOME/.config/beast-dash/release.conf"
[ ! -f "$CONF" ] || . "$CONF"
GH="${GH:-gh}"
NEWS=docs/guide/whats-new.md
VERSION="$(sed -n 's/^## \([0-9][0-9.]*\)$/\1/p' "$NEWS" | head -1)"
OLD="$(node -p 'require("./package.json").version')"
fail() { echo "release: $*" >&2; exit 1; }
restarts() {
  local f seen=
  while IFS= read -r f; do
    seen=1
    case "$f" in
      public/shared-chat.js | public/key-shapes.js) return 0 ;;
      public/* | docs/* | test/* | package.json) ;;
      */*) return 0 ;;
      *.md) ;;
      *) return 0 ;;
    esac
  done
  [ -z "$seen" ]
}
keeps_running() {
  local loaded changed
  [[ "$1" =~ ^[0-9]{13}$ ]] || return 1
  loaded="$(git rev-parse -q --verify "HEAD@{${1%???}}" 2>/dev/null)" || return 1
  changed="$(git diff --name-only --no-renames "$loaded" HEAD)" || return 1
  ! restarts <<< "$changed"
}
if [ "${1:-}" = restarts ]; then
  if [ -n "${2:-}" ]; then cd "$2"; if keeps_running "${3:-}"; then echo "no restart"; else echo restart; fi
  elif restarts; then echo restart; else echo "no restart"; fi
  exit
fi

if [ "${1:-}" = status ]; then
  TAG="$(git describe --tags --abbrev=0 --match 'v[0-9]*')"
  LEFT="$(git log --no-merges --format='  %h %s' "$TAG..HEAD" -- . ':!test' ':!CLAUDE.md' ':!bin/release.sh' ':!bin/gate.sh' ':!bin/check.sh' ':!bin/tests.js')"
  if [ -n "$LEFT" ]; then printf 'Not released yet (since %s):\n%s\n' "$TAG" "$LEFT"; else echo "Everything is released: $TAG"; fi
  exit
fi
git fetch -q --tags origin
[ -z "$(git ls-remote --tags origin "refs/tags/v$VERSION")" ] || fail "v$VERSION is out already: add a new version at the top of $NEWS"
[ "$(printf '%s\n' "$OLD" "$VERSION" | sort -V | tail -1)" = "$VERSION" ] || fail "$VERSION is older than $OLD in package.json"
git merge-base --is-ancestor origin/main HEAD || fail "main moved on GitHub: merge it first"
OTHER="$(git status --porcelain | grep -vE " ($NEWS|package\.json|app-update\.json)$" || true)"
[ -z "$OTHER" ] || fail "commit or remove these first:"$'\n'"$OTHER"
if [ "${1:-}" = check ]; then echo "ready to release $VERSION"; exit; fi

sum() { sha256sum "$@" | cut -d' ' -f1; }
PACK="$(node -p 'require("./app-update.json").sha256')"
URL="$(node -p 'require("./app-update.json").url')"
for i in $(seq 60); do
  [ "$(curl -sL "$URL" | sum)" != "$PACK" ] || break
  [ "$i" != 60 ] || fail "$URL is not the file app-update.json names"
  sleep 1
done

sed -i.bak "s/^  \"version\": \"$OLD\"/  \"version\": \"$VERSION\"/" package.json
rm package.json.bak
[ "$(node -p 'require("./package.json").version')" = "$VERSION" ] || fail "package.json did not take the version"
LOG="$(mktemp)"
trap 'rm -f "$LOG"' EXIT
PORT="$(node -e 'const s = require("net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })')"
bin/gate.sh "$PORT" > "$LOG" 2>&1 || { tail -40 "$LOG"; fail "the gate is red, nothing is pushed"; }
sed -n '/FLAKY/p; $p' "$LOG"

if [ -n "$(git status --porcelain)" ]; then git commit -qam "Release $VERSION"; fi
export BEAST_RELEASING=1
git push -q origin HEAD:main
git tag "v$VERSION"
git push -q origin "v$VERSION"
awk -v v="## $VERSION" '$0 == v { on = 1; next } /^## / { on = 0 } on' "$NEWS" | sed '/./,$!d' > "$LOG"
"$GH" release create "v$VERSION" --verify-tag --title "$VERSION" --notes-file "$LOG"

[ -n "${LIVE:-}" ] || { echo "Released $VERSION"; exit; }
cd "$LIVE"
BEFORE="$(git rev-parse HEAD)"
git pull -q --ff-only
live() { curl -s -K <(bin/local-key.sh 8787) http://127.0.0.1:8787/api/diagnostics | node -e 'let s = ""; process.stdin.on("data", d => s += d).on("end", () => { try { console.log(JSON.parse(s).dashboard[process.argv[1]]) } catch {} })' "$1" || true; }
if keeps_running "$(live startedAt)"; then
  for i in $(seq 120); do
    [ "$(live version)" != "$VERSION" ] || break
    [ "$i" != 120 ] || fail "$VERSION is released, but the live dashboard does not answer with it: see journalctl --user -u beast-dash"
    sleep 0.5
  done
  echo "Released $VERSION, live has it without a restart"
  exit
fi
systemctl --user restart beast-dash
for i in $(seq 120); do
  [ "$(curl -s http://127.0.0.1:8787/api/app-update | node -e 'let s = ""; process.stdin.on("data", d => s += d).on("end", () => { try { console.log(JSON.parse(s).build) } catch {} })')" != "$(node -p 'require("./app-update.json").build')" ] || [ "$(sum state/app-updates.gz)" != "$PACK" ] || break
  [ "$i" != 120 ] || fail "$VERSION is released, but the live dashboard did not come back with the app update: see journalctl --user -u beast-dash"
  sleep 0.5
done
echo "Released $VERSION, live has it"
git diff --name-only "$BEFORE" HEAD | grep -E '^(term|probe|recall|systemd|beast-dash\.service|bin/.*\.service|install\.sh)' | sed 's/^/also changed, run .\/install.sh --update in the live folder: /' || true
