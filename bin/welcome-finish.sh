#!/usr/bin/env bash
# welcome-finish.sh — the last step of the one-command install: runs the steps that need your password, after showing
# each command and asking. Takes the ids of the steps that are still open from bin/welcome.js and knows only the ones
# in docs/guide/one-command-install.md.
#
#   bin/welcome-finish.sh
main() {
  set -euo pipefail
  PRODUCT="Beast Code"
  unset CDPATH
  cd "$(dirname "$0")/.."
  FOLDER="$PWD"
  NODE_HOME="$HOME/.local/share/beast-dash/node"
  NEXT="To go on with these steps later: cd $FOLDER && bin/welcome-finish.sh"
  SAID="" TMP=""

  stop() {
    SAID=1
    printf '%s\n' "$2" >&2
    exit "$1"
  }

  on_exit() {
    local code=$?
    trap - EXIT
    trap '' INT
    [ -z "$TMP" ] || rm -rf "$TMP"
    if [ "$code" -ne 0 ] && [ -z "$SAID" ]; then
      printf '%s\n' "$NEXT" >&2
      code=1
    fi
    exit "$code"
  }

  interrupted() {
    echo
    stop 130 "$NEXT"
  }

  offer() {
    local shown="$1" answer=""
    shift
    printf '\n  %s\n' "$shown"
    printf 'Run it? [y/N] '
    read -r answer </dev/tty || echo
    case "$answer" in
      [Yy] | [Yy][Ee][Ss]) ;;
      *) return 1 ;;
    esac
    "$@" </dev/tty || { printf 'That did not finish. To run it later:\n  %s\n' "$shown"; return 1; }
  }

  install_tailscale() {
    TMP="$(mktemp -d "${TMPDIR:-/tmp}/beast-dash.XXXXXX")" || return 1
    curl -fsSL --proto '=https' --proto-redir '=https' --retry 2 -o "$TMP/tailscale.sh" https://tailscale.com/install.sh || return 1
    sh "$TMP/tailscale.sh"
  }

  step() {
    if [ "$(uname -s)" = Darwin ] && [ "$1" != https ]; then
      printf 'Skipped a step that is not for a Mac: %s\n' "$1"
      return 0
    fi
    case "$1" in
      tailscale-up | https)
        if ! command -v tailscale >/dev/null 2>&1; then
          printf 'Skipped %s: Tailscale is not installed.\n' "$1"
          return 0
        fi
        ;;
    esac
    case "$1" in
      tailscale-install) offer "curl -fsSL https://tailscale.com/install.sh | sh" install_tailscale || true ;;
      tailscale-up) offer "sudo tailscale up --qr --timeout 300s" sudo tailscale up --qr --timeout 300s || true ;;
      ufw-tailnet)
        if offer "sudo ufw allow in on tailscale0 comment 'tailnet: beast-dash + dev ports'" sudo ufw allow in on tailscale0 comment 'tailnet: beast-dash + dev ports'; then
          : > state/welcome-ufw-done
        fi
        ;;
      https)
        printf '\nFirst turn on HTTPS Certificates at https://login.tailscale.com/admin/dns.\n'
        [ "$(uname -s)" = Darwin ] || echo "The next command uses sudo for tailscale cert and tailscale serve."
        offer "bin/enable-https.sh" bin/enable-https.sh || true
        ;;
      *) printf 'Skipped an unknown step: %s\n' "$1" ;;
    esac
  }

  wait_for_tailnet() {
    local ip port until
    ip="$(tailscale ip -4 2>/dev/null </dev/null | head -1 || true)"
    [ -n "$ip" ] || return 0
    port="$(node -p 'require("./lib/settings").get().port' 2>/dev/null </dev/null || true)"
    [ -n "$port" ] || return 0
    printf '\nWaiting for %s on http://%s:%s\n' "$PRODUCT" "$ip" "$port"
    until=$((SECONDS + 30))
    while [ "$SECONDS" -lt "$until" ]; do
      if curl -s -o /dev/null --max-time 2 "http://$ip:$port/" </dev/null; then return 0; fi
      sleep 1
    done
    echo "It does not answer there yet."
  }

  trap on_exit EXIT
  trap interrupted INT
  PATH="$HOME/.local/bin:$PATH"
  if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'Number(process.versions.node.split(".")[0]) >= 18' 2>/dev/null </dev/null || true)" != true ]; then
    PATH="$NODE_HOME/bin:$PATH"
  fi
  export PATH

  (: </dev/tty) 2>/dev/null || stop 2 "No terminal to ask in. In a terminal: cd $FOLDER && bin/welcome-finish.sh"
  local pending="" id
  if [ -f state/welcome.json ]; then
    pending="$(node bin/welcome.js report --json </dev/null | node -e 'for (const { id } of JSON.parse(require("fs").readFileSync(0, "utf8")).pending) console.log(String(id).replace(/[^a-z0-9-]/gi, "?").slice(0, 40))')"
  fi
  if [ -n "$pending" ]; then
    echo "These steps need your password. Each command is shown first."
    while IFS= read -r id <&3; do step "$id"; done 3<<<"$pending"
    wait_for_tailnet
  fi
  echo
  node bin/welcome.js report </dev/null
}
main "$@"
