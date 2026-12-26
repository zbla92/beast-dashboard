#!/usr/bin/env bash
# bootstrap.sh — the one-command install: checks the machine, installs what is missing after asking, downloads the
# dashboard, signs in to Claude Code and opens the welcome chat, which installs the service and reports.
# Safe to run again: an existing install is offered the update, an interrupted one goes on where it stopped.
# The contract is docs/guide/one-command-install.md.
#
#   curl -fsSL <where this file is served> | bash
#
#   BD_DIR=~/beast-dash      the folder to install into
#   BD_REPO_URL=<url>        what to clone
#   BD_REF=main              the branch to clone
#   BD_CLAUDE_BIN=<program>  the Claude Code program to use
#   BD_NO_CLAUDE=1           plain questions instead of the sign-in and the welcome chat
main() {
  set -euo pipefail
  PRODUCT="Beast Code"
  REPO="${BD_REPO_URL:-https://github.com/zbla92/beast-dashboard.git}"
  REF="${BD_REF:-main}"
  FOLDER="${BD_DIR:-$HOME/beast-dash}"
  NODE_LINE=26
  NODE_HOME="$HOME/.local/share/beast-dash/node"
  NEXT="It stopped before it was done. Running this command again is safe and goes on from here."
  SAID="" TMP="" CLONE_TMP="" NODE_TMP="" MANAGER="" NODE_FROM=""
  ME="$(id -un)"
  OS="$(uname -s)"
  INSTALLER=./install.sh
  [ "$OS" != Darwin ] || INSTALLER=./install-mac.sh

  has() { type -P "$1" >/dev/null 2>&1; }

  stop() {
    SAID=1
    printf '%s\n' "$2" >&2
    exit "$1"
  }

  on_exit() {
    local code=$?
    trap - EXIT
    trap '' INT
    for left in "$TMP" "$CLONE_TMP" "$NODE_TMP"; do
      [ -z "$left" ] || rm -rf "$left"
    done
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

  ask() {
    local answer="" hint="[y/N]"
    [ "$2" = n ] || hint="[Y/n]"
    printf '%s %s ' "$1" "$hint"
    read -r answer </dev/tty || { echo; return 1; }
    case "${answer:-$2}" in
      [Yy] | [Yy][Ee][Ss]) return 0 ;;
      *) return 1 ;;
    esac
  }

  run() {
    printf '  %s\n' "$*"
    "$@" </dev/tty
  }

  download() { curl -fsSL --proto '=https' --proto-redir '=https' --retry 2 -o "$2" "$1" </dev/null; }

  short() {
    case "$1" in
      "$HOME"/*) printf '%s%s' '~' "${1#"$HOME"}" ;;
      *) printf '%s' "$1" ;;
    esac
  }

  node_ok() {
    local major
    major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null </dev/null || true)"
    case "$major" in '' | *[!0-9]*) return 1 ;; esac
    [ "$major" -ge 18 ]
  }

  use_own_node() {
    if ! node_ok && [ -x "$NODE_HOME/bin/node" ]; then PATH="$NODE_HOME/bin:$PATH"; fi
  }

  preflight() {
    if ! (: </dev/tty) 2>/dev/null; then
      stop 2 "No terminal to ask in. By hand: git clone $REPO ~/beast-dash && cd ~/beast-dash && $INSTALLER"
    fi
    if [ "$(id -u)" -eq 0 ]; then
      echo "The dashboard runs commands for your chats, so it must not run as root."
      echo "The new user needs sudo: usermod -aG sudo <name>  (on Fedora and Arch the group is wheel)"
      stop 3 "Run this as a normal user: adduser <name>, log in as that user over SSH, then run this command again."
    fi
    if [ "$OS" = Darwin ]; then
      if ! has brew; then
        echo "Homebrew is missing. Its own install command, and then the steps it prints at the end:"
        echo "  /bin/bash -c \"\$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)\""
        stop 3 "Install Homebrew with the command above, then run this command again."
      fi
      return 0
    fi
    local system=""
    [ "$OS" != Linux ] || system="$(LC_ALL=C systemctl is-system-running 2>/dev/null </dev/null || true)"
    case "$system" in
      '' | offline) stop 3 "This needs Linux with systemd, or macOS. On WSL, turn systemd on first, then run this command again." ;;
    esac
    if ! systemctl --user show-environment >/dev/null 2>&1 </dev/null; then
      stop 3 "Log in directly as $ME, over SSH or on the machine and not with su, then run this command again."
    fi
  }

  service_folder() {
    local file
    if [ "$OS" = Darwin ]; then
      file="$HOME/Library/LaunchAgents/com.beastdash.dash.plist"
      [ -f "$file" ] || return 0
      plutil -extract WorkingDirectory raw -o - "$file" 2>/dev/null ||
        sed -n '/<key>WorkingDirectory<\/key>/s#.*<string>\(.*\)</string>.*#\1#p' "$file" | head -1
    else
      file="$HOME/.config/systemd/user/beast-dash.service"
      [ -f "$file" ] || return 0
      sed -n 's/^WorkingDirectory=//p' "$file" | head -1
    fi
  }

  update() {
    echo "$PRODUCT is already installed in $1."
    use_own_node
    cd "$1"
    if ask "Update now?" y; then
      "$INSTALLER" --update </dev/tty
    else
      echo "To update later: cd $1 && $INSTALLER --update"
    fi
    finish
    exit 0
  }

  is_clone() { [ -d "$1/.git" ] && [ -f "$1/beast-dash.service" ] && [ -f "$1/bin/welcome.js" ]; }

  applied_at() { grep -Eq "\"appliedAt\": *$2" "$1/state/welcome.json" 2>/dev/null; }

  unfinished() { is_clone "$1" && applied_at "$1" null; }

  check_folder() {
    case "$FOLDER" in
      \~/*) FOLDER="$HOME/${FOLDER#??}" ;;
      /*) ;;
      *) FOLDER="$PWD/$FOLDER" ;;
    esac
    while [ "${FOLDER%/}" != "$FOLDER" ]; do FOLDER="${FOLDER%/}"; done
    case "$FOLDER" in
      '' | *[[:space:]\"\'\\\$\`\&\#%]*) stop 4 "The service cannot run from '$FOLDER'. Pick a path without spaces and special characters: BD_DIR=~/another-folder, then run this command again." ;;
    esac
    if [ -e "$FOLDER" ] || [ -L "$FOLDER" ]; then
      is_clone "$FOLDER" || stop 4 "$(short "$FOLDER") already has something else in it. Pick another folder: BD_DIR=~/another-folder, then run this command again."
    fi
  }

  find_manager() {
    if [ "$OS" = Darwin ]; then MANAGER=brew
    elif has apt-get; then MANAGER=apt
    elif has dnf; then MANAGER=dnf
    elif has pacman; then MANAGER=pacman
    fi
  }

  packaged_node_ok() {
    local version=""
    case "$MANAGER" in
      brew) return 0 ;;
      apt) version="$(LC_ALL=C apt-cache policy nodejs 2>/dev/null </dev/null | sed -n 's/^ *Candidate: *//p' || true)" ;;
      dnf) version="$(LC_ALL=C dnf -q repoquery --latest-limit=1 --qf '%{version}\n' nodejs 2>/dev/null </dev/null | grep '^[0-9]' | head -1 || true)" ;;
      pacman) version="$(LC_ALL=C pacman -Si nodejs 2>/dev/null </dev/null | sed -n 's/^Version *: *//p' | head -1 || true)" ;;
    esac
    version="${version#*:}"
    version="${version%%.*}"
    case "$version" in '' | *[!0-9]*) return 1 ;; esac
    [ "$version" -ge 18 ]
  }

  package_command() {
    case "$MANAGER" in
      brew) echo "brew install $1" ;;
      apt) echo "sudo apt-get install -y $1" ;;
      dnf) echo "sudo dnf install -y $1" ;;
      pacman) echo "sudo pacman -S --needed --noconfirm $1" ;;
      *) echo "install the $1 package" ;;
    esac
  }

  node_package() { if [ "$MANAGER" = brew ]; then echo node; else echo nodejs; fi; }

  lingers() { [ "$(loginctl show-user "$ME" -p Linger --value 2>/dev/null </dev/null || true)" = yes ]; }

  ready() {
    case "$1" in
      "Node 18+") node_ok ;;
      "Claude Code") has "${BD_CLAUDE_BIN:-claude}" ;;
      "after logout") [ "$OS" = Darwin ] || lingers ;;
      *) has "$1" ;;
    esac
  }

  fix_for() {
    case "$1" in
      "Node 18+")
        if [ "$NODE_FROM" = package ]; then package_command "$(node_package)"
        else echo "Node $NODE_LINE from https://nodejs.org into $(short "$NODE_HOME")"; fi ;;
      "Claude Code")
        if [ -n "${BD_CLAUDE_BIN:-}" ]; then echo "BD_CLAUDE_BIN must be the path of a program"
        else echo "curl -fsSL https://claude.ai/install.sh | bash"; fi ;;
      "after logout") echo "sudo loginctl enable-linger $ME" ;;
      *) package_command "$1" ;;
    esac
  }

  all_ready() {
    local name
    for name in git curl tmux "Node 18+" "Claude Code" "after logout"; do
      ready "$name" || return 1
    done
  }

  show_needs() {
    local name found missing
    for name in git curl tmux "Node 18+" "Claude Code" "after logout"; do
      found=found missing=missing
      if [ "$name" = "after logout" ]; then
        [ "$OS" != Darwin ] || continue
        found=on missing=off
      fi
      if ready "$name"; then printf '  %-14s%s\n' "$name" "$found"
      else printf '  %-14s%-10s%s\n' "$name" "$missing" "$(fix_for "$name")"; fi
    done
  }

  needs_package() {
    local name
    for name in git curl tmux; do
      has "$name" || return 0
    done
    [ "$NODE_FROM" = package ] && ! node_ok
  }

  by_hand() {
    local name
    echo "The commands to run by hand:"
    if [ "$MANAGER" = apt ] && needs_package; then echo "  sudo apt-get update"; fi
    for name in git curl tmux "Node 18+" "Claude Code" "after logout"; do
      if ready "$name"; then continue; fi
      if [ "$name" = "Node 18+" ] && [ "$NODE_FROM" != package ]; then echo "  install Node 18 or newer: https://nodejs.org/en/download"
      else echo "  $(fix_for "$name")"; fi
    done
    stop 5 "Run the commands above yourself, then run this command again."
  }

  install_packages() {
    case "$MANAGER" in
      brew) run brew install "$@" ;;
      apt)
        run sudo apt-get update || echo "  The package lists could not be refreshed. Going on with the old ones."
        run sudo apt-get install -y "$@"
        ;;
      dnf) run sudo dnf install -y "$@" ;;
      pacman) run sudo pacman -S --needed --noconfirm "$@" ;;
      *) return 1 ;;
    esac
  }

  sha256() {
    if has sha256sum; then sha256sum "$1"; else shasum -a 256 "$1"; fi
  }

  install_node() {
    local arch line sum file version actual
    [ "$OS" = Linux ] || return 1
    case "$(uname -m)" in
      x86_64 | amd64) arch=x64 ;;
      aarch64 | arm64) arch=arm64 ;;
      *) echo "  There is no Node download for this processor."; return 1 ;;
    esac
    echo "  Downloading Node $NODE_LINE from https://nodejs.org"
    download "https://nodejs.org/dist/latest-v$NODE_LINE.x/SHASUMS256.txt" "$TMP/SHASUMS256.txt" || return 1
    line="$(grep -E "^[0-9a-f]{64}  node-v$NODE_LINE\.[0-9]+\.[0-9]+-linux-$arch\.tar\.gz\$" "$TMP/SHASUMS256.txt" | head -1 || true)"
    [ -n "$line" ] || { echo "  The list of Node downloads is not what was expected."; return 1; }
    sum="${line%% *}"
    file="${line##* }"
    version="${file#node-}"
    version="${version%%-*}"
    download "https://nodejs.org/dist/$version/$file" "$TMP/$file" || return 1
    actual="$(sha256 "$TMP/$file")" || return 1
    if [ "${actual%% *}" != "$sum" ]; then
      echo "  The checksum of the Node download is wrong, so it was not unpacked."
      return 1
    fi
    mkdir -p "${NODE_HOME%/*}" || return 1
    NODE_TMP="$(mktemp -d "${NODE_HOME%/*}/.node.XXXXXX")" || return 1
    mkdir "$NODE_TMP/node" || return 1
    tar -xzf "$TMP/$file" -C "$NODE_TMP/node" --strip-components 1 </dev/null || return 1
    "$NODE_TMP/node/bin/node" -v >/dev/null 2>&1 </dev/null || { echo "  Node $NODE_LINE does not run on this system."; return 1; }
    rm -rf "$NODE_HOME" || return 1
    mv "$NODE_TMP/node" "$NODE_HOME" || return 1
    use_own_node
  }

  install_claude() {
    [ -z "${BD_CLAUDE_BIN:-}" ] || return 1
    echo "  curl -fsSL https://claude.ai/install.sh | bash"
    download https://claude.ai/install.sh "$TMP/claude.sh" || return 1
    bash "$TMP/claude.sh" </dev/null
  }

  install_needs() {
    local name
    set --
    for name in git curl tmux; do
      has "$name" || set -- "$@" "$name"
    done
    if [ "$NODE_FROM" = package ] && ! node_ok; then set -- "$@" "$(node_package)"; fi
    if [ $# -gt 0 ]; then install_packages "$@" || return 1; fi
    hash -r
    if ! node_ok; then install_node || return 1; fi
    if ! ready "Claude Code"; then install_claude || return 1; fi
    hash -r
    if ! ready "after logout"; then run sudo loginctl enable-linger "$ME" || return 1; fi
    all_ready
  }

  check_needs() {
    use_own_node
    find_manager
    if ! node_ok; then
      NODE_FROM=download
      if packaged_node_ok; then NODE_FROM=package; fi
    fi
    show_needs
    if all_ready; then
      echo "Everything it needs is here."
      return 0
    fi
    if ! has sudo; then
      if needs_package && [ "$MANAGER" != brew ] || ! ready "after logout"; then
        echo "There is no sudo here."
        by_hand
      fi
    fi
    ask "Install what is missing?" n || by_hand
    TMP="$(mktemp -d "${TMPDIR:-/tmp}/beast-dash.XXXXXX")"
    install_needs || by_hand
  }

  clone() {
    [ ! -e "$FOLDER" ] || return 0
    echo "Downloading to $(short "$FOLDER")"
    mkdir -p "$(dirname "$FOLDER")"
    CLONE_TMP="$(mktemp -d "$(dirname "$FOLDER")/.beast-dash.XXXXXX")"
    GIT_TERMINAL_PROMPT=0 git clone --quiet --branch "$REF" -- "$REPO" "$CLONE_TMP/repo" </dev/null
    is_clone "$CLONE_TMP/repo" || stop 1 "BD_REPO_URL or BD_REF does not hold $PRODUCT with this installer. Correct it, then run this command again."
    mv "$CLONE_TMP/repo" "$FOLDER"
  }

  signed_in() { env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN "$CLAUDE" auth status >/dev/null 2>&1 </dev/null; }

  sign_in() {
    if signed_in; then
      echo "Claude Code is signed in."
      return 0
    fi
    echo "Claude Code is not signed in. It needs a paid Claude plan or an Anthropic Console account; the free plan does not work."
    echo "Ctrl+C skips the sign-in. For a Console account skip it, run claude auth login --console yourself, then run this command again."
    trap : INT
    "$CLAUDE" auth login </dev/tty || true
    trap interrupted INT
    signed_in
  }

  applied() { [ -n "$(service_folder)" ] && applied_at . '"'; }

  has_pending() {
    [ -f state/welcome.json ] || return 1
    node bin/welcome.js report --json 2>/dev/null </dev/null |
      node -e 'process.exitCode = JSON.parse(require("fs").readFileSync(0, "utf8")).pending.length ? 0 : 1' 2>/dev/null
  }

  finish() {
    has_pending || return 0
    local code=0
    trap : INT
    bin/welcome-finish.sh </dev/tty || code=$?
    trap interrupted INT
    [ "$code" -eq 0 ] || { SAID=1; exit "$code"; }
  }

  plain_questions() {
    local code=0
    node bin/welcome.js plain </dev/tty || code=$?
    [ "$code" -ne 130 ] || interrupted
    [ "$code" -eq 0 ] || stop 1 "$NEXT"
    finish
  }

  welcome_chat() {
    local terminal
    terminal="$(stty -g </dev/tty 2>/dev/null || true)"
    echo "Claude Code opens now. It may first ask for a theme and whether you trust this folder: choose Yes there, the choice it starts on is No and exits. If it then waits silently, type: start"
    trap : INT
    "$CLAUDE" --model sonnet --permission-mode default --system-prompt-file bin/welcome-prompt.md --allowedTools "Bash(node bin/welcome.js:*)" -- "Start the $PRODUCT welcome." </dev/tty || true
    trap interrupted INT
    [ -z "$terminal" ] || stty "$terminal" </dev/tty 2>/dev/null || true
    echo
    node bin/welcome.js report </dev/null || true
    if applied; then
      finish
      return 0
    fi
    echo
    ask "The welcome stopped before the setup was done. Answer the questions here instead?" y || stop 1 "$NEXT"
    plain_questions
  }

  path_hint() {
    local what="" folders=""
    if [ -x "$HOME/.local/bin/claude" ]; then
      case ":$1:" in
        *":$HOME/.local/bin:"*) ;;
        *) what="claude" folders="\$HOME/.local/bin:" ;;
      esac
    fi
    if [ "$(type -P node || true)" = "$NODE_HOME/bin/node" ]; then
      case ":$1:" in
        *":$NODE_HOME/bin:"*) ;;
        *) what="${what:+$what and }the bd-* commands" folders="$folders\$HOME${NODE_HOME#"$HOME"}/bin:" ;;
      esac
    fi
    [ -n "$folders" ] || return 0
    printf '\n%s\n' "To use $what in new terminals, add this to your shell profile: export PATH=\"$folders\$PATH\""
  }

  trap on_exit EXIT
  trap interrupted INT
  exec </dev/null
  local first_path="$PATH" installed
  PATH="$HOME/.local/bin:$PATH"
  export PATH

  preflight
  echo "This sets up $PRODUCT on this machine. It asks before it installs anything."
  installed="$(service_folder)"
  if [ -n "$installed" ] && [ -d "$installed" ]; then
    if ! unfinished "$installed"; then update "$installed"; fi
    echo "The setup in $installed was not finished. Going on with it."
    FOLDER="$installed"
  fi
  check_folder
  check_needs
  clone
  CLAUDE="$(type -P "${BD_CLAUDE_BIN:-claude}")"
  case "$CLAUDE" in /*) ;; *) CLAUDE="$PWD/$CLAUDE" ;; esac
  cd "$FOLDER"
  if [ "${BD_NO_CLAUDE:-}" = 1 ]; then
    plain_questions
  elif sign_in; then
    welcome_chat
  else
    echo "Not signed in. Going on with plain questions; the dashboard offers the sign-in again."
    plain_questions
  fi
  path_hint "$first_path"
}
main "$@"
