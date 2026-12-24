# Diagnostics

One file to send when something goes wrong, so the person who helps you can see what happened without your screen.

**Settings → Tools → Diagnostics → Download** (`GET /api/diagnostics`) saves `beast-dash-diagnostics-<date>.json`. Do it
soon after the problem, and say which chat it was and roughly when. Nothing is sent anywhere by itself.

## What is in it

| Key | |
|---|---|
| `dashboard`, `machine`, `claude` | versions of the dashboard, the system, Node and Claude Code |
| `logins` | the id and kind (`claude`, `codex`) of each login |
| `chats` | every session the dashboard knows: login, folder, state, conversation id, whether its conversation file exists and how big it is, earlier conversation files, and what its runner says (state, version, error) |
| `events` | the last 3000 rows of the event log, below |
| `states` | the last 1000 rows of `state/session-log.jsonl`: when each chat changed state |

Not in it: messages, chat titles, what a tool was asked to do, settings. The home folder shows as `~`; mail addresses and
anything that looks like a key, a token or a password show as `[email]` and `[hidden]`. Folder, session and login names
are in it, and an error keeps its own text, so look the file over before you post it in public.

## The event log

`state/event-log.jsonl`, one JSON row per line with `at` (ms) and `kind`. At 1 MB it is cut to the newest half.

| `kind` | |
|---|---|
| `dashboard-started` | the dashboard started: `version`, `pid` |
| `runner-up` | the dashboard connected to a chat's process, new or already running; `startedAt` is when the process started |
| `runner-exited` | a chat's process ended, with `error` |
| `runner-gone` | the dashboard lost the connection to a chat's process |
| `turn-failed` | a turn ended with something other than success: `subtype`, `reason` |
| `conversation` | a chat moved to another conversation, as after `/clear`: `from`, `to` |
| `foreign-hook` | another Claude ran inside the chat and its hooks were ignored: its `sessionId`; one row per conversation |
| `conversation-restored` | a chat showed another conversation than its own and was put back: `from`, `to` |
| `account` | the login of a chat changed: `from`, `to` |
| `push` | what became of a phone notification: `event` (`done`, `permission`, …), `decision` (`sent`, `waits`, `dropped`, `not delivered`), `why`, and `sent`, the number of devices reached |
| `server-error` | an error the dashboard survived: `what`, `text`, `stack` |
| `browser-error` | an error in the page: `text`, `where`, `browser` |

## Reading one

Find the chat in `chats` by its name or folder, then read `events` with the same `tmux` around the time of the problem.

- `transcript.exists: false`, or a `transcript.path` whose name is not the `sessionId`: the chat shows the wrong
  conversation or an empty one.
- `runner: null` or `connected: false` with `inTmux: true`: the chat's process does not answer.
- `runner.error`: why Claude or Codex did not start or stopped.
