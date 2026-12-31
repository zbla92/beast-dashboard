#!/usr/bin/env bash
# check.sh [base] — the check before a commit: node --check on the .js files changed since base (default main), then every unit test (bin/tests.js).
# All of them, because a test also covers what it reaches through other files or reads as text. bin/gate.sh stays the check before a merge.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
BASE="$(git merge-base "${1:-main}" HEAD)" || exit 2
{ git diff --name-only -z --diff-filter=d "$BASE" -- '*.js' && git ls-files -z --others --exclude-standard -- '*.js'; } | xargs -0 -r -P8 -n1 node --check || { echo "tests: FAIL node --check"; exit 1; }
exec node bin/tests.js
