#!/bin/sh
input=$(cat)
case "$input" in
  *git*commit*|*git*push*) printf '%s' "$input" | node "$(dirname "$0")/plan" check ;;
esac
exit 0
