#!/usr/bin/env bash
# install.sh — installs Beast Dash as a systemd --user service (the dashboard), enables linger so it
# keeps running without a login session, and opens the tailnet interface in ufw when tailscale + ufw are present.
# Idempotent: re-run after moving the repo or changing the node version.
#
#   ./install.sh            install / update
#   ./install.sh --update     update in place: checks the tree, backs up state/, git pull --ff-only, installs again
#   ./install.sh --move       install here when the service runs from another folder, and copy its state/ over
#   ./install.sh --keep       install here when the service runs from another folder, keeping this folder's own state/
#   ./install.sh --uninstall  stop and remove the services (state/ and the Claude hooks are left in place)
#   ./install.sh --no-sudo    alone or with --update: print the commands that need sudo instead of running them
set -euo pipefail
unset CDPATH
cd "$(dirname "$0")"
NO_SUDO=""
for a; do
  shift
  if [ "$a" = "--no-sudo" ]; then NO_SUDO=1; else set -- "$@" "$a"; fi
done
log() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
has_state() { [ -n "$(find "$1/state" -mindepth 1 \( -name logs -o -name cmds -o -name exit \) -prune -o -type f -print 2>/dev/null | head -1)" ]; }

if [ "${1:-}" = "--uninstall" ]; then
  systemctl --user disable --now beast-dash.service beast-term.service 2>/dev/null || true
  rm -f ~/.config/systemd/user/beast-dash.service ~/.config/systemd/user/beast-term.service
  systemctl --user daemon-reload
  echo "removed. Claude hooks: node bin/install-hooks.js --remove"
  exit 0
fi

REPO="$(pwd)"
UNIT=~/.config/systemd/user/beast-dash.service
SERVICE_DIR="$(sed -n 's/^WorkingDirectory=//p' "$UNIT" 2>/dev/null | head -1 || true)"
SERVICE_REAL="$SERVICE_DIR"
[ -z "$SERVICE_DIR" ] || SERVICE_REAL="$(cd "$SERVICE_DIR" 2>/dev/null && pwd -P || echo "$SERVICE_DIR")"
OTHER_FOLDER=""
[ -z "$SERVICE_DIR" ] || [ "$SERVICE_REAL" = "$(pwd -P)" ] || OTHER_FOLDER=1

OWN_NODE=~/.local/share/beast-dash/node/bin
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || true)"
if [ "${NODE_MAJOR:-0}" -lt 18 ] && [ -x "$OWN_NODE/node" ]; then export PATH="$OWN_NODE:$PATH"; fi

if [ "${1:-}" = "--update" ]; then
  if [ -n "$OTHER_FOLDER" ]; then
    echo "The dashboard service runs from $SERVICE_DIR, not from $REPO."
    echo "Run the update from the folder the service runs from: cd $SERVICE_DIR && ./install.sh --update"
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
  BD_UPDATED=1 exec ./install.sh ${NO_SUDO:+--no-sudo}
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
    echo "The dashboard service runs from $SERVICE_DIR, this folder is $REPO."
    if has_state .; then
      echo "Both folders have their own state (settings, sessions, logins): ask the user which one to keep."
      echo "  ./install.sh --move   run from here with the state of $SERVICE_DIR (this folder's state/ is moved to state-backups/ first)"
      echo "  ./install.sh --keep   run from here with this folder's own state/ ($SERVICE_DIR is left as it is)"
    else
      echo "Its state (settings, sessions, logins) lives in $SERVICE_DIR/state, and installing here would start with an empty one."
      echo "To update the dashboard: cd $SERVICE_DIR && ./install.sh --update"
      echo "To move it to this folder and copy that state over: ./install.sh --move"
    fi
    exit 1
  fi
fi

NODE="$(command -v node || true)"
[ -n "$NODE" ] || { echo "node not found in PATH (install Node 18+; nvm users: run this from a shell where 'node' works)"; exit 1; }
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 18 ] || { echo "Node $NODE_MAJOR is too old — 18+ required"; exit 1; }
NODE_DIR="$(dirname "$NODE")"
command -v tmux >/dev/null || { echo "tmux is required (sudo apt install tmux)"; exit 1; }

log "systemd user services (node: $NODE, repo: $REPO)"
mkdir -p ~/.config/systemd/user
sed -e "s#__NODE_DIR__#$NODE_DIR#g" -e "s#__REPO__#$REPO#g" beast-dash.service > ~/.config/systemd/user/beast-dash.service
systemctl --user disable --now beast-term.service 2>/dev/null || true
rm -f ~/.config/systemd/user/beast-term.service
bin/whisper-unit.sh
systemctl --user daemon-reload
systemctl --user enable beast-dash.service >/dev/null
systemctl --user restart beast-dash.service
tmux set-environment -g -u NODE_ENV 2>/dev/null || true

log "Claude Code hooks (session state on the cards)"
node bin/install-hooks.js

log "agent rules for Claude Code and the same rules and skills for Codex logins (optional, see docs/guide/agent-rules.md)"
node bin/agent-rules.js --ask || { rc=$?; [ "$rc" = 130 ] && exit 130; echo "agent rules skipped, see docs/guide/agent-rules.md"; }

log "linger (the services keep running without an active login session)"
if [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null || true)" = yes ]; then
  echo "  already on"
elif [ -n "$NO_SUDO" ]; then
  echo "  run this yourself: sudo loginctl enable-linger $USER"
else
  sudo loginctl enable-linger "$USER"
fi

if [ -n "${BD_UPDATED:-}" ]; then
  log "firewall: left as the install set it"
elif command -v tailscale >/dev/null && command -v ufw >/dev/null; then
  log "ufw: allow everything in on tailscale0 (dashboard + project ports reachable from your devices)"
  if [ -n "$NO_SUDO" ]; then
    echo "  run this yourself: sudo ufw allow in on tailscale0 comment 'tailnet: beast-dash + dev ports'"
  else
    sudo ufw allow in on tailscale0 comment 'tailnet: beast-dash + dev ports' >/dev/null
    sudo ufw status | grep -i tailscale0 || true
  fi
else
  log "no tailscale/ufw — skipping the firewall step (reach the dashboard over localhost or an SSH tunnel)"
fi

log "optional tools"
for t in socat docker tailscale git jq; do command -v "$t" >/dev/null && printf "  %-10s ok\n" "$t" || printf "  %-10s missing (sudo apt install %s)\n" "$t" "$t"; done

sleep 1.5
PORT="$(node -e "console.log(require('./lib/settings').get().port)")"
log "status"
systemctl --user --no-pager status beast-dash.service | head -5 || true
if command -v tailscale >/dev/null; then
  IP="$(tailscale ip -4 2>/dev/null | head -1 || true)"
  NAME="$(tailscale status --json 2>/dev/null | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{console.log(JSON.parse(d).Self.DNSName.replace(/\.$/,""))}catch{console.log("")}})')"
  printf '\n\033[1;32mBeast Code: http://%s:%s\033[0m' "${IP:-127.0.0.1}" "$PORT"
  [ -n "$NAME" ] && printf '   (also http://%s:%s)' "$NAME" "$PORT"
  printf '\n\n'
else
  printf '\n\033[1;32mBeast Code: http://127.0.0.1:%s\033[0m   (from another machine: ssh -L %s:localhost:%s <server>)\n\n' "$PORT" "$PORT" "$PORT"
fi
DEV_CHECK="$(node -e "const s=require('./lib/settings').get(),d=require('./lib/discovery');d.scan().then(p=>console.log(s.firstRun?'first':d.devRootIssue(s.devRoot,p.length)||'ok',s.devRoot))" || true)"
case "$DEV_CHECK" in
  first\ *) printf 'Open it and follow the four steps: sign in, projects folder, first chat, phone.\n\n' ;;
  missing\ *) printf '\033[1;31mWARNING: the projects folder %s does not exist, so the dashboard will show no projects.\033[0m\n         Nothing was lost: set Settings > Connection > Projects folder.\n\n' "${DEV_CHECK#* }" ;;
  empty\ *) printf '\033[1;31mWARNING: the projects folder %s has no projects, so the dashboard will show none.\033[0m\n         Nothing was lost: set Settings > Connection > Projects folder.\n\n' "${DEV_CHECK#* }" ;;
esac
[ -z "${BD_UPDATED:-}" ] || echo "Updated. Features listed under Removed in docs/guide/whats-new.md were removed on purpose: do not restore them."
[ -z "${BD_UPDATED:-}" ] || echo "The release is already tested: do not run the tests, bin/check.sh or bin/gate.sh here."
[ -z "${BD_UPDATED:-}" ] || echo "Open the dashboard: Help shows what's new."
