#!/bin/sh
[ -r "$1" ] || exit 0
read -r start deadline < "$1" || exit 0
case "$start$deadline" in ''|*[!0-9]*) exit 0 ;; esac
used=$(( ($(date +%s) - start) / 60 ))
budget=$(( (deadline - start + 30) / 60 ))
if [ "$used" -le "$budget" ]; then rest="$(( budget - used )) left"; else rest="$(( used - budget )) over the budget"; fi
printf '{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"Clock: %s, %s of %s min used, %s"}}\n' "$(date +%H:%M)" "$used" "$budget" "$rest"
