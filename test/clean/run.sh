#!/usr/bin/env bash
# Usage: test/clean/run.sh [ubuntu24|ubuntu22|debian12|fedora ...]   (no argument: all four, two at a time)
# Installs the last commit on bare containers. LOGS=<dir> keeps the transcripts there, REBUILD=1 rebuilds the images.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
top="$(git -C "$here" rev-parse --show-toplevel)"

base() {
  case "$1" in
    ubuntu24) echo ubuntu:24.04 ;;
    ubuntu22) echo ubuntu:22.04 ;;
    debian12) echo debian:12 ;;
    fedora) echo fedora:latest ;;
    *) echo "unknown image: $1" >&2; return 1 ;;
  esac
}

[ $# -gt 0 ] || set -- ubuntu24 ubuntu22 debian12 fedora
for name; do base "$name" >/dev/null; done

for name; do
  if [ -n "${REBUILD:-}" ] || ! docker image inspect "bdclean-$name" >/dev/null 2>&1; then
    file=Dockerfile.apt
    [ "$name" != fedora ] || file=Dockerfile.dnf
    echo "building bdclean-$name"
    docker build -q -t "bdclean-$name" --build-arg "BASE=$(base "$name")" -f "$here/$file" "$here" >/dev/null
  fi
done

work="$(mktemp -d "${TMPDIR:-/tmp}/bdclean.XXXXXX")"
logs="${LOGS:-${TMPDIR:-/tmp}/bdclean-logs}"
mkdir -p "$logs"
cleanup() {
  docker ps -aq --filter "name=^bdclean-$$-" | xargs -r docker rm -f -v >/dev/null
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

git init -q --bare "$work/repo.git"
git -C "$work/repo.git" fetch -q "$top" HEAD:refs/heads/main
git -C "$work/repo.git" symbolic-ref HEAD refs/heads/main
git -C "$work/repo.git" show main:bootstrap.sh > "$work/install"
echo "installing commit $(git -C "$work/repo.git" rev-parse --short main), transcripts in $logs"

printf '%s\n' "$@" | BDCLEAN_RUN="$$" BDCLEAN_SRC="$work" BDCLEAN_LOGS="$logs" xargs -P 2 -I{} node "$here/cases.js" {} && status=0 || status=1

echo
echo "image      result  case"
for name; do cat "$logs/$name/results" 2>/dev/null || echo "$name FAIL the cases did not run"; done
exit "$status"
