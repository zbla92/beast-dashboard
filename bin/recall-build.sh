#!/usr/bin/env bash
set -eu
REPO="$(cd "$(dirname "$0")/.." && pwd)"
CARGO="${CARGO:-$(command -v cargo || echo "$HOME/.cargo/bin/cargo")}"
[ -x "$CARGO" ] || { echo "cargo is not installed: https://rustup.rs" >&2; exit 1; }
cd "$REPO/recall" && "$CARGO" build --release
echo "built $REPO/recall/target/release/beast-recall: restart the dashboard to use it"
