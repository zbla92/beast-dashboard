# Unattended runs: the note, the clock and the time budget

A bot call starts while nobody watches the chat. Claude doesn't know that, doesn't know how long
it may take and doesn't see a clock, so it either stops early to ask or works on long after the result stopped
mattering. Every unattended turn therefore starts with a short note in front of your text, and while the turn runs
a hook tells Claude the time after every tool call.

```
[unattended run] started 2026-04-09 14:05, budget 60 min, finish by 2026-04-09 15:05 (local time)
Nobody is watching this run. Finish within the budget, check your work while there is time, and if time runs low, stop and leave a short hand-off of what is done and what is left.
If something about the task or the environment is broken (a missing file, a credential that fails, a tool that fails silently), report it with bd-report "<what is wrong>" and carry on with what you can.

<your text>
```

After each tool call Claude sees `Clock: 14:32, 12 of 60 min used, 48 left` (or `70 of 60 min used, 10 over the
budget`).

This page is the contract between the server (`lib/unattended.js`, `lib/specialist-runs.js`), the chat runner (`bin/headless-runner.js`), the hook (`bin/run-clock.sh`) and the UI
that folds the note. Change it only on purpose, and all of them together.

## Which turns get it

| turn | note and clock | budget | stopped when over |
|---|---|---|---|
| a bot call (`ask`, and `send` to continue it) on Claude | yes | the caller's wait (see below) | never |
| a bot call on an API provider | no (no tools, so no clock and no `bd-report`) | — | never |
| "send when free", auto-resume "continue", "send now" | no | — | — |
| anything typed in a chat, a bot's own chat | no | — | — |

## The note

`unattended.timed(startMs, budgetMin)` returns `{ note, deadline }`. `deadline` is `startMs + budgetMin * 60000`.
The note is sent as the start of the user message, followed by the user's own text.

- It starts with the tag `[unattended run]` (`unattended.TAG`) and one space. The first line is exactly
  `^\[unattended run\] started (\d{4}-\d{2}-\d{2} \d{2}:\d{2}), budget (\d+) min, finish by (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) \(local time\)$`,
  with the server's local time.
- It ends at the first blank line: `note` is the text up to and including the first `\n\n`. Everything after that
  is the user's text, unchanged. The note itself never holds a blank line.
- To fold it: a user message that starts with `[unattended run] ` has the note up to the first `\n\n`. Show the
  rest as the message and the note folded (the first line is enough as its summary). Prompt recall and "last
  prompt" previews skip the same span.
- The stored prompt stays plain: a bot run's `task` doesn't hold the note. Only the message that reaches Claude (and so the transcript) does.

## Budgets

### Bot calls

The budget is the caller's wait: `budgetSec` if the body has it (`bd-bot` and `bd-ask` send their `--timeout`,
900 s by default), otherwise, when the call waits (`wait: true`), `timeoutSec` (300 s by default), and when it does not wait, 30 minutes. It is rounded to whole minutes, at least 1 and at most
1440. `budgetSec` is optional on `POST /api/specialist/<name>/ask` and `POST /api/specialist/run/<runId>/send`, a
whole number of seconds, at least 1; anything else is a 400.

## The clock

### On the runner socket

The `send` op takes an optional `deadline`, a ms epoch time in the future:

```json
{ "op": "send", "text": "...", "deadline": 1775739900000 }
```

Anything else is refused with `deadline must be a future time in ms`. A send without it works as before and
touches no clock. `headless.send(name, text, max, deadline)` passes it on.

### The clock file

While a turn with a deadline runs, the runner keeps `<runtime dir>/<name>.clock` next to its socket
(`<runtime dir>/<name>.sock`, a 0700 directory), mode 0600, one line of epoch seconds:

```
<start> <deadline>
```

It is written when the send is accepted and removed when the turn's result arrives, when the turn ends without one
(Claude exited, restart), when the runner stops and when a runner starts.

### The hook

Every chat the runner starts gets `--settings` as inline JSON. It is the chat's settings file (a bot chat's or bot
call's `settings.json` / `call-settings.json`, with their `permissions` and `env`) when there is one, plus one
synchronous `PostToolUse` hook appended to any it already has:

```json
{ "hooks": { "PostToolUse": [{ "hooks": [{ "type": "command", "command": "<repo>/bin/run-clock.sh <runtime dir>/<name>.clock", "timeout": 5 }] }] } }
```

If a settings file can't be read as JSON, its path is passed as before and the chat has no clock. The global hooks
`bin/install-hooks.js` installs are separate and stay asynchronous.

`run-clock.sh <file>` reads only that file and the system clock, no network. With no file, or a file it can't read
as two numbers, it prints nothing and exits 0. Otherwise it prints

```json
{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"Clock: 14:32, 12 of 60 min used, 48 left"}}
```

Minutes used are whole minutes since `<start>`, rounded down; the budget is `<deadline> - <start>` in minutes,
rounded. In `-p --input-format stream-json` mode Claude Code adds `additionalContext` to the conversation after the
tool result. The transcript keeps it as an `attachment` line (`hook_additional_context`), which the chat view does
not show.
