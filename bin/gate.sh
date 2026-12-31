#!/usr/bin/env bash
# gate.sh <port> — pre-merge check for this repo.
#   1. node --check on every .js
#   2. boots an isolated copy of the working tree (temp dir, own state/, BD_TEST=1: loopback only, no Anthropic
#      limits polling, no push, no scheduler, no auto-expose) on <port>
#   3. every API route must answer 200 + valid JSON
#   4. the page must load with every f-*.js / f-*.css stamped (?v=) and served
# Never touches the live dashboard (its port and state/). Exit code 0 = green.
set -u
PORT="${1:?usage: bin/gate.sh <port>}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
LIVE="$(node -e 'try{console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).port||8787)}catch{console.log(8787)}' "$REPO/state/settings.json")"
[ "$PORT" = "$LIVE" ] && { echo "gate: $LIVE is the live dashboard — pick another port" >&2; exit 2; }
(exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && { echo "gate: something already listens on $PORT — pick another port" >&2; exit 2; }
FAIL=0; fail() { echo "FAIL  $*"; FAIL=1; }; ok() { echo "ok    $*"; }

echo "== syntax"
if (cd "$REPO" && find server.js lib public bin test -name '*.js' -not -path '*/node_modules/*' -print0 | xargs -0 -P8 -n1 node --check) 2>/tmp/gate-$$.err; then ok "node --check"; else fail "node --check"; head -20 /tmp/gate-$$.err | sed 's/^/      /'; fi

echo "== unit tests"
if (cd "$REPO" && node bin/tests.js > /tmp/gate-$$.unit 2>&1); then ok "$(tail -1 /tmp/gate-$$.unit)"; grep '^FLAKY' /tmp/gate-$$.unit | sed 's/^/      /'; else fail "unit tests"; grep -E '^✖|^FLAKY|Error|expected|actual|^tests:' /tmp/gate-$$.unit | head -20 | sed 's/^/      /'; fi

echo "== boot isolated copy on 127.0.0.1:$PORT"
TMP="$(mktemp -d /tmp/bd-gate-XXXX)"
(cd "$REPO" && tar --exclude=./state --exclude=./state-backups --exclude=./.git --exclude=./whisper/.venv -cf - .) | (cd "$TMP" && tar -xf -)
mkdir -p "$TMP/state" "$TMP/tmux" && chmod 700 "$TMP/tmux" && printf '{"port": %s, "autoExpose": false}\n' "$PORT" > "$TMP/state/settings.json"
node -e 'const fs=require("fs"),f=process.argv[1],s=(()=>{try{return JSON.parse(fs.readFileSync(f,"utf8"))}catch{return {}}})();const r=(tmux,n,specialist)=>({tmux,account:"personal",sessionId:"00000000-0000-4000-8000-00000000000"+n,cwd:process.argv[2],transcriptPath:null,state:"idle",since:Date.now(),firstSeen:Date.now(),mode:"chat",specialist});s["claude-spec-gate-bot"]=r("claude-spec-gate-bot",1,"gate-bot");s["claude-chat-gate-plain"]=r("claude-chat-gate-plain",2,null);s["claude-spec-gate-writer"]=r("claude-spec-gate-writer",3,"gate-writer");s["claude-spec-gate-lost"]=r("claude-spec-gate-lost",4,null);fs.writeFileSync(f,JSON.stringify(s))' "$TMP/state/claude-sessions.json" "$TMP"
PLANS="$TMP/plans-store"; cp -r "$TMP/test/fixtures/plans/store" "$PLANS"
SKH="$TMP/skills-home"; mkdir -p "$SKH/.claude"
SOCK="$TMP/tmux/tmux-$(id -u)/default"; mkdir -m 700 "$TMP/tmux/tmux-$(id -u)"
env -u TMUX -u TMUX_PANE tmux -S "$SOCK" -f /dev/null new-session -d -s claude-chat-gate-plain 'sleep 3600' 2>/dev/null
(cd "$TMP" && unset TMUX TMUX_PANE && TMUX_TMPDIR="$TMP/tmux" BD_TEST=1 BEAST_PLANS_DIR="$PLANS" BD_SPECIALISTS_DIR="$TMP/specialists" BD_SKILLS_HOME="$SKH" BD_PROVIDERS_FILE="$TMP/providers.json" FAKE_AUTH_DIR="$TMP/fake-auth" FAKE_SCAN_MS=1500 exec node server.js > "$TMP/server.log" 2>&1) & PID=$!
cleanup() { kill "$PID" 2>/dev/null; sleep 0.3; kill -9 "$PID" 2>/dev/null; wait "$PID" 2>/dev/null; [ -S "$SOCK" ] && env -u TMUX tmux -S "$SOCK" kill-server 2>/dev/null; rm -rf "$TMP"; rm -f /tmp/gate-$$.*; }
trap cleanup EXIT
B="http://127.0.0.1:$PORT"
for _ in $(seq 1 120); do curl -sf -m 2 "$B/api/version" >/dev/null 2>&1 && break; kill -0 $PID 2>/dev/null || break; sleep 0.5; done
if ! curl -sf -m 2 "$B/api/version" >/dev/null 2>&1; then fail "server did not come up"; tail -20 "$TMP/server.log" | sed 's/^/      /'; exit 1; fi
ok "server up (pid $PID)"

echo "== API"
get() { curl -s -m 30 -o /tmp/gate-$$.body -w '%{http_code} %{content_type}' "$B$1"; }
json() { # path [allowed-status…]
  local p="$1"; shift; local allowed="${*:-200}"; local r code; r="$(get "$p")"; code="${r%% *}"
  if ! [[ " $allowed " == *" $code "* ]]; then fail "GET $p -> $code $(head -c 200 /tmp/gate-$$.body)"; return 1; fi
  node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' /tmp/gate-$$.body 2>/dev/null || { fail "GET $p -> not JSON"; return 1; }
  ok "GET $p -> $code"
}
jq_() { node -e "const d=JSON.parse(require('fs').readFileSync('/tmp/gate-$$.body','utf8')); const r=($1); if (r != null) console.log(r)" 2>/dev/null; }
json /api/state; STATE="$(cat /tmp/gate-$$.body)"
GITP="$(printf '%s' "$STATE" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); const p=d.projects.find(p=>p.isGit); console.log(p?p.id:"")')"
CLS="$(printf '%s' "$STATE" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log((d.runtime.sessions.find(s=>s.claude&&s.name.startsWith("claude-"))||{}).name||"")')"
json "/api/plans?v=2"
[ "$(jq_ 'd.plans.some(p=>p.id==="demo-app/search-v2"&&p.repoDir==="demo-app"&&Array.isArray(p.sessions))')" = true ] && ok "plans v2 summary lists the fixture plan" || fail "plans v2 summary shape"
json "/api/plan/demo-app/search-v2"
[ "$(jq_ 'd.id==="demo-app/search-v2"&&d.phases.length>0&&Array.isArray(d.timeline)')" = true ] && ok "plans v2 detail shape" || fail "plans v2 detail shape"
ARCH="$(ls "$PLANS/demo-app/_archive" | head -1)"
json "/api/plan/demo-app/_archive/$ARCH"
json "/api/plan/demo-app/nope" 404
for bad in "demo-app/%2e%2e" "%2e%2e/%2e%2e/etc" "demo-app/..%2f..%2f..%2fetc" "%2e%2e%2f%2e%2e/x" "demo-app/search-v2/../x/y/z"; do
  r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' "$B/api/plan/$bad")"; [ "$r" = 404 ] && ok "plan traversal $bad -> 404" || fail "plan traversal $bad -> $r"
done
r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' --path-as-is "$B/api/plan/../../../etc/passwd")"; [[ "$r" == 4* ]] && ok "plan raw traversal -> $r" || fail "plan raw traversal -> $r"
curl -s -N -m 4 "$B/api/events" > /tmp/gate-$$.sse 2>/dev/null & SSEPID=$!
sleep 1; printf '\n' >> "$PLANS/demo-app/search-v2/events.jsonl"; wait $SSEPID 2>/dev/null
grep -q 'event: plan' /tmp/gate-$$.sse && grep -q '"id":"demo-app/search-v2"' /tmp/gate-$$.sse && ok "SSE event: plan after a plan change" || fail "no plan event on /api/events"
curl -s -N -m 10 --compressed -D /tmp/gate-$$.hdr "$B/api/events" > /tmp/gate-$$.ssez 2>/dev/null & SSEPID=$!
ssez() { for _ in $(seq 1 20); do grep -q "^event: $1" /tmp/gate-$$.ssez && return 0; sleep 0.1; done; return 1; }
ssez state && grep -qi '^content-encoding: gzip' /tmp/gate-$$.hdr && ok "SSE with gzip: state within 2 s" || fail "no state event within 2 s on the gzip /api/events"
printf '\n' >> "$PLANS/demo-app/search-v2/events.jsonl"
ssez plan && ok "SSE with gzip: a plan change arrives within 2 s" || fail "the gzip /api/events is not flushed after an event"
kill $SSEPID 2>/dev/null; wait $SSEPID 2>/dev/null
curl -s -N -m 1 -D /tmp/gate-$$.hdr -o /dev/null "$B/api/events"
grep -qi '^content-type: text/event-stream' /tmp/gate-$$.hdr && ! grep -qi '^content-encoding' /tmp/gate-$$.hdr && ok "SSE without accept-encoding stays plain" || fail "SSE without accept-encoding: $(head -c 300 /tmp/gate-$$.hdr)"
pa() { local d="$1"; shift; curl -s -m 15 -o /tmp/gate-$$.body -w '%{http_code}' -X POST -H 'content-type: application/json' "$@" -d "$d" "$B/api/plan-answer"; }
for c in '404 {"id":"demo-app/nope","q":"q1","text":"x"}' '404 {"id":"../../etc","q":"q1","text":"x"}' '404 {"id":5,"q":"q1","text":"x"}' \
         "400 {\"id\":\"demo-app/_archive/$ARCH\",\"q\":\"q1\",\"text\":\"x\"}" '409 {"id":"demo-app/search-v2","q":"1;rm","text":"x"}' \
         '400 {"id":"demo-app/search-v2","q":"q1","text":"a\nb"}' '400 {"id":"demo-app/search-v2","q":"q1","text":"  "}' '409 {"id":"demo-app/search-v2","q":"q99","text":"x"}'; do
  want="${c%% *}"; r="$(pa "${c#* }")"; [ "$r" = "$want" ] && ok "POST plan-answer ${c#* } -> $r" || fail "POST plan-answer ${c#* } -> $r (want $want) $(head -c 200 /tmp/gate-$$.body)"
done
for h in "Origin: https://evil.example" "Sec-Fetch-Site: cross-site"; do
  r="$(pa '{"id":"demo-app/search-v2","q":"q1","text":"x"}' -H "$h")"; [ "$r" = 403 ] && ok "POST plan-answer with $h -> 403" || fail "POST plan-answer with $h -> $r"
done
r="$(pa '{"id":"demo-app/search-v2","q":"q1","text":"--plan=x copy them"}' -H "Origin: $B")"
if [ "$r" = 200 ] && [ "$(jq_ 'd.ok===true&&d.id==="demo-app/search-v2"')" = true ] && tail -1 "$PLANS/demo-app/search-v2/events.jsonl" | grep -q '"type":"answer","q":"q1","text":"--plan=x copy them"'; then ok "POST plan-answer records the answer through bin/plan"; else fail "POST plan-answer -> $r $(head -c 200 /tmp/gate-$$.body)"; fi
r="$(pa '{"id":"demo-app/search-v2","q":"q1","text":"again"}')"; [ "$r" = 409 ] && [ "$(jq_ 'd.error')" = "no open question q1" ] && ok "POST plan-answer twice -> 409 no open question" || fail "POST plan-answer twice -> $r $(head -c 200 /tmp/gate-$$.body)"
pl() { local ep="$1" d="$2"; shift 2; curl -s -m 15 -o /tmp/gate-$$.body -w '%{http_code}' -X POST -H 'content-type: application/json' "$@" -d "$d" "$B/api/plan-$ep"; }
for ep in finish archive keep continue restore; do
  for d in '{"id":"demo-docs/nope"}' '{"id":"../../etc"}' '{"id":5}' '{}'; do
    r="$(pl "$ep" "$d")"; [ "$r" = 404 ] && ok "POST plan-$ep $d -> 404" || fail "POST plan-$ep $d -> $r $(head -c 200 /tmp/gate-$$.body)"
  done
  wrong='{"id":"demo-docs/release-notes"}'; right="{\"id\":\"demo-app/_archive/$ARCH\"}"
  [ "$ep" = restore ] || { wrong="$right"; right='{"id":"demo-docs/release-notes"}'; }
  r="$(pl "$ep" "$wrong")"; [ "$r" = 400 ] && ok "POST plan-$ep $wrong -> 400" || fail "POST plan-$ep $wrong -> $r $(head -c 200 /tmp/gate-$$.body)"
  for h in "Origin: https://evil.example" "Sec-Fetch-Site: cross-site"; do
    r="$(pl "$ep" "$right" -H "$h")"; [ "$r" = 403 ] && ok "POST plan-$ep with $h -> 403" || fail "POST plan-$ep with $h -> $r"
  done
done
for ep in step complete; do
  for d in '{"id":"demo-docs/nope"}' '{"id":"../../etc"}' '{"id":5}' '{}'; do
    r="$(pl "$ep" "$d")"; [ "$r" = 404 ] && ok "POST plan-$ep $d -> 404" || fail "POST plan-$ep $d -> $r $(head -c 200 /tmp/gate-$$.body)"
  done
  d="{\"id\":\"demo-app/_archive/$ARCH\",\"task\":\"T1\",\"done\":true}"
  r="$(pl "$ep" "$d")"; [ "$r" = 400 ] && ok "POST plan-$ep archived id -> 400" || fail "POST plan-$ep archived id -> $r $(head -c 200 /tmp/gate-$$.body)"
  for h in "Origin: https://evil.example" "Sec-Fetch-Site: cross-site"; do
    r="$(pl "$ep" '{"id":"demo-docs/style-guide","task":"T1","done":true}' -H "$h")"; [ "$r" = 403 ] && ok "POST plan-$ep with $h -> 403" || fail "POST plan-$ep with $h -> $r"
  done
done
json /api/plan/demo-docs/release-notes
[ "$(jq_ 'd.finished===true&&d.status==="finished"&&!("changed" in d)&&!("autoArchiveAt" in d)')" = true ] && ok "finished plan has no auto-archive fields" || fail "finished plan fields"
for i in 1 2; do
  r="$(pl finish '{"id":"demo-docs/old-cleanup"}' -H "Origin: $B")"
  [ "$r" = 200 ] && [ "$(jq_ 'd.ok===true&&d.id==="demo-docs/old-cleanup"')" = true ] && grep -q '^status: finished$' "$PLANS/demo-docs/old-cleanup/plan.md" && ok "POST plan-finish run $i -> finished" || fail "POST plan-finish run $i -> $r $(head -c 200 /tmp/gate-$$.body)"
done
r="$(pl archive '{"id":"demo-docs/release-notes"}' -H "Origin: $B")"
FOLDER="$(jq_ 'd.id.split("/").pop()')"
[ "$r" = 200 ] && [ "$(jq_ 'd.id.startsWith("demo-docs/_archive/")')" = true ] && [ -f "$PLANS/demo-docs/_archive/$FOLDER/plan.md" ] && [ ! -e "$PLANS/demo-docs/release-notes" ] && ok "POST plan-archive -> $FOLDER" || fail "POST plan-archive -> $r $(head -c 200 /tmp/gate-$$.body)"
cp -r "$PLANS/demo-docs/_archive/$FOLDER" "$PLANS/demo-docs/release-notes"
r="$(pl restore "{\"id\":\"demo-docs/_archive/$FOLDER\"}" -H "Origin: $B")"; [ "$r" = 409 ] && ok "POST plan-restore on a taken topic -> 409" || fail "POST plan-restore on a taken topic -> $r $(head -c 200 /tmp/gate-$$.body)"
rm -rf "$PLANS/demo-docs/release-notes"
r="$(pl restore "{\"id\":\"demo-docs/_archive/$FOLDER\"}" -H "Origin: $B")"
[ "$r" = 200 ] && [ "$(jq_ 'd.ok===true&&d.id==="demo-docs/release-notes"')" = true ] && grep -q '^status: finished$' "$PLANS/demo-docs/release-notes/plan.md" && [ ! -e "$PLANS/demo-docs/_archive/$FOLDER" ] && ok "POST plan-restore -> finished again" || fail "POST plan-restore -> $r $(head -c 200 /tmp/gate-$$.body)"
for c in '409 {"id":"demo-docs/release-notes","task":"T99","done":true}' '409 {"id":"demo-docs/release-notes","task":"1;rm","done":true}' '400 {"id":"demo-docs/release-notes","task":"T1","done":"yes"}'; do
  want="${c%% *}"; r="$(pl step "${c#* }")"; [ "$r" = "$want" ] && ok "POST plan-step ${c#* } -> $r" || fail "POST plan-step ${c#* } -> $r (want $want) $(head -c 200 /tmp/gate-$$.body)"
done
r="$(pl step '{"id":"demo-docs/release-notes","task":"T1","done":false}' -H "Origin: $B")"
[ "$r" = 200 ] && grep -q '^status: active$' "$PLANS/demo-docs/release-notes/plan.md" && grep -q '^- \[ \] T1 ' "$PLANS/demo-docs/release-notes/plan.md" && ok "POST plan-step untick -> open, plan active" || fail "POST plan-step untick -> $r $(head -c 200 /tmp/gate-$$.body)"
r="$(pl step '{"id":"demo-docs/release-notes","task":"T1","done":true}' -H "Origin: $B")"
[ "$r" = 200 ] && grep -q '^status: finished$' "$PLANS/demo-docs/release-notes/plan.md" && ok "POST plan-step tick -> done, plan finished" || fail "POST plan-step tick -> $r $(head -c 200 /tmp/gate-$$.body)"
r="$(pl complete '{"id":"demo-docs/release-notes"}' -H "Origin: $B")"
[ "$r" = 200 ] && [ "$(jq_ 'd.id.startsWith("demo-docs/_archive/")')" = true ] && [ ! -e "$PLANS/demo-docs/release-notes" ] && ok "POST plan-complete -> archived" || fail "POST plan-complete -> $r $(head -c 200 /tmp/gate-$$.body)"
json /api/worktrees
[ -n "$GITP" ] && json "/api/worktrees/$GITP"
if [ -n "$GITP" ]; then
  json "/api/paths/$GITP"
  [ "$(jq_ 'Array.isArray(d.paths)&&d.paths.length>0&&typeof d.truncated==="boolean"')" = true ] && ok "GET /api/paths lists files" || fail "GET /api/paths -> $(head -c 200 /tmp/gate-$$.body)"
  r=""; for q in '..%2F..%2Fetc%2Fpasswd' 'a%00b' '%2Fetc%2Fpasswd'; do r="$r $(curl -s -m 5 -o /dev/null -w '%{http_code}' "$B/api/read/$GITP?path=$q") $(curl -s -m 5 -o /dev/null -w '%{http_code}' "$B/api/download/$GITP?path=$q")"; done
  [ "$r" = " 400 400 400 400 400 404" ] && ok "read / download outside the root -> refused" || fail "read / download outside the root ->$r"
fi
r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{"id":"gate-nope","path":"x","text":"x","create":true}' "$B/api/savefile") $(curl -s -m 5 -o /dev/null -w '%{http_code}' "$B/api/paths/gate-nope")"
[ "$r" = "404 404" ] && ok "savefile / paths unknown project -> 404" || fail "savefile / paths unknown project -> $r"
json "/api/usage/models?days=7"
json "/api/usage/history"
json "/api/procs"
json "/api/analytics"
[ "$(jq_ 'd.ready===false&&Array.isArray(d.kpis)&&d.kpis.length===0&&d.progress.total===0')" = true ] && ok "analytics is not ready on an empty state" || fail "analytics shape on an empty state"
json "/api/analytics/kpi/K3?days=7"
[ "$(jq_ 'd.id==="K3"&&d.ready===false&&d.days===7&&d.daily.length===0')" = true ] && ok "analytics drill-down is not ready on an empty state" || fail "analytics drill-down shape on an empty state"
json "/api/analytics/kpi/K99" 404
[ "$(jq_ 'd.error')" = "unknown kpi" ] && ok "analytics drill-down of an unknown id -> unknown kpi" || fail "analytics unknown kpi error"
for p in /api/analytics /api/analytics/kpi/K3; do
  r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' -H 'Sec-Fetch-Site: cross-site' "$B$p")"; [ "$r" = 403 ] && ok "GET $p cross-site -> 403" || fail "GET $p cross-site -> $r"
done
if [ -n "$CLS" ]; then json "/api/subagents/$CLS" 200 404; else ok "no claude session for /api/subagents"; fi
json "/api/history-last?id=gate-nope" 404
json "/api/turn-diff?session=claude-gate-nope&top=%2Ftmp&file=a.txt" 404
json "/api/turn-diff?session=_known&top=%2Ftmp" 404
[ "$(jq_ 'd.error')" = "no open turn" ] && ok "GET turn-diff without an open turn -> no open turn" || fail "GET turn-diff -> $(head -c 200 /tmp/gate-$$.body)"
r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{"id":"nope","path":"/"}' "$B/api/worktree-remove")"
[ "$r" = 404 ] && ok "POST worktree-remove unknown project -> 404" || fail "POST worktree-remove unknown project -> $r"
r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{"session":"claude-gate-nope","target":{"kind":"root"}}' "$B/api/chat-move")"
[ "$r" = 404 ] && ok "POST chat-move unknown session -> 404" || fail "POST chat-move unknown session -> $r"
json /api/problems
json /api/whats-new
[ "$(jq_ 'typeof d.version==="string"&&d.fresh===false&&d.seen==="4.2.1"&&Array.isArray(d.sections)&&d.sections.length>0')" = true ] && ok "GET /api/whats-new -> version, seen, sections" || fail "GET /api/whats-new shape -> $(head -c 200 /tmp/gate-$$.body)"
r="$(curl -s -m 5 -o /tmp/gate-$$.body -w '%{http_code}' -X POST "$B/api/whats-new/seen") $(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'Sec-Fetch-Site: cross-site' "$B/api/whats-new/seen")"
[ "$r" = "200 403" ] && [ "$(jq_ 'd.pending===false&&d.seen===d.version')" = true ] && ok "POST whats-new/seen -> 200 and seen, cross-site -> 403" || fail "POST whats-new/seen -> $r $(head -c 200 /tmp/gate-$$.body)"
fr() { local op="$1"; shift; curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' "$@" -d '{"path":"~/gate-first-run"}' "$B/api/first-run/$op"; }
r="$(fr folder) $(fr finish) $(fr folder -H 'Sec-Fetch-Site: cross-site') $(fr folder -H 'Origin: https://evil.example')"
[ "$r" = "409 409 403 403" ] && [ ! -e "$HOME/gate-first-run" ] && ok "POST first-run/* on a set up install -> 409, foreign origin -> 403, nothing made" || fail "POST first-run/* -> $r"
json /api/setup
[ "$(SKH="$SKH" jq_ 'd.features.map(f=>f.id).join()==="plans,pastedGuard,autoResume,autoRestore,claudeAutoUpdate,chatAutoUpgrade"&&d.features.every(f=>f.label&&typeof f.on==="boolean")&&d.rules.length===1&&d.rules[0].file===process.env.SKH+"/.claude/CLAUDE.md"&&Object.values(d.rules[0].sets).join()==="absent,absent,absent,absent"&&d.prefs.clearAfter==="step"&&d.prefs.maxSubagents===0&&d.scan.state==="idle"')" = true ] && ok "GET /api/setup -> features, rules of the test home only, prefs, idle scan" || fail "GET /api/setup shape -> $(head -c 300 /tmp/gate-$$.body)"
sa() { local d="$1"; shift; curl -s -m 15 -o /tmp/gate-$$.body -w '%{http_code}' -X POST -H 'content-type: application/json' "$@" -d "$d" "$B/api/setup/apply"; }
for d in '{"action":"feature:nope:on"}' '{"action":"rules:code:update"}' '{"action":"pref:maxSubagents:9"}' '{"action":"feature:plans:on:x"}' '{}' '[]'; do
  r="$(sa "$d")"; [ "$r" = 400 ] && ok "POST setup/apply $d -> 400" || fail "POST setup/apply $d -> $r $(head -c 200 /tmp/gate-$$.body)"
done
for h in "Origin: https://evil.example" "Sec-Fetch-Site: cross-site"; do
  r="$(sa '{"action":"rules:prefs:install"}' -H "$h")"; [ "$r" = 403 ] && ok "POST setup/apply with $h -> 403" || fail "POST setup/apply with $h -> $r"
done
[ ! -e "$SKH/.claude/CLAUDE.md" ] && ok "a blocked setup/apply writes nothing" || fail "a blocked setup/apply wrote $SKH/.claude/CLAUDE.md"
r="$(sa '{"action":"pref:maxSubagents:3"}')"; [ "$r" = 200 ] && [ "$(jq_ 'd.prefs.maxSubagents===3&&Array.isArray(d.log)&&d.rules[0].sets.prefs==="absent"')" = true ] && ok "POST setup/apply pref:maxSubagents:3 -> 200, prefs not added" || fail "POST setup/apply pref -> $r $(head -c 200 /tmp/gate-$$.body)"
r="$(sa '{"action":"rules:prefs:install"}')"; [ "$r" = 200 ] && [ "$(jq_ 'd.rules[0].sets.prefs==="current"&&d.log.length===1')" = true ] && grep -q 'Run at most 3 subagents' "$SKH/.claude/CLAUDE.md" && ok "POST setup/apply rules:prefs:install -> written in the test home" || fail "POST setup/apply rules -> $r $(head -c 200 /tmp/gate-$$.body)"
r="$(sa '{"action":"feature:autoRestore:on"}')"; [ "$r" = 200 ] && [ "$(jq_ 'd.features.find(f=>f.id==="autoRestore").on===true')" = true ] && ok "POST setup/apply feature:autoRestore:on -> 200 and on" || fail "POST setup/apply feature -> $r $(head -c 200 /tmp/gate-$$.body)"
json /api/state
[ "$(jq_ 'd.settings.prefs.maxSubagents===3&&d.settings.prefs.clearAfter==="step"&&d.settings.autoRestore===true')" = true ] && ok "state settings carry the prefs" || fail "state settings.prefs -> $(jq_ 'JSON.stringify(d.settings.prefs)')"
[ "$(jq_ 'JSON.stringify(d.setupScan)===JSON.stringify({state:"idle",at:null,version:null})')" = true ] && ok "state carries an idle setupScan" || fail "state setupScan -> $(jq_ 'JSON.stringify(d.setupScan)')"
mem() { curl -s -m 15 -o /tmp/gate-$$.body -w '%{http_code}' -H 'content-type: application/json' "$@"; }
r="$(mem -d '{"q":"drip valve"}' "$B/api/memory/passages")"; [ "$r" = 503 ] || [ "$r" = 403 ] && ok "memory passages without the index -> $r" || fail "memory/passages -> $r"
r="$(mem "$B/api/history?q=valve")"; [ "$r" = 200 ] && [ "$(jq_ 'd.inside===false&&d.loading===false&&Array.isArray(d.items)')" = true ] && ok "history search without the index looks at names only" || fail "history?q -> $r $(head -c 200 /tmp/gate-$$.body)"
r="$(mem "$B/api/history-places?file=/nowhere.jsonl&q=valve")"; [ "$r" = 200 ] && [ "$(jq_ 'd.uuids.length===0')" = true ] && ok "history-places of an unknown file is empty" || fail "history-places -> $r $(head -c 200 /tmp/gate-$$.body)"
r="$(mem -d '{"memoryScope":"everyone"}' "$B/api/settings")"; [ "$r" != 200 ] || [ "$(jq_ '!!d.error')" = true ] && ok "settings refuse an unknown memoryScope" || fail "settings memoryScope -> $r"
for h in "Origin: https://evil.example" "Sec-Fetch-Site: cross-site"; do
  r="$(mem -H "$h" -d '{"q":"valve"}' "$B/api/memory/passages")"; [ "$r" = 403 ] && ok "POST memory with $h -> 403" || fail "POST memory with $h -> $r"
done
printf '<p>gate</p><script>document.title="x"</script>' > "$TMP/gate-show.html"
r="$(BEAST_DASH_PORT="$PORT" "$TMP/bin/bd-show" "$TMP/gate-show.html" --title Gate | tail -1)"
SHOW="$(sed -n 's/^!\[Gate\](show:\([a-z0-9]\{16\}\).*)$/\1/p' <<< "$r")"
[ -n "$SHOW" ] && ok "bd-show keeps a page and prints its line" || fail "bd-show -> $r"
r="$(curl -s -m 15 -D /tmp/gate-$$.hdr -o /tmp/gate-$$.body -w '%{http_code}' "$B/api/show/$SHOW")"
[ "$r" = 200 ] && grep -q '<p>gate</p>' /tmp/gate-$$.body && grep -qi '^content-security-policy: sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; default-src .none.' /tmp/gate-$$.hdr && ! grep -qi 'allow-same-origin\|^access-control-allow-origin' /tmp/gate-$$.hdr && ok "GET show -> the page, sandboxed, with no network" || fail "GET show -> $r"
for p in "${SHOW}x" "$SHOW.png" "..%2f..%2fsettings" "%2e%2e/settings.json" "$SHOW/x"; do r="$(mem --path-as-is "$B/api/show/$p")"; [ "$r" = 404 ] && ok "GET show/$p -> 404" || fail "GET show/$p -> $r"; done
r="$(mem -d '{"html":"","title":"x"}' "$B/api/show")"; [ "$r" = 400 ] && ok "POST show without a page -> 400" || fail "POST show without a page -> $r"
for h in "Origin: null" "Origin: https://evil.example" "Sec-Fetch-Site: cross-site"; do
  r="$(mem -H "$h" -d '{"html":"<p>x</p>","title":"x"}' "$B/api/show")"; [ "$r" = 403 ] && ok "POST show with $h -> 403" || fail "POST show with $h -> $r"
done
ss() { curl -s -m 15 -o /tmp/gate-$$.body -w '%{http_code}' -X POST "$@" "$B/api/setup/scan"; }
for h in "Origin: https://evil.example" "Sec-Fetch-Site: cross-site"; do
  r="$(ss -H "$h")"; [ "$r" = 403 ] && ok "POST setup/scan with $h -> 403" || fail "POST setup/scan with $h -> $r"
done
r="$(ss) $(jq_ 'd.scan.state')"; r2="$(ss) $(jq_ 'd.error')"
[ "$r" = "200 running" ] && ok "POST setup/scan -> 200 running (fake claude)" || fail "POST setup/scan -> $r"
[ "$r2" = "409 a scan is already running" ] && ok "POST setup/scan while one runs -> 409" || fail "POST setup/scan twice -> $r2"
for _ in $(seq 1 40); do curl -s -m 5 -o /tmp/gate-$$.body "$B/api/setup"; [ "$(jq_ 'd.scan.state')" = running ] || break; sleep 0.25; done
[ "$(jq_ 'd.scan.state==="done"&&d.scan.summary==="Fake scan."&&d.scan.items.length===1&&d.scan.items[0].action==="feature:plans:on"&&typeof d.scan.version==="string"&&typeof d.scan.at==="number"')" = true ] && ok "GET /api/setup shows the finished scan, the action that was not offered dropped" || fail "GET /api/setup scan -> $(jq_ 'JSON.stringify(d.scan)')"
json /api/state
[ "$(jq_ 'd.setupScan.state==="done"&&Object.keys(d.setupScan).join()==="state,at,version"')" = true ] && ok "state carries setupScan done" || fail "state setupScan -> $(jq_ 'JSON.stringify(d.setupScan)')"
r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{"text":"x","kind":"gate-nope"}' "$B/api/problem") $(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{}' "$B/api/problem/gate-nope/seen")"
{ [ "$r" = "400 404" ] || [ "$r" = "400 403" ]; } && ok "POST problem bad kind -> 400, seen unknown report -> 404, or 403 from inside a chat" || fail "POST problem / seen -> $r"
r=""; for a in save logged-in; do r="$r $(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{"values":{"GATE_KEY":"made-up"}}' "$B/api/problem/gate-nope/$a")"; done
{ [ "$r" = " 404 404" ] || [ "$r" = " 403 403" ]; } && ok "POST problem save / logged-in on an unknown card -> 404, or 403 from inside a chat" || fail "POST problem save / logged-in ->$r"
r=""; for a in save logged-in; do r="$r $(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'Sec-Fetch-Site: cross-site' -H 'content-type: application/json' -d '{}' "$B/api/problem/gate-nope/$a")"; done
[ "$r" = " 403 403" ] && ok "POST problem save / logged-in from another site -> 403" || fail "POST problem save / logged-in cross-site ->$r"
out="$(BEAST_DASH_PORT="$PORT" "$TMP/bin/bd-report" --list 2>&1)"; rc=$?
[ $rc = 0 ] && [ "$out" = "no reports" ] && ok "bd-report --list on a fresh state -> no reports" || fail "bd-report --list -> rc=$rc $out"
r=""; for d in '{"text":"x","cwd":"/etc"}' '{"text":"x","cwd":"relative/dir"}' '{"text":"x","cwd":"/nope/gate-gone"}' '{"empty":true,"cwd":7}'; do r="$r $(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d "$d" "$B/api/chat-new")"; done
[ "$r" = " 400 400 400 400" ] && ok "POST chat-new with a cwd outside the dev folder -> 400" || fail "POST chat-new bad cwd ->$r"
r=""; for d in '{"text":"x","target":{"kind":"root"},"model":"gate-nope"}' '{"text":"x","target":{"kind":"root"},"effort":"gate-nope"}' '{"empty":true,"target":{"kind":"root"},"model":7}'; do r="$r $(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d "$d" "$B/api/chat-new")"; done
[ "$r" = " 400 400 400" ] && ok "POST chat-new with an unknown model or effort -> 400" || fail "POST chat-new bad model ->$r"
out="$(cd / && BEAST_DASH_PORT="$PORT" "$TMP/bin/bd-chat" new --cwd /etc 'gate' 2>&1)"; rc=$?
[ $rc = 1 ] && [[ "$out" == *"inside the dev folder"* ]] && ok "bd-chat new outside the dev folder -> refused by the dashboard" || fail "bd-chat new /etc -> rc=$rc $out"
sp() { local p="$1" d="$2"; shift 2; curl -s -m 10 -o /tmp/gate-$$.body -w '%{http_code}' -X POST -H 'content-type: application/json' "$@" -d "$d" "$B/api/$p"; }
r="$(get /api/specialists)"
[[ "$r" == "200 application/json"* ]] && node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1]));process.exit(j.ok&&Array.isArray(j.specialists)&&j.specialists.length===0&&j.templates.some(t=>t.id==="writer")?0:1)' /tmp/gate-$$.body && ok "GET specialists -> empty list with templates" || fail "GET specialists -> $r $(head -c 200 /tmp/gate-$$.body)"
r="$(sp specialist '{"name":"gate-writer","template":"writer","model":"haiku"}')"
[ "$r" = 201 ] && grep -q '"name":"gate-writer"' /tmp/gate-$$.body && ok "POST specialist create -> 201" || fail "POST specialist create -> $r $(head -c 200 /tmp/gate-$$.body)"
UPD="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).specialist.updatedAt)' /tmp/gate-$$.body 2>/dev/null)"
r="$(sp specialist '{"name":"gate-writer"}') $(sp specialist '{"name":"Bad Name"}') $(sp specialist '{"name":"run"}') $(sp specialist '{"name":"gate-x","template":"nope"}')"
[ "$r" = "409 400 400 400" ] && ok "POST specialist duplicate -> 409, bad name / reserved / unknown template -> 400" || fail "POST specialist bad create -> $r"
r="$(get /api/specialist/gate-writer)"
[[ "$r" == "200 application/json"* ]] && grep -q '"instructions":' /tmp/gate-$$.body && ok "GET specialist/<name> -> profile with instructions" || fail "GET specialist/<name> -> $r"
r="$(sp specialist/gate-writer "{\"title\":\"Gate\",\"ifUpdatedAt\":\"$UPD\"}") $(sp specialist/gate-writer "{\"title\":\"Again\",\"ifUpdatedAt\":\"$UPD\"}") $(sp specialist/gate-writer '{"model":"bad model;x"}')"
[ "$r" = "200 409 400" ] && ok "POST specialist update -> 200, stale ifUpdatedAt -> 409, bad model -> 400" || fail "POST specialist update -> $r"
r="$(get /api/specialist/gate-nope | cut -d' ' -f1) $(get '/api/specialist/..%2F..%2Fetc' | cut -d' ' -f1) $(get /api/specialist/run/claude-spec-gate-nope-261111-0930 | cut -d' ' -f1) $(get '/api/specialist/gate-writer?runs=0' | cut -d' ' -f1) $(get /api/specialist/run/gate-bad-id | cut -d' ' -f1)"
[ "$r" = "404 400 404 400 400" ] && ok "GET specialist unknown -> 404, traversal -> 400, unknown run -> 404, bad runs / bad runId -> 400" || fail "GET specialist bad input -> $r"
r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' --path-as-is "$B/api/specialist/../../../etc/passwd")"; [[ "$r" == 4* ]] && ok "specialist raw traversal -> $r" || fail "specialist raw traversal -> $r"
head -c 100010 /dev/zero | tr '\0' 'a' | sed 's/^/{"text":"/;s/$/"}/' > /tmp/gate-$$.big
r="$(sp specialist/gate-writer/ask '{"text":"  "}') $(sp specialist/gate-writer/ask '{"text":"x","files":["relative.txt"]}') $(sp specialist/gate-writer/ask '{"text":"x","files":["/etc"]}') $(sp specialist/gate-writer/ask '{"text":"x","wait":"yes"}') $(sp specialist/gate-writer/ask '{"text":"x","extra":1}') $(curl -s -m 10 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -H 'Expect:' --data-binary @/tmp/gate-$$.big "$B/api/specialist/gate-writer/ask") $(sp specialist/gate-nope/ask '{"text":"x"}')"
[ "$r" = "400 400 400 400 400 413 404" ] && ok "POST specialist ask bad input -> 400, long text -> 413, unknown -> 404" || fail "POST specialist ask bad input -> $r"
r="$(sp specialist/gate-writer/teach '{"text":"  "}') $(sp specialist/gate-writer/teach '{"text":"x","files":["/etc/hosts"]}') $(sp specialist/gate-writer/teach '{"text":"x","callerCwd":"relative"}') $(sp specialist/gate-writer/ask '{"text":"x","callerCwd":"relative"}') $(sp specialist/gate-nope/teach '{"text":"x"}')"
[ "$r" = "400 400 400 400 404" ] && ok "POST specialist teach bad input / ask bad callerCwd -> 400, unknown -> 404" || fail "POST specialist teach bad input -> $r"
r="$(sp specialist/run/claude-spec-gate-nope-261111-0930/send '{"text":"x"}') $(sp specialist/gate-writer/nope '{}')"
[ "$r" = "404 404" ] && ok "POST specialist run send unknown -> 404, unknown route -> 404" || fail "POST specialist run send / unknown route -> $r"
r="$(sp specialist/gate-writer '{"title":"x"}' -H 'Origin: https://evil.example')"
[ "$r" = 403 ] && ok "POST specialist from a foreign Origin -> 403" || fail "POST specialist foreign Origin -> $r"
jq1() { node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1]));const v=('"$1"');process.stdout.write(String(v))' /tmp/gate-$$.body 2>/dev/null; }
r="$(sp specialist/gate-writer '{"instructions":"# Gate writer\n\nGate edit.\n"}')"
[ "$r" = 200 ] && ok "POST specialist instructions -> 200, committed to the bot history" || fail "POST specialist instructions -> $r $(head -c 200 /tmp/gate-$$.body)"
r="$(get /api/specialist/gate-writer/train/history | cut -d' ' -f1) $(jq1 'j.commits.map(c=>c.source).join(",")')"
START="$(jq1 'j.commits[j.commits.length-1].id')"; UPC="$(jq1 'j.commits[0].id')"
[ "$r" = "200 profile,start" ] && ok "GET train history -> profile and start commits" || fail "GET train history -> $r $(head -c 200 /tmp/gate-$$.body)"
r="$(get "/api/specialist/gate-writer/train/commit/$UPC" | cut -d' ' -f1) $(get /api/specialist/gate-writer/train/commit/0123456789abcdef | cut -d' ' -f1) $(get /api/specialist/gate-writer/train/commit/nothex | cut -d' ' -f1)"
[ "$r" = "200 404 400" ] && ok "GET train commit -> 200, unknown sha -> 404, bad sha -> 400" || fail "GET train commit -> $r"
r="$(sp specialist/gate-writer/train/undo "{\"commit\":\"$START\"}") $(sp specialist/gate-writer/train/undo '{"commit":"0123456789abcdef"}') $(sp specialist/gate-writer/train/undo "{\"commit\":\"$UPC\"}")"
[ "$r" = "400 404 201" ] && ! grep -q "Gate edit" "$TMP/specialists/gate-writer/CLAUDE.md" && ok "POST train undo start -> 400, unknown -> 404, profile edit -> 201 and the text is gone" || fail "POST train undo -> $r"
r="$(sp specialist/gate-writer/accesses '{"name":"GATE_TOKEN","value":"gate-s3cret-value","note":"gate"}') $(sp specialist/gate-writer/accesses '{"name":"bad name","value":"x"}') $(sp specialist/gate-writer/accesses '{"name":"GATE_X","value":"x","extra":1}')"
[ "$r" = "200 400 400" ] && ! grep -q 'gate-s3cret-value' /tmp/gate-$$.body && ok "POST accesses -> 200, bad name / unknown field -> 400" || fail "POST accesses -> $r"
r="$(get /api/specialist/gate-writer/accesses | cut -d' ' -f1) $(jq1 'j.accesses.map(a=>a.name).join(",")') $(stat -c %a "$TMP/specialists/gate-writer/.secrets" "$TMP/specialists/gate-writer/.secrets/accesses.json" | tr '\n' ' ')"
[ "$r" = "200 GATE_TOKEN 700 600 " ] && ! grep -q 'gate-s3cret-value' /tmp/gate-$$.body && [ "$(get /api/specialist/gate-writer | cut -d' ' -f1)" = 200 ] && ! grep -q 'gate-s3cret-value' /tmp/gate-$$.body && ! git -C "$TMP/specialists/gate-writer" log -p --all 2>/dev/null | grep -q 'gate-s3cret-value' && ok "GET accesses -> names only, .secrets 0700 / 0600, value not in the API or git" || fail "GET accesses -> $r"
held() { local r; r="$(sp "$1" "$2")"; echo "$r $(grep -c 'contains one of the bot' /tmp/gate-$$.body) $(grep -c 'gate-s3cret-value' /tmp/gate-$$.body)"; }
r="$(held hl-shell '{"session":"claude-spec-gate-writer","cmd":"curl -H gate-s3cret-value x"}'), $(held hl-answer '{"session":"claude-spec-gate-writer","rid":"r1","decision":"deny","message":"use gate-s3cret-value"}'), $(held hl-answer '{"session":"claude-spec-gate-writer","rid":"r1","decision":"allow","answers":{"Which one?":"gate-s3cret-value"}}'), $(held hl-shell '{"session":"claude-spec-gate-writer","cmd":"echo hi"}')"
{ [ "$r" = "409 1 0, 409 1 0, 409 1 0, 409 0 0" ] || [ "$r" = "409 1 0, 409 1 0, 409 1 0, 403 0 0" ]; } && ok "POST hl-shell / hl-answer on a bot chat holding a credential value -> 409, value not echoed; a plain command passes the check, or 403 from inside a chat" || fail "POST hl-shell / hl-answer credential check -> $r"
r="$(sp specialist/gate-writer/accesses/GATE_TOKEN/delete '') $(sp specialist/gate-writer/accesses/GATE_TOKEN/delete '') $(get /api/specialist/gate-nope/train/history | cut -d' ' -f1)"
[ "$r" = "200 404 404" ] && ok "POST accesses delete -> 200, again -> 404; unknown specialist train history -> 404" || fail "POST accesses delete / unknown -> $r"
r="$(sp specialist '{"name":"gate-scout","provider":"openai"}') $(sp specialist '{"name":"gate-scout","provider":"grok","model":"x"}') $(sp specialist '{"name":"gate-scout","provider":"openai","model":"gpt-5"}')"
[ "$r" = "400 400 201" ] && ok "POST specialist openai without model / reserved provider -> 400, with model -> 201" || fail "POST specialist provider -> $r $(head -c 200 /tmp/gate-$$.body)"
r="$(sp specialist/gate-scout/ask '{"text":"x"}')"
[ "$r" = 409 ] && grep -q '"no key for openai: ' /tmp/gate-$$.body && [ "$(get /api/specialist/gate-scout | cut -d' ' -f1)" = 200 ] && grep -q '"keyError":"no key for openai: ' /tmp/gate-$$.body && [ ! -e "$TMP/providers.json" ] && ok "POST specialist ask without a key -> 409 no key, GET shows keyError" || fail "POST specialist ask without a key -> $r $(head -c 200 /tmp/gate-$$.body)"
GSK="$SKH/.claude/skills/specialist-gate-writer/SKILL.md"
r="$(sp specialist/gate-writer/skill/sync '{"force":true}') $(jq1 'j.ok&&j.skill.name==="specialist-gate-writer"&&j.skill.accounts.map(a=>a.account+":"+a.state).join(",")') $(sp specialist/gate-writer/skill/sync '{"force":1}') $(sp specialist/gate-nope/skill/sync '{}')"
[ "$r" = "200 personal:ok 400 404" ] && grep -q "bd-bot --no-wait gate-writer" "$GSK" && [ ! -e "$SKH/.claude-company" ] && ok "POST specialist skill/sync -> trigger skill for a called bot, bad force -> 400, unknown -> 404" || fail "POST specialist skill/sync -> $r $(head -c 200 /tmp/gate-$$.body)"
r="$(sp specialist/gate-writer/archive '')"
[ "$r" = 200 ] && [ ! -e "$GSK" ] && grep -q '"archivedAs":"_archive/gate-writer-' /tmp/gate-$$.body && [ -d "$TMP/specialists/_archive" ] && [ "$(get /api/specialist/gate-writer | cut -d' ' -f1)" = 404 ] && ok "POST specialist archive -> moved to _archive" || fail "POST specialist archive -> $r $(head -c 200 /tmp/gate-$$.body)"
out="$(BEAST_DASH_PORT=1 "$TMP/bin/bd-ask" --list 2>&1)"; rc=$?
[ $rc = 3 ] && [[ "$out" == *"cannot reach the dashboard"* ]] && ok "bd-ask with no dashboard -> exit 3" || fail "bd-ask unreachable -> rc=$rc $out"
r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{"id":"gate-tab-1","session":"claude-gate-nope"}' "$B/api/watching")"
r2="$(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{"id":"gate-tab-1","session":"../x"}' "$B/api/watching")"
[ "$r $r2" = "200 400" ] && ok "POST watching -> 200, bad session -> 400" || fail "POST watching -> $r, bad session -> $r2"
r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{"session":"claude-gate-nope"}' "$B/api/claude-unread")"
r2="$(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{"session":"claude-gate-nope"}' "$B/api/claude-seen")"
[ "$r $r2" = "409 200" ] && ok "POST claude-unread with nothing to rewind -> 409, claude-seen -> 200" || fail "POST claude-unread -> $r, claude-seen -> $r2"
hlpost() { curl -s -m 5 -o /tmp/gate-$$.body -w '%{http_code}' -X POST -H 'content-type: application/json' -d "$2" "$B/api/$1"; }
r="$(hlpost hl-shell '{"session":"claude-gate-nope","cmd":"echo hi"}')"
[ "$r" = 400 ] && grep -q 'run in the terminal for terminal sessions' /tmp/gate-$$.body && ok "POST hl-shell non-chat session -> 400" || fail "POST hl-shell non-chat session -> $r $(head -c 200 /tmp/gate-$$.body)"
r="$(hlpost hl-shell '{"session":"claude-gate-nope","cmd":"   "}') $(hlpost hl-shell '{"session":"claude-gate-nope"}') $(hlpost hl-shell-stop '{"session":"claude-gate-nope","id":"../x"}') $(hlpost hl-shell-drop '{"session":"claude-gate-nope","id":5}')"
[ "$r" = "400 400 400 400" ] && ok "POST hl-shell / -stop / -drop bad input -> 400" || fail "POST hl-shell bad input -> $r"
r="$(hlpost hl-shell-stop '{"session":"claude-gate-nope","id":"s-1"}') $(hlpost hl-shell-drop '{"session":"claude-gate-nope","id":"s-1"}')"
[ "$r" = "400 400" ] && ok "POST hl-shell-stop / -drop non-chat session -> 400" || fail "POST hl-shell-stop / -drop non-chat session -> $r"
r="$(hlpost hl-task-stop '{"session":"claude-chat-gate-plain","id":"../x"}') $(hlpost hl-task-stop '{"session":"claude-chat-gate-plain"}') $(hlpost hl-task-stop '{"session":"claude-gate-nope","id":"b123"}') $(hlpost hl-task-stop '{"session":"claude-chat-gate-plain","id":"b123"}') $(jq1 'j.error')"
[ "$r" = "400 400 404 409 chat runner is not reachable" ] && ok "POST hl-task-stop bad id -> 400, non-chat -> 404, chat without a runner -> 409" || fail "POST hl-task-stop -> $r"
r="$(hlpost send '{"session":"claude-spec-gate-bot","text":"hi"}') $(jq1 'j.error')"
[ "$r" = "400 chat runner is not reachable" ] && ok "POST send to a claude-spec session that is no bot's thread goes straight to its runner" || fail "POST send unknown bot name chat -> $r"
GL="$TMP/specialists/gate-lost"
r="$(sp specialist '{"name":"gate-lost"}')"
mkdir -p "$GL/.bd/runs" && chmod 700 "$GL/.bd" "$GL/.bd/runs" && printf '{"account":"personal","seq":0}\n' > "$GL/.bd/thread.json" && printf 'gate outside edit\n' > "$GL/style.md"
r="$r $(hlpost send '{"session":"claude-spec-gate-lost","text":"hi"}')"
[ "${r%% *}" = 201 ] && git -C "$GL" log --format=%s 2>/dev/null | grep -q '^Changes made outside training$' && ok "POST send to a bot's own thread goes through its teaching turn even when the record names no bot" || fail "POST send bot thread -> $r $(jq1 'j.error') $(git -C "$GL" log --format=%s 2>/dev/null | head -3 | tr '\n' '|')"
r="$(hlpost schedule "{\"session\":\"claude-spec-gate-lost\",\"at\":$(( $(date +%s) * 1000 + 3600000 )),\"prompts\":[\"use gate-lost-s3cret-value\"]}")"; GJ="$(jq1 'j.job.id')"
r="$r $(sp specialist/gate-lost/accesses '{"name":"GATE_LOST","value":"gate-lost-s3cret-value"}') $(hlpost schedule-now "{\"id\":\"$GJ\"}") $(jq1 'j.error')"
json /api/state >/dev/null
[ "$r" = "200 200 409 this message contains one of the bot's credentials; the bot asks for a credential on a card, never type one into the chat" ] && [ "$(jq_ 'd.claude.schedule.some(j=>j.session==="claude-spec-gate-lost")')" = false ] && ok "POST schedule-now of a job holding a bot credential -> 409 and the job is not queued again" || fail "POST schedule-now credential -> $r"
r="$(hlpost schedule-move '{"id":"gate-nope","dir":"sideways"}') $(hlpost schedule-move '{"id":"gate-nope","dir":"up"}')"
[ "$r" = "400 409" ] && ok "POST schedule-move bad direction -> 400, unknown job -> 409" || fail "POST schedule-move -> $r"
r="$(hlpost claude-resume "{\"cwd\":\"$GL\"}") $(jq1 'j.error') $(hlpost claude-resume "{\"cwd\":\"$TMP/specialists\"}")"
[ "$r" = "409 a bot chat stays with its bot 409" ] && ok "POST claude-resume in a bot folder or the specialists root -> 409" || fail "POST claude-resume bot folder -> $r $(head -c 200 /tmp/gate-$$.body)"
r="$(hlpost send '{"session":"claude-chat-gate-plain","text":"hi"}') $(jq1 'j.error')"
[ "$r" = "400 chat runner is not reachable" ] && ok "POST send to a plain chat goes straight to its runner" || fail "POST send plain chat -> $r"
r="$(hlpost handoff '{"session":"claude-spec-gate-bot"}') $(jq1 'j.error'), $(hlpost chat-fork '{"session":"claude-spec-gate-bot"}') $(jq1 'j.error')"
[ "$r" = "409 a bot chat stays with its bot, 409 a bot chat stays with its bot" ] && ok "POST handoff / chat-fork of a bot chat -> 409" || fail "POST handoff / chat-fork bot chat -> $r"
r="$(hlpost hl-shell-input '{"session":"claude-gate-nope","id":"s-1","text":"a\u0003b"}') $(hlpost hl-shell-input '{"session":"claude-gate-nope","id":"s-1","text":"a\nb"}') $(hlpost hl-shell-input '{"session":"claude-gate-nope","id":"s-1","text":"a\tb"}') $(hlpost hl-shell-input '{"session":"claude-gate-nope","id":"s-1","text":5}') $(hlpost hl-shell-input '{"session":"claude-gate-nope","id":"../x","text":"a"}') $(hlpost hl-shell-input '{"session":"claude-gate-nope","id":"s-1","text":"ok"}')"
[ "$r" = "400 400 400 400 400 400" ] && ok "POST hl-shell-input control chars / bad id / non-chat session -> 400" || fail "POST hl-shell-input -> $r"
gop() { local id="$1" d="$2"; shift 2; curl -s -m 30 -o /tmp/gate-$$.body -w '%{http_code}' -X POST -H 'content-type: application/json' "$@" -d "$d" "$B/api/git/$id/op"; }
json /api/git/gate-nope/branches 404
json /api/git/gate-nope/log 404
r="$(gop gate-nope '{"op":"stage","all":true}')"; [ "$r" = 404 ] && ok "POST git op on unknown root -> 404" || fail "POST git op on unknown root -> $r $(head -c 200 /tmp/gate-$$.body)"
for id in %2e%2e "$GITP~deadbeef"; do
  r="$(gop "$id" '{"op":"nope"}')"; [ "$r" = 404 ] && ok "POST git op on unknown root $id -> 404" || fail "POST git op on unknown root $id -> $r $(head -c 200 /tmp/gate-$$.body)"
done
head -c 1100000 /dev/zero | tr '\0' 'x' > /tmp/gate-$$.big
r="$(curl -s -m 15 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -H 'Expect:' --data-binary @/tmp/gate-$$.big "$B/api/git/gate-nope/op")"
[ "$r" = 413 ] && ok "POST git op over 1 MB -> 413" || fail "POST git op over 1 MB -> $r"
if [ -n "$GITP" ]; then
  json "/api/git/$GITP/branches"
  [ "$(jq_ '"default" in d&&"current" in d&&Array.isArray(d.branches)&&d.branches.every(b=>typeof b.name==="string"&&typeof b.remote==="boolean"&&typeof b.current==="boolean"&&"worktree" in b&&"upstream" in b&&typeof b.ahead==="number"&&typeof b.behind==="number"&&typeof b.at==="number")&&d.branches.length<=600')" = true ] && ok "git branches shape" || fail "git branches shape $(head -c 200 /tmp/gate-$$.body)"
  json "/api/git/$GITP/log?skip=0&limit=5"
  [ "$(jq_ 'Array.isArray(d.commits)&&d.commits.length<=5&&typeof d.more==="boolean"&&d.commits.every(c=>typeof c.hash==="string"&&typeof c.subject==="string"&&typeof c.author==="string"&&typeof c.at==="number"&&typeof c.unpushed==="boolean"&&Array.isArray(c.parents))')" = true ] && ok "git log shape" || fail "git log shape $(head -c 200 /tmp/gate-$$.body)"
  json "/api/git/$GITP/log?limit=100000"
  [ "$(jq_ 'd.commits.length<=200')" = true ] && ok "git log limit capped at 200" || fail "git log limit not capped"
  json "/api/git/$GITP/diff?file=gate-nope.txt&kind=unstaged&ws=1"
  json "/api/git/$GITP/headdiff?file=gate-nope.txt&ws=1"
  r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' "$B/api/git/$GITP/diff?file=../../etc/passwd")"; [ "$r" = 400 ] && ok "git diff traversal -> 400" || fail "git diff traversal -> $r"
  for d in '{"op":"nope"}' '{"op":"constructor"}'; do
    r="$(gop "$GITP" "$d")"; [ "$r" = 400 ] && ok "POST git op $d -> 400" || fail "POST git op $d -> $r $(head -c 200 /tmp/gate-$$.body)"
  done
  for h in "Origin: https://evil.example" "Sec-Fetch-Site: cross-site"; do
    r="$(gop "$GITP" '{"op":"nope"}' -H "$h")"; [ "$r" = 403 ] && ok "POST git op with $h -> 403" || fail "POST git op with $h -> $r"
  done
fi

echo "== power (shut down button; BD_TEST answers 409 instead of powering off)"
pp() { local r="$1" d="$2"; shift 2; curl -s -m 5 -o /tmp/gate-$$.body -w '%{http_code}' -X POST -H 'content-type: application/json' "$@" -d "$d" "$B/api/$r"; }
r="$(pp poweroff '{"confirm":true}')"; [ "$r" = 404 ] && ok "poweroff while shutdownButton is off (default) -> 404" || fail "poweroff with shutdownButton off -> $r"
r="$(pp settings '{"shutdownButton":true}')"; [ "$r" = 200 ] || fail "settings shutdownButton:true -> $r"
r="$(pp poweroff '{}')"; [ "$r" = 400 ] && ok "poweroff without confirm -> 400" || fail "poweroff without confirm -> $r"
r="$(pp poweroff '{"confirm":true}' -H 'Sec-Fetch-Site: cross-site')"; [ "$r" = 403 ] && ok "poweroff cross-site -> 403" || fail "poweroff cross-site -> $r"
r="$(pp poweroff '{"confirm":true}')"; [ "$r" = 409 ] && ok "poweroff in a test copy -> 409, never powers off" || fail "poweroff in a test copy -> $r $(head -c 200 /tmp/gate-$$.body)"
json /api/state; [ "$(jq_ '"powerOff" in d.host && d.host.powerOff === null && d.settings.shutdownButton === true')" = true ] && ok "state: host.powerOff null until a shutdown was tried" || fail "state host.powerOff / settings.shutdownButton"
r="$(pp settings '{"shutdownButton":false}')"; [ "$r" = 200 ] || fail "settings shutdownButton:false -> $r"

echo "== iPhone push (off without state/apns.env; a test copy never sends to Apple)"
IT="$(printf 'ab%.0s' $(seq 1 32))"; IK="$(node -e 'console.log(Buffer.alloc(32, 7).toString("base64"))')"
IB="{\"token\":\"$IT\",\"key\":\"$IK\",\"env\":\"sandbox\",\"label\":\"gate phone\"}"
r="$(pp push-ios-subscribe "$IB")"; [ "$r" = 409 ] && [ ! -e "$TMP/state/push-ios.json" ] && ok "push-ios-subscribe without credentials -> 409, nothing stored" || fail "push-ios-subscribe without credentials -> $r"
node -e 'const k=require("crypto").generateKeyPairSync("ec",{namedCurve:"P-256"}).privateKey.export({type:"pkcs8",format:"pem"});require("fs").writeFileSync(process.argv[1],`APNS_KEY_B64=${Buffer.from(k).toString("base64")}\nAPNS_KEY_ID=GATEKEYID\nAPNS_TEAM_ID=GATETEAMID\nAPNS_TOPIC=com.example.gate\n`,{mode:0o600})' "$TMP/state/apns.env"
for d in '{}' '{"token":"xyz"}' "{\"token\":\"$IT\",\"key\":\"c2hvcnQ=\",\"env\":\"sandbox\"}" "{\"token\":\"$IT\",\"key\":\"$IK\",\"env\":\"nope\"}"; do
  r="$(pp push-ios-subscribe "$d")"; [ "$r" = 400 ] && ok "push-ios-subscribe $(printf '%s' "$d" | head -c 40) -> 400" || fail "push-ios-subscribe $d -> $r"
done
for h in "Origin: https://evil.example" "Sec-Fetch-Site: cross-site"; do
  r="$(pp push-ios-subscribe "$IB" -H "$h") $(pp push-ios-unsubscribe "{\"token\":\"$IT\"}" -H "$h")"; [ "$r" = "403 403" ] && ok "push-ios-subscribe / -unsubscribe with $h -> 403" || fail "push-ios-* with $h -> $r"
done
r="$(pp push-ios-subscribe "$IB") $(jq_ 'd.ok+" "+d.count') $(pp push-ios-subscribe "$IB") $(jq_ 'd.count')"
[ "$r" = "200 true 1 200 1" ] && [ "$(node -p '(require("fs").statSync(process.argv[1]).mode & 0o777).toString(8)' "$TMP/state/push-ios.json")" = 600 ] && ok "push-ios-subscribe twice -> one device, file mode 600" || fail "push-ios-subscribe -> $r"
r="$(pp push-test '{}')"; [ "$r" = 200 ] && [ "$(jq_ 'd.test===true&&d.sent===0')" = true ] && ok "push-test with an iPhone in a test copy sends nothing" || fail "push-test -> $r $(head -c 200 /tmp/gate-$$.body)"
for p in /api/state /api/diagnostics; do json "$p"; grep -qE "$IT|$IK|GATEKEYID|GATETEAMID" /tmp/gate-$$.body && fail "$p shows iPhone push data" || ok "$p has no iPhone token, key or credentials"; done
json /api/push/devices; ID="$(jq_ 'd.devices[0].id')"
[ "$(jq_ 'd.devices.length===1&&d.devices[0].kind==="app"&&d.devices[0].label==="gate phone"&&d.devices[0].addedAt>0')" = true ] && ! grep -qE "$IT|$IK" /tmp/gate-$$.body && ok "push/devices lists the iPhone without its token or key" || fail "push/devices $(head -c 200 /tmp/gate-$$.body)"
r="$(pp push-test "{\"id\":\"$ID\"}") $(pp push-test '{"id":"nope"}') $(pp push-remove '{"id":"nope"}') $(pp push-remove "{\"id\":\"$ID\"}" -H 'Sec-Fetch-Site: cross-site')"
[ "$r" = "200 404 404 403" ] && ok "push-test / push-remove by id, unknown id -> 404, cross-site -> 403" || fail "push by id -> $r"
r="$(pp push-remove "{\"id\":\"$ID\"}")"; json /api/push/devices; [ "$r" = 200 ] && [ "$(jq_ 'd.devices.length')" = 0 ] && ok "push-remove -> device gone" || fail "push-remove -> $r"
pp push-ios-subscribe "$IB" >/dev/null
r="$(pp push-ios-unsubscribe "{\"token\":\"$IT\"}") $(jq_ 'd.ok+" "+d.count')"; [ "$r" = "200 true 0" ] && ok "push-ios-unsubscribe -> 200, no devices left" || fail "push-ios-unsubscribe -> $r"
rm -f "$TMP/state/apns.env"

echo "== dashboard update (a test copy never asks GitHub and never updates itself)"
r="$(pp dash-update '{}')"; [ "$r" = 400 ] && ok "dash-update without op -> 400" || fail "dash-update without op -> $r"
r="$(pp dash-update '{"op":"start"}')"; [ "$r" = 409 ] && ok "dash-update start without a new release -> 409" || fail "dash-update start without a new release -> $r $(head -c 200 /tmp/gate-$$.body)"
for h in "Origin: https://evil.example" "Sec-Fetch-Site: cross-site"; do
  r="$(pp dash-update '{"op":"start"}' -H "$h")"; [ "$r" = 403 ] && ok "dash-update with $h -> 403" || fail "dash-update with $h -> $r"
done
json /api/state; [ "$(jq_ '"update" in d.host && d.host.update === null && d.settings.dashUpdate === true')" = true ] && ok "state: host.update null without a new release" || fail "state host.update / settings.dashUpdate"

echo "== idle stop (settings.idleStopHours; a test copy never sweeps)"
for v in -1 0.5 73 '"3"'; do r="$(pp settings "{\"idleStopHours\":$v}")"; [ "$r" = 400 ] && ok "settings idleStopHours $v -> 400" || fail "settings idleStopHours $v -> $r"; done
r="$(pp settings '{"idleStopHours":2}')"; [ "$r" = 200 ] && ok "settings idleStopHours 2 -> 200" || fail "settings idleStopHours 2 -> $r"
json /api/state; [ "$(jq_ 'd.settings.idleStopHours === 2 && JSON.stringify(d.runtime.idle) === "{}"')" = true ] && ok "state: no idle clocks in a test copy" || fail "state settings.idleStopHours / runtime.idle"
r="$(pp settings '{"idleStopHours":0}')"; [ "$r" = 200 ] || fail "settings idleStopHours:0 -> $r"

echo "== auth (fake claude)"
ap() { local ep="$1" d="$2"; shift 2; curl -s -m 15 -o /tmp/gate-$$.body -w '%{http_code}' -X POST -H 'content-type: application/json' "$@" -d "$d" "$B/api/auth/$ep"; }
aq() { curl -s -m 5 -o /tmp/gate-$$.body "$B/api/state"; jq_ "(a=>($1))(d.claude.auth.personal)"; }
awaitq() { for _ in $(seq 1 60); do [ "$(aq "$1")" = true ] && return 0; sleep 0.25; done; return 1; }
[ "$(aq '["loggedIn","expiresAt","checkedAt","failed","needsLogin","retry","login"].every(k=>k in a)&&a.loggedIn===null&&a.checkedAt===null&&a.needsLogin===false&&Array.isArray(a.retry)&&a.login===null')" = true ] && ok "state claude.auth.personal: not checked at boot" || fail "claude.auth.personal shape $(head -c 300 /tmp/gate-$$.body | tr -d '\n')"
[ -e "$TMP/fake-auth/status.log" ] && fail "claude auth status ran without a reason" || ok "claude auth status did not run at boot"
r="$(ap check '{"account":"personal"}')"; [ "$r" = 200 ] && [ "$(jq_ 'd.ok&&d.auth.loggedIn===false&&d.auth.needsLogin===true&&d.auth.checkedAt>0')" = true ] && ok "POST auth/check -> logged out, needsLogin" || fail "POST auth/check logged out -> $r $(head -c 200 /tmp/gate-$$.body)"
for d in '{"account":"nope"}' '{}' '{"account":"../personal"}'; do r="$(ap start "$d")"; [ "$r" = 400 ] && ok "POST auth/start $d -> 400" || fail "POST auth/start $d -> $r"; done
for h in "Origin: https://evil.example" "Sec-Fetch-Site: cross-site"; do
  r="$(ap start '{"account":"personal"}' -H "$h")"; [ "$r" = 403 ] && ok "POST auth/start with $h -> 403" || fail "POST auth/start with $h -> $r"
  r="$(ap code '{"account":"personal","id":"x","code":"GOOD-fake-code-1234"}' -H "$h")"; [ "$r" = 403 ] && ok "POST auth/code with $h -> 403" || fail "POST auth/code with $h -> $r"
done
[ "$(aq 'a.login===null')" = true ] && ok "blocked start left no login" || fail "blocked start started a login"
r="$(ap start '{"account":"personal"}')"; AID="$(jq_ 'd.ok&&d.login&&d.login.id')"
[ "$r" = 200 ] && [ -n "$AID" ] && ok "POST auth/start -> 200 with a login id" || fail "POST auth/start -> $r $(head -c 200 /tmp/gate-$$.body)"
awaitq 'a.login&&a.login.state==="waiting"&&/^https:\/\/claude\.com\/cai\/oauth\/authorize\?/.test(a.login.url)' && ok "login waiting with the oauth url" || fail "login not waiting $(head -c 300 /tmp/gate-$$.body)"
for c in '"short"' '"has a space in it"' '"ctl\u0003char-code"' '"tab\tin-the-code"' '42'; do
  r="$(ap code "{\"account\":\"personal\",\"id\":\"$AID\",\"code\":$c}")"; [ "$r" = 400 ] && ok "POST auth/code $c -> 400" || fail "POST auth/code $c -> $r"; done
r="$(ap code '{"account":"nope","id":"x","code":"GOOD-fake-code-1234"}')"; [ "$r" = 400 ] && ok "POST auth/code unknown account -> 400" || fail "POST auth/code unknown account -> $r"
r="$(ap code '{"account":"personal","id":"wrong","code":"GOOD-fake-code-1234"}')"; [ "$r" = 409 ] && [ "$(jq_ 'd.error')" = "Login expired, start again" ] && ok "POST auth/code wrong id -> 409 Login expired" || fail "POST auth/code wrong id -> $r $(head -c 200 /tmp/gate-$$.body)"
r="$(ap code "{\"account\":\"personal\",\"id\":\"$AID\",\"code\":\"BAD-gate-secret-7777\"}")"; [ "$r" = 200 ] && ok "POST auth/code bad code -> 200" || fail "POST auth/code bad code -> $r"
awaitq 'a.login&&a.login.state==="error"&&/^Login failed:/.test(a.login.message)' && ok "bad code -> error with the Login failed line" || fail "bad code state $(head -c 300 /tmp/gate-$$.body)"
grep -q 'BAD-gate-secret' /tmp/gate-$$.body "$TMP/server.log" && fail "the pasted code shows in state or the server log" || ok "the pasted code is in neither state nor the server log"
r="$(ap start '{"account":"personal"}')"; AID="$(jq_ 'd.login&&d.login.id')"
awaitq 'a.login&&a.login.state==="waiting"' || fail "second login not waiting"
r="$(ap code "{\"account\":\"personal\",\"id\":\"$AID\",\"code\":\"  GOOD-fake-code-1234 \"}")"; [ "$r" = 200 ] && ok "POST auth/code good code -> 200" || fail "POST auth/code good code -> $r"
awaitq 'a.login&&a.login.state==="ok"&&a.loggedIn===true&&a.needsLogin===false&&a.failed===null' && ok "good code -> ok, logged in" || fail "good code state $(head -c 300 /tmp/gate-$$.body)"
r="$(ap check '{"account":"personal"}')"; [ "$r" = 200 ] && [ "$(jq_ 'd.ok&&d.auth.loggedIn===true')" = true ] && ok "POST auth/check -> logged in" || fail "POST auth/check -> $r $(head -c 200 /tmp/gate-$$.body)"
r="$(ap check '{"account":"nope"}')"; [ "$r" = 400 ] && ok "POST auth/check unknown account -> 400" || fail "POST auth/check unknown account -> $r"
ap start '{"account":"personal"}' >/dev/null; r="$(ap cancel '{"account":"personal"}')"
[ "$r" = 200 ] && [ "$(aq 'a.login===null')" = true ] && ok "POST auth/cancel -> login gone" || fail "POST auth/cancel -> $r"
r="$(ap retry '{"session":"claude-gate-nope"}')"; [ "$r" = 409 ] && ok "POST auth/retry with nothing to retry -> 409" || fail "POST auth/retry nothing -> $r"
r="$(ap retry '{"session":"bad name;x"}')"; [ "$r" = 400 ] && ok "POST auth/retry bad session -> 400" || fail "POST auth/retry bad session -> $r"
r="$(ap nope '{}')"; [ "$r" = 404 ] && ok "POST auth/nope -> 404" || fail "POST auth/nope -> $r"

echo "== guards"
r="$(curl -s -m 5 -X POST "$B/api/transcribe/warm")"
[ "$r" = '{"ok":false,"installed":false}' ] && ok "POST transcribe/warm without a venv -> not installed, nothing started" || fail "POST transcribe/warm without a venv -> $r"
r="$(curl -s -m 2 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/octet-stream' -H "Origin: http://127.0.0.1:$PORT" --data-binary 'x' "$B/api/transcribe")"
[ "$r" = 503 ] && ok "POST transcribe without a venv -> 503 at once" || fail "POST transcribe without a venv -> $r"
post403() { local r; r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' "$@" -d '{"id":"nope"}' "$B/api/worktree-prune")"; [ "$r" = 403 ]; }
post403 -H "Origin: http://127.0.0.1:5173" && ok "POST from another port's Origin -> 403" || fail "POST from another port's Origin not blocked"
post403 -H "Sec-Fetch-Site: same-site" && ok "POST with Sec-Fetch-Site same-site -> 403" || fail "same-site POST not blocked"
post403 -H "Origin: https://evil.example" && ok "POST from a foreign Origin -> 403" || fail "foreign Origin POST not blocked"
r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -H "Origin: http://127.0.0.1:$PORT" -H 'Sec-Fetch-Site: same-origin' -d '{"id":"nope"}' "$B/api/worktree-prune")"
[ "$r" = 404 ] && ok "same-origin POST passes the guard (404 unknown project)" || fail "same-origin POST -> $r"
r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -H "Origin: http://127.0.0.1:$PORT" -d '{"org":"..","name":"x"}' "$B/api/project-new")"
[ "$r" = 400 ] && ok "POST project-new bad org -> 400" || fail "POST project-new bad org -> $r"
for u in "//" "http://[" "//evil.example:99999/"; do
  r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' --request-target "$u" "$B/") $(curl -s -m 5 -o /dev/null -w '%{http_code}' "$B/api/version")"
  [ "$r" = "400 200" ] && kill -0 "$PID" 2>/dev/null && ok "GET $u -> 400, server still up" || fail "GET $u -> $r"
done
for h in "Sec-Fetch-Site: cross-site" "Origin: https://evil.example"; do
  r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -H "$h" -d '{"session":"claude-gate-nope","cmd":"id"}' "$B/api/hl-shell")"
  [ "$r" = 403 ] && ok "POST hl-shell with $h -> 403" || fail "POST hl-shell with $h -> $r"; done
for h in "Sec-Fetch-Site: cross-site" "Origin: https://evil.example"; do
  r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -H "$h" -d '{"session":"claude-chat-gate-plain","id":"b123"}' "$B/api/hl-task-stop")"
  [ "$r" = 403 ] && ok "POST hl-task-stop with $h -> 403" || fail "POST hl-task-stop with $h -> $r"; done
for ep in kill unexpose; do r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -H "Origin: $B" -d '{"pid":1}' "$B/api/$ep")"
  [ "$r" = 403 ] && ok "POST $ep of an unlisted pid -> 403" || fail "POST $ep of an unlisted pid -> $r"; done
r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' "$B/api/pane/gate-no-such-session")"
[ "$r" = 404 ] && ok "GET pane of an unknown session -> 404" || fail "GET pane of an unknown session -> $r"
r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' "$B/api/pane/%2e%2e%2fx")"
[ "$r" = 400 ] && ok "GET pane with a bad name -> 400" || fail "GET pane with a bad name -> $r"
r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' -H 'Sec-Fetch-Site: cross-site' "$B/api/pane/gate-no-such-session")"
[ "$r" = 403 ] && ok "GET pane cross-site -> 403" || fail "GET pane cross-site -> $r"

echo "== page"
curl -s -m 5 "$B/" > /tmp/gate-$$.html
for f in $(cd "$TMP/public" && ls f-*.js f-*.css 2>/dev/null); do
  grep -q "\"/${f}\"" "$TMP/public/index.html" || fail "$f not listed in index.html"
  c="$(curl -s -m 5 -o /dev/null -w '%{http_code}' "$B/$f")"; [ "$c" = 200 ] || fail "GET /$f -> $c"
done
for f in f-all.css f-all.js; do
  u="$(grep -oE "\"/${f}\?v=[0-9a-z]+\"" /tmp/gate-$$.html | tr -d '"')"
  c="$(curl -s -m 5 -o /tmp/gate-$$.$f -w '%{http_code}' "$B$u")"; [ -n "$u" ] && [ "$c" = 200 ] && ok "$f stamped and served" || fail "$f: ${u:-not stamped} -> $c"
done
node --check /tmp/gate-$$.f-all.js && ok "f-all.js parses" || fail "f-all.js does not parse"
grep -q 'id="feat-home"' /tmp/gate-$$.html || fail "#feat-home missing"
grep -qE '(src|href)="(https?:)?//' /tmp/gate-$$.html && fail "index.html references a cross-origin URL" || ok "index.html is self-contained"
FONTS="$(grep -oE '/vendor/fonts/[^)]+\.woff2' /tmp/gate-$$.f-all.css | sort -u)"
[ -n "$FONTS" ] || fail "no self-hosted fonts in f-all.css"
for f in $FONTS; do r="$(curl -s -m 5 -o /dev/null -w '%{http_code} %{content_type}' "$B$f")"; [ "$r" = "200 font/woff2" ] || fail "GET $f -> $r"; done
[ -n "$FONTS" ] && ok "fonts served same-origin ($(echo "$FONTS" | wc -l) woff2)"
json /api/diagnostics
[ "$(jq_ 'Array.isArray(d.chats)&&d.events.some(e=>e.kind==="dashboard-started")&&!JSON.stringify(d).includes(require("os").homedir())')" = true ] && ok "diagnostics: chats, events, no home folder" || fail "diagnostics shape $(head -c 200 /tmp/gate-$$.body)"
r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' -H 'Sec-Fetch-Site: cross-site' "$B/api/diagnostics")"; [ "$r" = 403 ] && ok "GET diagnostics cross-site -> 403" || fail "GET diagnostics cross-site -> $r"
shell() { curl -s -m 5 -D - -o /dev/null "$B/"| tr -d '\r' | grep -i '^x-bd-shell:' | cut -d' ' -f2; }
json /api/version
[ "$(jq_ 'd.deviceCache')" = true ] && [ -z "$(shell)" ] && ok "device cache on by default (no x-bd-shell)" || fail "device cache default: deviceCache=$(jq_ 'd.deviceCache') x-bd-shell=$(shell)"
cp "$TMP/state/settings.json" "$TMP/settings.keep"
node -e 'const f=process.argv[1],fs=require("fs");const s=JSON.parse(fs.readFileSync(f,"utf8"));s.deviceCache=false;fs.writeFileSync(f,JSON.stringify(s))' "$TMP/state/settings.json"
json /api/version
[ "$(jq_ 'd.deviceCache')" = false ] && [ "$(shell)" = off ] && ok "deviceCache:false in settings.json -> x-bd-shell: off + /api/version, no restart" || fail "deviceCache:false: deviceCache=$(jq_ 'd.deviceCache') x-bd-shell=$(shell)"
r="$(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{"sleepButton":false}' "$B/api/settings")"
json /api/version
[ "$r" = 200 ] && [ "$(jq_ 'd.deviceCache')" = false ] && [ "$(shell)" = off ] && ok "hand-set deviceCache:false survives POST /api/settings" || fail "deviceCache:false after POST /api/settings ($r): deviceCache=$(jq_ 'd.deviceCache') x-bd-shell=$(shell)"
cp "$TMP/settings.keep" "$TMP/state/settings.json"

echo "== git ops on a temp repo"
GD="$TMP/gate-dev/gate-repo"; GO="$TMP/gate-origin.git"
mkdir -p "$GD" && git init -q --bare -b main "$GO" && git -C "$GD" init -q -b main
git -C "$GD" config user.name gate; git -C "$GD" config user.email gate@example.invalid; git -C "$GD" config commit.gpgsign false; git -C "$GD" remote add origin "$GO"
printf 'one\n' > "$GD/a.txt"; git -C "$GD" add -A; git -C "$GD" commit -qm init; git -C "$GD" push -q -u origin main 2>/dev/null
r="$(curl -s -m 30 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d "{\"devRoot\":\"$TMP/gate-dev\"}" "$B/api/settings")"
json /api/state
GR="$(jq_ "(d.projects.find(p=>p.path===\"$GD\")||{}).id")"
if [ "$r" != 200 ] || [ -z "$GR" ]; then fail "temp repo not discovered ($r), write ops skipped"; else
  ok "temp repo discovered as $GR"
  LOOSE="$TMP/gate-dev/loose"; mkdir -p "$LOOSE/.hidden"; printf 'png' > "$LOOSE/a.png"; printf 'no' > "$LOOSE/a.txt"; printf 'no' > "$LOOSE/.hidden/b.png"; ln -s a.txt "$LOOSE/link.png"
  for want in "404 locate-file?p=$LOOSE/.hidden/b.png" "404 download/~dev?path=loose/.hidden/b.png" "404 locate-file?p=$LOOSE/link.png" "404 download/~dev?path=loose/link.png" "404 download/~dev?path=loose/a.txt&path=loose/a.png" "200 locate-file?p=$LOOSE/a.png" "200 locate-file?image=1&p=$LOOSE/a.png" "200 download/~dev?path=loose/a.png" "404 locate-file?p=$LOOSE/a.txt" "404 download/~dev?path=loose/a.txt" "404 tree/~dev" "404 paths/~dev" "404 read/~dev?path=loose/a.png" "404 zip/~dev?path=loose/a.png"; do
    r="$(curl -s -m 10 -o /dev/null -w '%{http_code}' "$B/api/${want#* }")"; [ "$r" = "${want%% *}" ] && ok "folder that is no project: ${want#* } -> $r" || fail "folder that is no project: ${want#* } -> $r"
  done
  commits() { git -C "$GD" rev-list --count HEAD; }
  opok() { local want="$1" d="$2" r; r="$(gop "$GR" "$d")"; [ "$r" = 200 ] && [ "$(jq_ 'd.ok')" = "$want" ]; }
  printf 'two\n' > "$GD/b.txt"
  opok true '{"op":"stage","files":["b.txt"]}' && [ "$(git -C "$GD" diff --cached --name-only)" = b.txt ] && ok "stage" || fail "stage $(head -c 200 /tmp/gate-$$.body)"
  json /api/state
  [ "$(jq_ "(d.wip.roots.find(x=>x.id===\"$GR\")||{}).staged")" = 1 ] && ok "state shows the stage right after the op" || fail "state not refreshed after stage"
  for h in "Origin: https://evil.example" "Sec-Fetch-Site: cross-site"; do
    r="$(gop "$GR" '{"op":"commit","message":"evil"}' -H "$h")"; [ "$r" = 403 ] && [ "$(commits)" = 1 ] && ok "commit with $h -> 403, no commit" || fail "commit with $h -> $r, commits $(commits)"
  done
  for d in '{"op":"stage","files":["../../x"]}' '{"op":"branch","name":"-x"}' '{"op":"commit","message":"  "}'; do
    r="$(gop "$GR" "$d")"; [ "$r" = 400 ] && ok "POST git op $d -> 400" || fail "POST git op $d -> $r $(head -c 200 /tmp/gate-$$.body)"
  done
  opok true '{"op":"commit","message":"gate commit"}' && [ "$(commits)" = 2 ] && ok "commit" || fail "commit $(head -c 200 /tmp/gate-$$.body)"
  opok false '{"op":"commit","message":"again"}' && [ "$(jq_ 'd.error')" = "Nothing is staged" ] && [ "$(commits)" = 2 ] && ok "second commit -> Nothing is staged" || fail "second commit $(head -c 200 /tmp/gate-$$.body)"
  json "/api/git/$GR/log?limit=1"
  [ "$(jq_ 'd.commits[0].subject==="gate commit"&&d.commits[0].unpushed===true&&d.more===true')" = true ] && ok "log shows the commit as unpushed" || fail "log unpushed $(head -c 200 /tmp/gate-$$.body)"
  opok true '{"op":"push"}' && [ "$(git -C "$GO" rev-parse main)" = "$(git -C "$GD" rev-parse HEAD)" ] && ok "push reaches origin" || fail "push $(head -c 200 /tmp/gate-$$.body)"
  json "/api/git/$GR/log?limit=1"
  [ "$(jq_ 'd.commits[0].unpushed')" = false ] && ok "log after push" || fail "log after push $(head -c 200 /tmp/gate-$$.body)"
  opok true '{"op":"pull"}' && ok "pull" || fail "pull $(head -c 200 /tmp/gate-$$.body)"
  opok true '{"op":"branch","name":"gate-side"}' && [ "$(git -C "$GD" branch --show-current)" = gate-side ] && ok "branch" || fail "branch $(head -c 200 /tmp/gate-$$.body)"
  opok true '{"op":"checkout","branch":"main"}' && [ "$(git -C "$GD" branch --show-current)" = main ] && ok "checkout" || fail "checkout $(head -c 200 /tmp/gate-$$.body)"
  json "/api/git/$GR/branches"
  [ "$(jq_ 'd.current==="main"&&d.branches[0].remote===false&&d.branches.some(b=>b.name==="gate-side"&&!b.current)')" = true ] && ok "branches after the ops" || fail "branches after the ops $(head -c 200 /tmp/gate-$$.body)"
  printf 'keep\n' > "$GD/u.txt"
  opok false '{"op":"discard","files":["u.txt"]}' && [ -f "$GD/u.txt" ] && ok "discard untracked without the flag refused" || fail "discard untracked without the flag $(head -c 200 /tmp/gate-$$.body)"
  opok true '{"op":"discard","files":["u.txt"],"untracked":true}' && [ ! -e "$GD/u.txt" ] && ok "discard untracked with the flag" || fail "discard untracked with the flag $(head -c 200 /tmp/gate-$$.body)"
  curl -s -m 15 -D /tmp/gate-$$.hdr -o /dev/null -X POST -H 'content-type: application/json' -H "Origin: $B" -d '{"op":"stage","all":true}' "$B/api/git/$GR/op"
  curl -s -m 15 -D - -o /dev/null -H "Origin: $B" "$B/api/git/$GR/log" >> /tmp/gate-$$.hdr
  grep -qi '^access-control-allow-origin' /tmp/gate-$$.hdr && fail "git routes send access-control-allow-origin" || ok "git routes send no access-control-allow-origin"
fi

echo "== pairing"
bdpair() { BEAST_DASH_PORT="$PORT" "$TMP/bin/bd-pair" "$@"; }
code() { curl -s -m 10 -o /dev/null -w '%{http_code}' "$@"; }
CODE="$(bdpair | head -1)"
curl -s -m 10 -D /tmp/gate-$$.hdr -o /tmp/gate-$$.body -X POST -H 'content-type: application/json' -d "{\"code\":\"$CODE\",\"label\":\"gate\"}" "$B/api/pair"
COOKIE="$(sed -n 's/^set-cookie: \(bd_device=[^;]*\);.*HttpOnly; SameSite=Strict.*/\1/Ip' /tmp/gate-$$.hdr)"
DEV="$(jq_ 'd.id')"
[ -n "$COOKIE" ] && [ -n "$DEV" ] && ok "a code from bd-pair pairs a device" || fail "pairing: $(head -c 200 /tmp/gate-$$.body)"
[ "$(code "$B/api/state")" = 200 ] && ok "nothing is refused before the switch" || fail "refused before the switch"
bdpair on >/dev/null && ok "bd-pair on" || fail "bd-pair on"
for p in state events backup pair/devices nope; do r="$(code "$B/api/$p")"; [ "$r" = 401 ] && ok "GET /api/$p without a device -> 401" || fail "GET /api/$p without a device -> $r"; done
r="$(code -X POST -H 'content-type: application/json' -d '{}' "$B/api/claude")"; [ "$r" = 401 ] && ok "POST /api/claude without a device -> 401" || fail "POST /api/claude without a device -> $r"
for p in / /api/version /api/pair; do r="$(code "$B$p")"; [ "$r" = 200 ] && ok "GET $p stays open" || fail "GET $p while refusing -> $r"; done
[ "$(code -H "cookie: $COOKIE" "$B/api/state")" = 200 ] && ok "the paired device gets in" || fail "the paired device is refused"
[ "$(code -H "cookie: $COOKIE" -H 'Origin: https://evil.example' "$B/api/state")" = 403 ] && ok "a cookie does not open the origin guard" || fail "origin guard with a cookie"
bdpair remove "$DEV" >/dev/null; [ "$(code -H "cookie: $COOKIE" "$B/api/state")" = 401 ] && ok "a removed device is refused" || fail "a removed device gets in"
bdpair off >/dev/null; [ "$(code "$B/api/state")" = 200 ] && ok "bd-pair off lets everything in again" || fail "still refused after bd-pair off"

if grep -qiE 'TypeError|ReferenceError|SyntaxError|UnhandledPromise' "$TMP/server.log"; then fail "errors in server log:"; grep -iE 'TypeError|ReferenceError|SyntaxError|UnhandledPromise' "$TMP/server.log" | head -5 | sed 's/^/      /'; fi
echo
[ $FAIL = 0 ] && echo "GATE GREEN" || echo "GATE RED"
exit $FAIL
