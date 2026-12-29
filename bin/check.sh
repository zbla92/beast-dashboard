#!/usr/bin/env bash
# check.sh [base] — quick check while working: node --check and the tests that belong to the files changed since base (default main).
# A test belongs to a changed file when it is that file or names it. bin/gate.sh stays the check before a merge.
set -u
cd "$(dirname "$0")/.." || exit 2
BASE="$(git merge-base "${1:-main}" HEAD)" || exit 2
mapfile -t CHANGED < <({ git diff --name-only --diff-filter=d "$BASE"; git ls-files --others --exclude-standard; } | sort -u)
JS=(); TESTS=()
for f in "${CHANGED[@]}"; do
  [[ "$f" == *.js ]] && JS+=("$f")
  name="$(basename "$f")"
  case "$f" in
    test/*.test.js) TESTS+=("$f") ;;
    server.js|lib/*|bin/*|public/*|term/*|test/fixtures/*|test/helpers.js) mapfile -t -O "${#TESTS[@]}" TESTS < <(grep -lE "[/'\"\`]${name%.js}(\.js)?['\"\`]" test/*.test.js) ;;
  esac
done
[ ${#JS[@]} = 0 ] || printf '%s\0' "${JS[@]}" | xargs -0 -P8 -n1 node --check || exit 1
[ ${#TESTS[@]} = 0 ] && { echo "check: ${#CHANGED[@]} changed files, no test names them"; exit 0; }
mapfile -t TESTS < <(printf '%s\n' "${TESTS[@]}" | sort -u)
echo "check: ${#CHANGED[@]} changed files, ${#TESTS[@]} test files"
OUT="$(mktemp)"; trap 'rm -f "$OUT"' EXIT
if node --test "${TESTS[@]}" > "$OUT" 2>&1; then echo "ok    $(sed -n 's/^ℹ pass //p' "$OUT") passed"; else sed -n '/^✖ failing tests:/,$p' "$OUT"; exit 1; fi
