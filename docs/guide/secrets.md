# Secrets and sudo from a chat

An agent sometimes needs an API key or a root command. Asking for it in the chat puts the value in the transcript,
where every later turn, every summary and every subagent can read it. `bd-secret` and `bd-sudo` ask you on a card in
the dashboard instead. The value goes from your browser to the server and from there into a file or to `sudo`, and
never into the conversation. A key you gave once is kept for the project, so no chat asks for it again
([Kept values](#kept-values)).

```bash
bd-secret STRIPE_KEY --note "for the payment tests"           # writes STRIPE_KEY=... into ./.env
bd-secret DATABASE_URL --file config/local.env
bd-sudo apt-get install -y jq
bd-sudo --note "the service file changed" systemctl restart nginx
```

Both block until you answer, for at most 10 minutes. Give the Bash call a timeout of 600000 ms so it is not cut
off earlier. `./install.sh` links both commands into `~/.local/bin` next to `bd-chat`. Every chat the dashboard runs
knows both commands from its system prompt, even when the `dashboard` agent rules are not set.

**In a bot** `bd-secret NAME` does not write a file and does not wait. The bot gets the value as a credential of its
own, so the dashboard puts a card in the bot's chat, or in the chat that called the bot, and the command ends at once
([Problem reports](problems.md#cards-that-ask-for-access)). The card stays until you answer it. `--file` is ignored there, and `bd-sudo` works
as in any chat.

This page is the contract between the server (`lib/secrets.js`, the routes in `server.js`), the two commands and
the card in the UI. Change it only on purpose, and all of them together.

## Kept values

A value saved on a card, or from the message box, is also kept in `~/.beast/secrets.json` (mode 0600, plain text, in no
repo; `BD_SECRETS_FILE` overrides the path). It is kept per project: the main checkout of the chat's repo, so all its
worktrees and folders share it; without a repo, or with worktrees of a bare repo, the chat's folder. The next `bd-secret NAME` in that project writes it
into the asked file at once, without a card. With **Use in all my projects** ticked on the card it is kept under `*` instead
and every project gets it that way. A value of the project itself goes first. A sudo password and a bot's credentials are not kept there.

| the agent runs | what happens |
|---|---|
| `bd-secret NAME` | a value in the target file stays and is used (and is kept when none is kept yet); else the kept one is written; else a card |
| `--rejected "<what failed>"` | a card that shows the reason. When the file holds another value than the kept one, the kept one is written instead |
| `--new` | a card always: you announced a new value |
| `--once` | a card always, and nothing is kept: a one-time code, or a value you do not want kept |
| `--from <project>` | the value kept for another project (folder name or full path) is written, and kept for this one too |
| `--list` | the kept names, notes and projects, never values |
| `--forget NAME` | drops the kept value of this project, with `--all` the one kept for all projects; files that hold it stay |

Only one of these flags fits in a call. `--once` that joins an open card turns keeping off for that card.

When a card is shown and another project keeps a value under the same name, the card offers it: **Use the one from
shop**. At most three, the newest first, the same value once; never with `--new` or `--once`, and with `--rejected` not
the value that was refused. The value is then kept for this project too. It is never taken without your tap, because the same name
often means another key in another project.

The tick is on from the start when the value that was refused or is being replaced is the one kept for all projects, so the new
one replaces it everywhere. Ticking it drops the project's own value of that name; those of other projects stay.

Every chat in a project can read what is kept for it, and `--from` reaches the other projects: like any `.env`, the
file is open to every process of your user. When the file is not valid JSON it is left alone, cards work as before and
nothing more is kept until you fix or remove it.

## Who may ask

Only a process that runs inside a chat the dashboard runs. The server does not believe anything the caller says
about itself. For every ask it:

1. takes the TCP connection's own address pair (`req.socket`), which must be loopback;
2. finds the process that owns the other end with `ss -tnpH state established src <client> dst <server>`;
3. walks that process's parents through `/proc/<pid>/stat` (at most 64 steps) until one is the first process of a
   tmux pane (`tmux list-panes -a -F '#{pane_pid} #{session_name}'`);
4. accepts the ask only if that tmux session is a chat the dashboard knows (`mode: "chat"`, not gone) with a
   folder, and every process on the socket leads to the same chat.

Anything else is refused with 403: a request over the tailnet, a process outside tmux, a process that left its
session (double fork, reparented to init), a terminal session, an unknown session, a socket that several chats
share, macOS (no `/proc`; the commands say so).

Why not the way `bd-ask` and the hooks do it: they send the tmux session name (`$TMUX`, `x-tmux-session`) and the
server trusts it, so any local process can claim any session. That is fine for a "who asked" label, not for a card
that collects a secret and writes it into that session's folder. The parent chain can't be faked by a process
outside the chat: its parents are what the kernel says they are. A process inside the chat can of course ask; that
is the point. Terminal sessions are refused because their folder comes from hook posts, which are not bound to the
caller.

## Where it lives

Pending asks live in the server's memory only: never in `state/`, never on disk. An answered value goes to the target
file and to the kept values. A restart drops them; the
waiting commands see the connection close and exit 1.

## CLI side

`POST /api/secret/ask` on `127.0.0.1:<port>` (port: `BEAST_DASH_PORT`, then `state/settings.json`, then 8787, as
`bd-ask`). JSON body:

| kind | fields |
|---|---|
| `secret` | `name` (env var name: `^[A-Za-z_][A-Za-z0-9_]{0,127}$`), `file` (absolute path), `note` (optional, up to 500 characters); optional `rejected` (text), `new`, `once` (`true`), `from` (text), see [Kept values](#kept-values) |
| `sudo` | `argv` (1-64 strings, each up to 4096 characters, no NUL), `cwd` (absolute; the chat's folder when it is not a directory), `note` (optional) |

A refused ask gets plain JSON with a status code and creates no card: 400 bad input, 403 caller not in a chat,
404 unknown route or nothing kept for `from`, 405 not POST. `{ "ok": false, "error": "<text>" }`.

An accepted ask gets `200`, `content-type: application/x-ndjson`, and the connection stays open. One JSON object per
line:

| line | when |
|---|---|
| `{"state":"pending","id":"<id>"}` | first, right away: the card is shown |
| `{"state":"saved","file":"<abs path>","kept":true}` | secret written (last line); `kept` is `false` with `--once` or when it could not be kept |
| `{"state":"saved","file":"<abs path>","held":"kept"}` | no card: the kept value was written, or with `"file"` the file had one already (first and last line) |
| `{"state":"running"}` | sudo: the password was typed, the command starts |
| `{"out":"<text>"}` / `{"err":"<text>"}` | sudo: the command's stdout / stderr as it comes |
| `{"state":"exit","code":<int or null>,"signal":"<name or null>"}` | sudo: the command ended (last line) |
| `{"state":"declined"}` | you said no (last line) |
| `{"state":"timeout"}` | no answer in 10 minutes (last line) |
| `{"state":"error","error":"<text>"}` | the write or the start of sudo failed (last line) |
| `{"state":"asked","name":"<NAME>","bot":"<bot>"}` | a secret asked for by a bot: its card is shown (first and last line) |

A bot's ask is refused with 400 when the name is not one a credential can have ([Bots](bots.md#7-credentials)), and
with 409 when the bot is not a Claude bot or when no chat is watching the call: a terminal, a schedule, another bot.
The error then tells the bot to finish and name the key in its answer.

One ask, one card: an ask from the same chat with the same kind, name and file (for sudo: the same command and
folder) while a card for it is open joins that card instead of adding one. It gets the same `pending` line with the
same id and every line after it, the card's `expiresAt` moves to 10 minutes after the newest ask, and the note stays
the first one. What the card offers follows the newest ask. A retried or backgrounded `bd-secret` therefore never leaves a second card.

If a command goes away (Ctrl-C, Bash timeout) while the card waits, the card stays for the others that wait on it
and is removed when the last one is gone. If they all go away while sudo runs, the server sends `SIGTERM` to `sudo`,
which passes it on to the command (the server cannot signal a root process itself).

`POST /api/secret/list` with `{}` answers `{"ok":true,"projects":[{"project","here","all","names":[{"name","note","at"}]}]}`
(`project` is `*` and `all` is true for what is kept for all projects), `POST /api/secret/forget` with
`{ "name": "NAME", "all": false }` answers `{"ok":true,"forgot":true,"all":false}`; `all` in the answer says that nothing was
dropped and the name is kept for all projects. Both only from a chat, checked as
an ask, and not from a bot (409).

### Exit codes

| | `bd-secret` | `bd-sudo` |
|---|---|---|
| saved / ran | 0, prints `saved NAME to <file>` | the command's exit code (128 + signal number when killed) |
| asked, in a bot | 0, prints `asked for NAME on a card` and that the bot should finish its turn | |
| declined | 5, prints `declined` | 5, prints `declined` |
| refused or failed | 1 | 1 |
| usage | 2 | 2 |
| dashboard unreachable | 3 | 3 |
| no answer in 10 minutes | 4 | 4 |

`bd-sudo`'s own codes can collide with the command's; its stderr line (`bd-sudo: ...`) says which it was.

## Browser side

### The pending cards

`state.secrets` in `/api/state` and in the `state` / `patch` events of `/api/events`: an array, oldest first, of

```json
{
  "id": "Xb3k9QmT2vLp0aZr",
  "kind": "secret",
  "session": "claude-chat-261208-1530",
  "name": "STRIPE_KEY",
  "file": "/home/me/dev/shop/.env",
  "note": "for the payment tests",
  "command": null,
  "cwd": null,
  "keep": true,
  "all": false,
  "others": [{ "project": "/home/me/dev/blog", "name": "blog" }],
  "at": 1765207800000,
  "expiresAt": 1765208400000
}
```

| field | secret | sudo |
|---|---|---|
| `id` | 16 characters `[A-Za-z0-9_-]` | same |
| `kind` | `"secret"` | `"sudo"` |
| `session` | tmux name of the chat that asked | same |
| `name` | the variable | `null` |
| `file` | absolute real path that will be written | `null` |
| `note` | the agent's reason or `null` | same |
| `command` | `null` | the command, shell-quoted for display; an argument with a line break, another control character or a bidi mark is shown as bash `$'…'` with escapes (`\n`, `\t`, `\x1b`, `\u202e`), so the text is one line and reads as what runs |
| `cwd` | `null` | where it runs |
| `keep` | the value will be kept for the project | `false` |
| `all` | the tick for all projects is on from the start | `false` |
| `others` | where else a value under this name is kept (`*` for all projects), never the value | `[]` |
| `at`, `expiresAt` | ms since epoch; `expiresAt` = `at` + 10 minutes | same |

A card leaves the list the moment it is answered, declined, timed out or every command waiting on it went away. A
sudo card leaves when the password is accepted for the run, not when the command ends.

The chat draws its cards through the request list (`FEAT.secret.requests`, ids `s:<id>`), so a card appears without
waiting for the transcript to change. After Save, Send or Decline the card shows `saved`, `sent` or `declined` for
6 seconds and then leaves on its own timer, even before the state update arrives. A 404 or 409 on answer means
another device answered first: the card says "Answered on another device" for 2 seconds and leaves, with no error.

When a card appears the server also sends the `ding` event (`{ tmux, state: "permission", title }`) and a push
(`kind: "secret"`, tag `secret-<id>`, link `/?term=<session>`) whose text holds the chat, the variable name and file
name or the command, never a value. The push follows the same switches as permission pushes (Settings → notify,
muted chats, quiet hours).

### Answering

Both are same-origin `POST`s with a JSON body; the guards in `server.js` (Host allow-list, Origin check,
`Sec-Fetch-Site`) apply as to every `/api` route.

`POST /api/secret/<id>/answer` with `{ "value": "<text>" }`, or `{ "use": "<project>" }` with a `project` from `others`; optional
`"all": true` keeps it for all projects

| status | body | |
|---|---|---|
| 200 | `{"ok":true,"state":"saved","file":"<abs path>","kept":true}` | secret written |
| 200 | `{"ok":true,"state":"running"}` | sudo started |
| 400 | `{"ok":false,"error":"..."}` | bad body, a `use` the card does not offer or that is no longer kept, empty value, a newline or NUL in it, too long (secret 64 KiB, password 1 KiB) |
| 403 | `{"ok":false,"error":"..."}` | the request comes from a process inside a dashboard session: agents can't answer cards. The check (the same `ss` and parent walk as for an ask) runs for every connection from one of the host's own addresses: loopback, and every address of its network interfaces, so going through the LAN or tailnet address doesn't skip it. When `ss` fails for such a connection the answer is refused too |
| 404 | `{"ok":false,"error":"..."}` | no such card (answered, declined, timed out, gone) |
| 500 | `{"ok":false,"error":"..."}` | the file could not be written; the card is gone and the command gets `error` |

`POST /api/secret/<id>/decline` with `{}`: 200 `{"ok":true,"state":"declined"}`, 403 and 404 as above.

The value is never echoed in a response, never in an error message (a body that is not JSON gets a fixed
`bad request body`, not the parser's message, which quotes the input), never logged, never in a push, never in
`state`. After the write, or after it went to `sudo`'s stdin, the server drops its reference.

## A key pasted into the message box

The message box and the side chat box look for keys on paste and once more on send (`public/f-keys.js`). The shapes
live in `public/key-shapes.js`, which `lib/mask.js` uses too: private key blocks and tokens with a known prefix.
Passwords, keys without a known prefix, quoted text and attached files are not checked. A hit opens a card above the
box with the key masked and a name for it. **Save to .env** calls the route below and puts "NAME is saved in .env" in
the text; **Paste as text** (**Send as text** on send) leaves the key in. Until then the key is only in the memory of
the page: a draft that holds one is stored with `[hidden]` in its place. After a failed save the card and the text stay,
also when another chat was opened in between, and the page does not reload for an update while it holds a key.

`POST /api/secret/save` with `{ "session": "<chat>", "items": [{ "name": "...", "value": "..." }], "replace": ["NAME"] }`,
at most 12 items, writes to `.env` in the chat's folder with the rules below. A private key block becomes one line in
double quotes with `\n` for its line breaks.

| status | body | |
|---|---|---|
| 200 | `{"ok":true,"state":"saved","file":"<abs path>","kept":true}` | all written |
| 200 | `{"ok":false,"exists":["NAME"]}` | these names hold another value and are not in `replace`; nothing is written |
| 400 | `{"ok":false,"error":"..."}` | bad name or value, the same name twice, `.env` is a symlink |
| 403 | `{"ok":false,"error":"..."}` | the request comes from a process inside a dashboard session, checked as for an answer |
| 404, 409 | `{"ok":false,"error":"..."}` | the chat is gone; the chat is a bot, which keeps its keys on its Access tab |
| 500 | `{"ok":false,"error":"..."}` | the file could not be written |

## Writing the secret

At ask time the server resolves the folder of `file` with `realpath` and requires it to be the chat's folder (also
resolved) or inside it. The file itself must be a regular file or not exist yet; a symlink is refused. The file that
is written is `<real folder>/<base name>`, so a symlink higher up that points out of the project fails the check
rather than being followed. Folders are never created. The same check runs again when the answer arrives: if the
path no longer resolves to the same file (a folder on the way was swapped for a symlink), nothing is written, the
answer gets 500 and the command `error`.

On save, the existing file is read without following links (`O_NOFOLLOW`, at most 1 MiB). Every line that sets the
name (`NAME=` or `export NAME=`) is dropped, a quoted value over several lines as a
whole, and one `NAME=value` line takes the place of the first of them, or is
added at the end. The value is written as typed, without quotes. The new text goes to a temporary file in the same
folder created with mode 0600, then replaces the target by rename, so the result is always mode 0600.

## Running sudo

`/usr/bin/sudo -k -S -p <marker> -- <argv...>` in `cwd` (by full path, not through the dashboard's `PATH`), with the dashboard's environment. `-k` makes sudo ask for the
password even when it has a cached login and leaves no cached login behind. The prompt is a random marker, not
`''`: the server writes the password (and closes stdin) only when the marker shows up on stderr, which means sudo
itself is reading it. When no prompt comes (a `NOPASSWD` rule), stdin is closed without the password as soon as the
command prints anything or after 5 seconds, so the password never reaches the command. A wrong password makes sudo
prompt again; it reads end-of-file and fails, and its message reaches the command's stderr. The marker is removed
from the output.

The command gets no stdin of its own. The 10-minute limit covers waiting for you, not the run.

## Limits

- The answer check follows the process tree. A process that leaves its chat's tree (`setsid`, `systemd-run --user`,
  a double fork reparented to init) can't be traced back to the chat and can answer a card. The check stops an
  agent's plain `curl`, not one that sets out to get around it.
- It does not protect against a process of the same user that changes the user's own files (the dashboard's code,
  the shell profile, the `.env` itself).
