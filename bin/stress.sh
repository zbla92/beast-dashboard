#!/usr/bin/env bash
# stress.sh [port] — small stress check, not part of bin/gate.sh. Takes under a minute.
#   1. boots an isolated copy of the working tree (temp dir, own state/, HOME and tmux socket, BD_TEST=1: loopback only)
#   2. loads it, then drops bursts of connections, /api/events streams included (bin/stress-load.js)
#   3. reports requests/s, p95 latency, errors, RSS and open files before and after
# Never touches the live dashboard (its port and state/). Exit code 0 = no errors and open files back to the start.
set -u
REPO="$(cd "$(dirname "$0")/.." && pwd)"
NODE="$(node -p process.execPath)"
PORT="${1:-$("$NODE" -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')}"
LIVE="$("$NODE" -e 'try{console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).port||8787)}catch{console.log(8787)}' "$REPO/state/settings.json")"
[ "$PORT" = "$LIVE" ] && { echo "stress: $LIVE is the live dashboard — pick another port" >&2; exit 2; }
(exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && { echo "stress: something already listens on $PORT — pick another port" >&2; exit 2; }

PID=; LOAD=
TMP="$(mktemp -d /tmp/bd-stress-XXXX)"
cleanup() {
  [ -n "$LOAD" ] && kill "$LOAD" 2>/dev/null
  if [ -n "$PID" ]; then
    kill "$PID" 2>/dev/null
    for _ in $(seq 1 30); do kill -0 "$PID" 2>/dev/null || break; sleep 0.1; done
    kill -9 "$PID" 2>/dev/null
  fi
  local sock="$TMP/run/tmux-$(id -u)/default"
  [ -S "$sock" ] && env -u TMUX tmux -S "$sock" kill-server 2>/dev/null
  rm -rf "$TMP"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

APP="$TMP/app"; HM="$TMP/home"; SKH="$TMP/skills-home"
mkdir -p "$APP/state" "$HM" "$SKH/.claude" "$TMP/run" && chmod 700 "$TMP/run"
(cd "$REPO" && tar --exclude=./state --exclude=./state-backups --exclude=./.git --exclude=./whisper/.venv -cf - .) | (cd "$APP" && tar -xf -)
printf '{"port": %s, "autoExpose": false}\n' "$PORT" > "$APP/state/settings.json"
PLANS="$TMP/plans-store"; cp -r "$APP/test/fixtures/plans/store" "$PLANS"

echo "== boot isolated copy on 127.0.0.1:$PORT"
(cd "$APP" && exec env -i HOME="$HM" PATH="$(dirname "$NODE"):$PATH" LANG="${LANG:-C.UTF-8}" TMUX_TMPDIR="$TMP/run" XDG_RUNTIME_DIR="$TMP/run" DBUS_SESSION_BUS_ADDRESS="unix:path=$TMP/run/none" \
  BD_TEST=1 BEAST_PLANS_DIR="$PLANS" BD_SPECIALISTS_DIR="$TMP/specialists" BD_SKILLS_HOME="$SKH" BD_PROVIDERS_FILE="$TMP/providers.json" FAKE_AUTH_DIR="$TMP/fake-auth" "$NODE" server.js > "$TMP/server.log" 2>&1) & PID=$!
disown "$PID"
up() { curl -sf -m 2 "http://127.0.0.1:$PORT/api/version" >/dev/null 2>&1; }
for _ in $(seq 1 100); do up && break; kill -0 "$PID" 2>/dev/null || break; sleep 0.1; done
if ! up || ! kill -0 "$PID" 2>/dev/null; then echo "FAIL  server did not come up"; tail -20 "$TMP/server.log" | sed 's/^/      /'; exit 1; fi
echo "ok    server up (pid $PID)"

FAIL=0
"$NODE" "$REPO/bin/stress-load.js" "$PORT" "$PID" & LOAD=$!
wait "$LOAD" || FAIL=1
LOAD=
if grep -qiE 'TypeError|ReferenceError|SyntaxError|UnhandledPromise|EMFILE|uncaught|unhandled' "$TMP/server.log"; then FAIL=1; echo "FAIL  errors in server log:"; grep -iE 'TypeError|ReferenceError|SyntaxError|UnhandledPromise|EMFILE|uncaught|unhandled' "$TMP/server.log" | head -5 | sed 's/^/      /'; fi
echo
[ $FAIL = 0 ] && echo "STRESS GREEN" || echo "STRESS RED"
exit $FAIL
