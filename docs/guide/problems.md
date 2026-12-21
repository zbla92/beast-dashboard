# Problem reports from a chat

Runs nobody watches (a bot call) find things that are broken around their task: a file that is
not there, a credential that is refused, a tool that fails without an error, a task that can't be done as written.
`bd-report` lets the agent say so in one line and carry on. The report shows up in the dashboard, without a
push, and stays on disk for later audits.

```bash
bd-report "the staging .env has no DATABASE_URL, skipped the migration check" --kind missing-file
bd-report "gh says the token is expired; could not read the CI logs" --kind credential
bd-report --list
```

It returns at once (no waiting for an answer). `./install.sh` links it into `~/.local/bin` next to `bd-chat`.

This page is the contract between the server (`lib/problems.js`, the routes in `server.js`), the command and the
cards in the UI. Change it only on purpose, and all of them together.

## Who may report

Only a process that runs inside a chat the dashboard runs, checked exactly as for `bd-secret`
([Who may ask](secrets.md#who-may-ask)): the loopback socket, `ss`, the parent walk to a tmux pane, a known chat
with a folder. The server does not take the session or folder from the request. Chats and bot calls run their
agent under the chat's tmux pane, so both can report. Processes outside a chat, tmux sessions that are not chats and
macOS are refused.

## Where it lives

`state/problems.json`: an array, newest first, at most 200 reports; an older one drops off when a new one comes.
It is written like the other `state/` files (whole file, temporary file and rename).

A report:

```json
{
  "id": "q7Rk2mXc9TbLw0Ze",
  "at": 1765207800000,
  "session": "claude-chat-261208-1530",
  "cwd": "/home/me/dev/shop",
  "kind": "credential",
  "text": "gh says the token is expired; could not read the CI logs",
  "seen": false
}
```

| field | |
|---|---|
| `id` | 16 characters `[A-Za-z0-9_-]` |
| `at` | ms since epoch, when the server got it |
| `session` | tmux name of the chat that reported |
| `cwd` | that chat's folder |
| `kind` | `missing-file`, `credential`, `tool`, `task` or `other` |
| `text` | the report, trimmed, at most 2000 characters (longer text is cut); line breaks are kept |
| `seen` | `false` until you mark it seen in the dashboard |
| `login` | only on `login` cards a bot run raised whose answer named a site: `{ bot, site, user, password }`, the last two being credential names (bots, section 7) |

## CLI side

```
bd-report "<what is wrong>" [--kind missing-file|credential|tool|task|other]
bd-report --list
```

`--kind` defaults to `other`. The port comes from `BEAST_DASH_PORT`, then `state/settings.json`, then 8787, as
`bd-ask`.

`POST /api/problem` on `127.0.0.1:<port>` with `{ "text": "<what is wrong>", "kind": "<kind>" }` (`kind` optional).

| status | body | |
|---|---|---|
| 200 | `{"ok":true,"id":"<id>"}` | kept and shown |
| 400 | `{"ok":false,"error":"..."}` | body not a JSON object, `text` not text or empty, unknown `kind` |
| 403 | `{"ok":false,"error":"..."}` | the caller is not in a chat the dashboard runs |
| 405 | `{"ok":false,"error":"POST only"}` | |

`bd-report --list` reads `GET /api/problems` and prints every kept report, newest first: a line with the local
time, kind, chat and `seen` or `unseen`, then the text indented by two spaces. With no reports it prints
`no reports`.

### Exit codes

| | |
|---|---|
| 0 | reported (prints `reported`), or the list was printed |
| 1 | refused (not a chat) or the server failed; the reason on stderr |
| 2 | usage |
| 3 | dashboard unreachable |

## Browser side

### Unseen reports

`state.problems` in `/api/state` and in the `state` / `patch` events of `/api/events`: an array, newest first, of
the unseen reports only, each in the shape above (`seen` is always `false` there). A report leaves the list when it
is marked seen.

A report sends no push: the agent carries on and nothing waits for you. Only a `login` card, which a bot run raises
when a site needs you to log in, sends one: `kind: "problem"`, tag `problem-<id>`, link
`/?term=<session>`, title `<chat> · reported a problem`, body the first line of the text (at most 80 characters).
It follows the same switches as the other pushes (Settings → notify, where `notify.problem: false` turns it off,
muted chats, side chats, quiet hours), at most one per chat in 30 seconds, and while you are at the dashboard it is
held like a done push and dropped if you open that chat before it goes out.

### Routes

Both are same-origin; the guards in `server.js` (Host allow-list, Origin check, `Sec-Fetch-Site`) apply as to every
`/api` route.

`GET /api/problems`: 200 `{ "ok": true, "problems": [ <report>... ] }`, every kept report, seen or not, newest
first.

`POST /api/problem/<id>/seen` with `{}`

| status | body | |
|---|---|---|
| 200 | `{"ok":true}` | marked seen (also when it already was) |
| 403 | `{"ok":false,"error":"..."}` | the caller is inside a chat, or where it runs cannot be checked: only the dashboard marks reports seen |
| 404 | `{"ok":false,"error":"..."}` | no kept report with that id |
| 405 | `{"ok":false,"error":"POST only"}` | |
