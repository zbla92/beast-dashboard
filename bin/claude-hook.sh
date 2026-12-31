#!/usr/bin/env bash
# claude-hook.sh — Claude Code hook -> Beast Dash.
#
# Wired into every login's settings.json, ~/.claude and ~/.claude-* (hooks: SessionStart, UserPromptSubmit,
# PreToolUse, PermissionRequest, Notification, Stop, StopFailure, SessionEnd) as an async command hook, so it never
# blocks Claude. It forwards the event JSON from stdin to the dashboard, tagged with the tmux session it runs in
# (that is how the dashboard knows which card to update) and the account (from CLAUDE_CONFIG_DIR).
#
# Fire-and-forget: a dashboard that restarts gets the event a moment later (curl 7: nothing listened, so nothing was
# sent); if it stays down, the event is dropped and Claude never notices.
port="${BEAST_DASH_PORT:-8787}"
sess=""
[ -n "$TMUX_PANE" ] && sess=$(tmux display-message -p -t "$TMUX_PANE" '#S' 2>/dev/null)
[ -n "$sess" ] || exit 0                          # not in tmux -> nothing on the dashboard to update
# the config folder's name without .claude- (lib/accounts.js)
acct=personal; dir="${CLAUDE_CONFIG_DIR%/}"; case "$dir" in ""|.claude|*/.claude) ;; *) acct="${dir##*/}"; acct="${acct#.claude-}";; esac
ts=$(date +%s%3N)
# Big tool inputs (a Write of a whole file) are useless to the dashboard: clip every string to 400 chars.
# A command keeps 8000: the service it uses is often named at its end.
if command -v jq >/dev/null 2>&1; then
  payload=$(jq -c '.prompt as $p | (.tool_input.command? // null) as $c | walk(if type=="string" and length>400 then .[0:400]+"…" else . end) | if ($p|type)=="string" then .prompt = $p[0:4000] else . end | if ($c|type)=="string" then .tool_input.command = $c[0:8000] else . end' 2>/dev/null)
  [ -n "$payload" ] || payload='{}'
else
  payload=$(head -c 200000)
fi
tries=6; case "$payload" in *'"hook_event_name":"SessionEnd"'*) tries=1;; esac
while :; do
  printf '%s' "$payload" | curl -K <("${0%/*}/local-key.sh" "$port") -s -m 3 -o /dev/null -X POST "http://127.0.0.1:${port}/api/hook" \
    -H 'content-type: application/json' -H "x-tmux-session: $sess" -H "x-claude-account: $acct" -H "x-ts: $ts" \
    --data-binary @- >/dev/null 2>&1
  [ $? -eq 7 ] && [ $((tries -= 1)) -gt 0 ] || break
  sleep 1
done
exit 0
