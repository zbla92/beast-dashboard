#!/usr/bin/env bash
# install-mac.sh — installs Beast Dash on macOS as launchd agents (the dashboard): the macOS counterpart
# of install.sh. The agents run while you're logged in and restart if they crash; tmux sessions outlive them.
# Idempotent: re-run after moving the repo or changing the node version.
#
#   ./install-mac.sh              install / update
#   ./install-mac.sh --update     update in place: checks the tree, backs up state/, git pull --ff-only, installs again
#   ./install-mac.sh --move       install here when the agent runs from another folder, and copy its state/ over
#   ./install-mac.sh --keep       install here when the agent runs from another folder, keeping this folder's own state/
#   ./install-mac.sh --uninstall  stop and remove the agents (state/ and the Claude hooks are left in place)
set -euo pipefail
unset CDPATH
cd "$(dirname "$0")"
for a; do
  shift
  [ "$a" = "--no-sudo" ] || set -- "$@" "$a"
done
log() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
has_state() { [ -n "$(find "$1/state" -mindepth 1 \( -name logs -o -name cmds -o -name exit \) -prune -o -type f -print 2>/dev/null | head -1)" ]; }
[ "$(uname)" = Darwin ] || { echo "this is the macOS installer; on Linux run ./install.sh"; exit 1; }

LA="$HOME/Library/LaunchAgents"
LOGS="$HOME/Library/Logs/beast-dash"
REPO="$(pwd)"

if [ "${1:-}" = "--uninstall" ]; then
  for a in com.beastdash.dash com.beastdash.term com.beastdash.whisper; do mac/agent.sh unload "$a"; done
  echo "removed. Claude hooks: node bin/install-hooks.js --remove"
  exit 0
fi

PLIST="$LA/com.beastdash.dash.plist"
SERVICE_DIR=""
if [ -f "$PLIST" ]; then
  if command -v plutil >/dev/null; then SERVICE_DIR="$(plutil -extract WorkingDirectory raw -o - "$PLIST" 2>/dev/null || true)"; fi
  [ -n "$SERVICE_DIR" ] || SERVICE_DIR="$(sed -n '/<key>WorkingDirectory<\/key>/s#.*<string>\(.*\)</string>.*#\1#p' "$PLIST" | head -1)"
fi
SERVICE_REAL="$SERVICE_DIR"
[ -z "$SERVICE_DIR" ] || SERVICE_REAL="$(cd "$SERVICE_DIR" 2>/dev/null && pwd -P || echo "$SERVICE_DIR")"
OTHER_FOLDER=""
[ -z "$SERVICE_DIR" ] || [ "$SERVICE_REAL" = "$(pwd -P)" ] || OTHER_FOLDER=1

if [ "${1:-}" = "--update" ]; then
  if [ -n "$OTHER_FOLDER" ]; then
    echo "The dashboard agent runs from $SERVICE_DIR, not from $REPO."
    echo "Run the update from the folder the agent runs from: cd $SERVICE_DIR && ./install-mac.sh --update"
    exit 1
  fi
  CHANGES="$(git status --porcelain --untracked-files=no)"
  if [ -n "$CHANGES" ]; then
    echo "$CHANGES"
    echo "Local changes in $REPO: ask the user what to do with them. Do not stash, reset or clean."
    exit 1
  fi
  git fetch || { echo "git fetch failed"; exit 1; }
  UPSTREAM="$(git rev-parse --abbrev-ref '@{u}' 2>/dev/null || true)"
  [ -n "$UPSTREAM" ] || { echo "The current branch has no upstream to update from: ask the user."; exit 1; }
  LOCAL="$(git log --oneline "$UPSTREAM..HEAD")"
  if [ -n "$LOCAL" ]; then
    echo "$LOCAL"
    echo "Local commits that are not on $UPSTREAM: ask the user what to do with them. Do not reset."
    exit 1
  fi
  if [ -d state ]; then
    log "backing up state/"
    mkdir -p state-backups && chmod 700 state-backups
    BACKUP="state-backups/state-$(date +%F)-update-$(date +%H%M%S).tar.gz"
    tar -czf "$BACKUP" -C state --exclude=logs --exclude=usage-cache.json --exclude=claude-lkg --exclude=app-updates.gz --exclude=thumbs '--exclude=*apns.env*' '--exclude=push-ios.json*' '--exclude=push.json*' '--exclude=pairing.json*' --exclude=local-token --exclude=./recall . || true
    tar -tzf "$BACKUP" >/dev/null || { echo "Backing up state/ failed: ask the user."; exit 1; }
    echo "  $BACKUP"
  fi
  log "git pull --ff-only"
  git pull --ff-only || { echo "git pull --ff-only failed: ask the user. Do not reset or re-clone."; exit 1; }
  BD_UPDATED=1 exec ./install-mac.sh
fi

if [ -n "$OTHER_FOLDER" ] && has_state "$SERVICE_DIR"; then
  if [ "${1:-}" = "--move" ]; then
    if has_state .; then
      mkdir -p state-backups && chmod 700 state-backups
      MOVED="state-backups/moved-$(date +%F)-$(date +%H%M%S)"
      mv state "$MOVED"
      echo "  this folder's own state/ is now in $MOVED"
    fi
    log "copying state/ from $SERVICE_DIR"
    mkdir -p state
    cp -a "$SERVICE_DIR/state/." state/
  elif [ "${1:-}" != "--keep" ]; then
    echo "The dashboard agent runs from $SERVICE_DIR, this folder is $REPO."
    if has_state .; then
      echo "Both folders have their own state (settings, sessions, logins): ask the user which one to keep."
      echo "  ./install-mac.sh --move   run from here with the state of $SERVICE_DIR (this folder's state/ is moved to state-backups/ first)"
      echo "  ./install-mac.sh --keep   run from here with this folder's own state/ ($SERVICE_DIR is left as it is)"
    else
      echo "Its state (settings, sessions, logins) lives in $SERVICE_DIR/state, and installing here would start with an empty one."
      echo "To update the dashboard: cd $SERVICE_DIR && ./install-mac.sh --update"
      echo "To move it to this folder and copy that state over: ./install-mac.sh --move"
    fi
    exit 1
  fi
fi

NODE="$(command -v node || true)"
[ -n "$NODE" ] || { echo "node not found in PATH (install Node 18+; nvm users: run this from a shell where 'node' works)"; exit 1; }
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 18 ] || { echo "Node $NODE_MAJOR is too old — 18+ required"; exit 1; }

log "tools (Homebrew)"
for t in tmux socat; do
  if command -v "$t" >/dev/null; then printf "  %-6s ok\n" "$t"
  elif command -v brew >/dev/null; then brew install "$t"
  else printf "  %-6s missing (install Homebrew, then: brew install %s)\n" "$t" "$t"; fi
done
command -v tmux >/dev/null || { echo "tmux is required"; exit 1; }
tmux set-environment -g -u NODE_ENV 2>/dev/null || true

# launchd starts agents with a bare PATH: give them the one a terminal has (node, Homebrew, ~/.local/bin for claude)
AGENT_PATH="$(dirname "$NODE"):$HOME/.local/bin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
USER_SHELL="${SHELL:-/bin/zsh}"
fill() { sed -e "s#__NODE__#$NODE#g" -e "s#__REPO__#$REPO#g" -e "s#__PATH__#$AGENT_PATH#g" -e "s#__HOME__#$HOME#g" \
  -e "s#__SHELL__#$USER_SHELL#g" -e "s#__LOGS__#$LOGS#g" "mac/launchd/$1.plist" > "$LA/$1.plist"; }

log "launchd agents (node: $NODE, repo: $REPO, logs: $LOGS)"
mkdir -p "$LA" "$LOGS"
fill com.beastdash.dash && mac/agent.sh load com.beastdash.dash "$LA/com.beastdash.dash.plist"
mac/agent.sh unload com.beastdash.term
bin/whisper-unit.sh

log "Claude Code hooks (session state on the cards)"
node bin/install-hooks.js

log "agent rules for Claude Code and the same rules and skills for Codex logins (optional, see docs/guide/agent-rules.md)"
node bin/agent-rules.js --ask || { rc=$?; [ "$rc" = 130 ] && exit 130; echo "agent rules skipped, see docs/guide/agent-rules.md"; }

log "optional tools"
for t in docker tailscale git jq; do command -v "$t" >/dev/null && printf "  %-10s ok\n" "$t" || printf "  %-10s missing\n" "$t"; done

sleep 1.5
PORT="$(node -e "console.log(require('./lib/settings').get().port)")"
log "status"
launchctl print "gui/$(id -u)/com.beastdash.dash" 2>/dev/null | grep -E '^\s*(state|pid) =' || echo "  not running — see $LOGS/dash.log"
if command -v tailscale >/dev/null; then
  IP="$(tailscale ip -4 2>/dev/null | head -1 || true)"
  printf '\n\033[1;32mBeast Code: http://%s:%s\033[0m\n' "${IP:-127.0.0.1}" "$PORT"
  echo "For push on your phone, run bin/enable-https.sh."
else
  printf '\n\033[1;32mBeast Code: http://127.0.0.1:%s\033[0m\n' "$PORT"
fi
echo "A MacBook sleeps when the lid closes, and the agents stop with it. Keep it open or on a display while they work."
echo
DEV_CHECK="$(node -e "const s=require('./lib/settings').get(),d=require('./lib/discovery');d.scan().then(p=>console.log(s.firstRun?'first':d.devRootIssue(s.devRoot,p.length)||'ok',s.devRoot))" || true)"
case "$DEV_CHECK" in
  first\ *) printf 'Open it and follow the four steps: sign in, projects folder, first chat, phone.\n\n' ;;
  missing\ *) printf '\033[1;31mWARNING: the projects folder %s does not exist, so the dashboard will show no projects.\033[0m\n         Nothing was lost: set Settings > Connection > Projects folder.\n\n' "${DEV_CHECK#* }" ;;
  empty\ *) printf '\033[1;31mWARNING: the projects folder %s has no projects, so the dashboard will show none.\033[0m\n         Nothing was lost: set Settings > Connection > Projects folder.\n\n' "${DEV_CHECK#* }" ;;
esac
[ -z "${BD_UPDATED:-}" ] || echo "Updated. Features listed under Removed in docs/guide/whats-new.md were removed on purpose: do not restore them."
[ -z "${BD_UPDATED:-}" ] || echo "The release is already tested: do not run the tests, bin/check.sh or bin/gate.sh here."
[ -z "${BD_UPDATED:-}" ] || echo "Open the dashboard: Help shows what's new."
