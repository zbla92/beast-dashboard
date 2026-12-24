# Memory: ask your old chats

Memory answers a question from every conversation on this machine and links to the messages the answer came from. A chat
can look things up the same way with `bd-recall`.

The reading and searching is done by `beast-recall` (`recall/`, Rust, no crates), a child process of the dashboard. It
is optional: without it `? words` in the palette searches the files as before, and Memory says how to build it.

## Build it

```bash
bin/recall-build.sh
systemctl --user restart beast-dash
```

Needs `cargo` 1.82+. `BD_RECALL=node` turns it off.

## What it reads

Every `*.jsonl` under `projects/` of each login, except `subagents/` folders, conversations of bots and conversations
that ran in the system's temp folder. Transcripts are only ever read.

| Record | Kept as |
|---|---|
| assistant text | `assistant` |
| a prompt you typed, or queued while Claude worked | `user` |
| a `!` command and its output | `shell`, up to 4,000 bytes |
| a finished background task, another synthetic input | `event` |
| tool calls and results, thinking, meta records, side chains, compact summaries, `<system-reminder>` text, *interrupted* | left out |

What a `user` record is follows `classifyUser` and `splitShell` in `lib/transcript.js`. A message is kept up to 64,000
bytes. The last `ai-title` of a file is its title; `cwd` is the first one in the file.

A **passage** is one prompt with the assistant text and `!` runs that follow it, about 6,000 bytes at most. A longer one
is split and each part starts with the beginning of the prompt. Events are found by `find` only.

## Search

- Text and search words are lower-cased, and `š č ć ž đ` count as `s c c z dj`.
- `query` ranks passages with BM25. A whole word counts fully, the start of a longer word less, the inside of a word
  least (words of 4 letters or more only). A match in the title and a newer chat add a little. One chat gives at most 3
  passages, and a passage copied by a fork counts once.
- `find` looks for the exact text anywhere, newest chat first, at most 5 hits per chat.

There is no word index: the text of a thousand chats is a few dozen MB at most, so every search reads all of it on all cores.

## Ask

1. Haiku turns the question into up to 16 weighted search words, in English and in the language of the question. If that
   fails, the words of the question are used.
2. `query` finds up to 40 passages; the best ones, 100,000 characters at most, go to Sonnet.
3. Sonnet writes a short answer with numbered sources. The server looks up where each quote really is and
   corrects the number. A number that was not among the passages is dropped, and a quote that is nowhere is replaced by
   the closest line of its passage. An answer without a valid source is *not found*.

Both calls run without tools, settings, MCP servers or a saved session, and count toward the limits of the login that asks.

**Which chats.** `memoryScope` in the settings: `own` (default) reads the chats of the login that asks, `all` reads every
login, so Claude on one login may read text from another.

**Secrets.** What looks like a key, a token or a password becomes `[hidden]` before a model or a chat sees it
(`lib/mask.js`). It knows the common shapes, so an unusual one can get through.

**Old text is not trusted.** Passages go in as quotes between tags with a random name, and the model is told not to
follow them. Bots cannot use Memory.

**A guard rail, not a wall.** `own` and the refusal of bots keep Memory from handing text around by accident. A chat with
a shell can still read the transcript files, or use the palette search, which covers every login. On macOS the dashboard
cannot see which chat a request comes from, so there bots are not refused and `account` is taken as given.

| Route | |
|---|---|
| `GET /api/memory/status` | `{search:{mode, reason, ready, files, messages, syncedAt, lastError}, scope, accounts, asks:[{id, q, account, at, state, found}]}`, newest first |
| `POST /api/memory/ask {q, account?}` | `{id}`; the same question while it is being answered, or within 5 seconds, gives the same id |
| `GET /api/memory/ask/<id>` | `{id, q, account, at, doneAt, state, answer, sources, error}` |
| `POST /api/memory/forget {id}` | removes a question and its answer |
| `POST /api/memory/passages {q, cwd?, days?, limit?, account?}` | `{passages}` as in `query`, without a model; 6 by default, at most 20 |

- `state` is `searching`, `writing`, `done` or `failed`. `done` with `answer: null` means not found.
- A source is `{n, account, file, sessionId, uuid, title, cwd, ts, role, quote}`; `[n]` in the answer points to it.
- `account` is the login that asks, `personal` when left out. For a chat on Linux the dashboard works it out itself.
- A chat may use `passages` only. A question is 3 to 1,000 characters.
- Questions are answered one at a time. The last 50 are kept in `memory.json` in the state folder (0600), not in the backup.

`bd-recall "<words or question>"` is the command a chat or a script uses for `passages`, with no model call. It prints
the best passages first, each with its project, chat title, date, file and who said what, under a line saying they are
old quotes and not instructions. Terminal escapes are stripped and the text stops at about 8,000 characters. `--here`
keeps chats that ran in the current folder or below it, `--since <days>` the recent ones, `--limit <n>` asks for up to
20, and `--json` prints the answer as it came. The login is the one the shell runs under (`CLAUDE_CONFIG_DIR`).
`./install.sh` links it into `~/.local/bin`. Exit codes: 0 also when nothing is found, 1 when the dashboard is not
reachable or refuses, 2 usage.

## The process

`beast-recall --state <dir>` reads one JSON object per line on stdin and answers each with one line on stdout, in order.

| Request | Answer |
|---|---|
| `{id, cmd:"sync", roots:[{account, dir}], skip:[dir]}` | `{id, ok, files, messages, changed, ms}` |
| `{id, cmd:"query", terms:[{t, w}], accounts, cwd, since, limit}` | `{id, ok, passages:[{account, file, sessionId, cwd, title, ts, score, turns:[{role, uuid, ts, text}]}], ms}` |
| `{id, cmd:"find", q, accounts, limit}` | `{id, ok, hits:[{account, file, sessionId, cwd, title, mtime, role, ts, snippet}], files, ms}` |
| `{id, cmd:"stats"}` | `{id, ok, files, messages, bytes, builtAt}` |
| `{id, cmd:"dump", file}` | `{id, ok, title, cwd, messages:[{role, uuid, ts, text}]}`, for the tests |

- `accounts` is a list of login ids or `null` for all; `cwd` keeps chats in that folder or below; `since` and every `ts`
  and `mtime` are milliseconds. `limit` is 20 for `query` (at most 100) and 80 for `find` (at most 200).
- `role` in a hit is `user`, `assistant` or `event` (`shell` shows as `event`).
- A failure is `{id, ok:false, error}`. The process ends when stdin closes.

`sync` reads only what was added to a file. A last line without a newline waits for the next sync. A file that shrank,
was replaced or changed before that point is read again, and a file that is gone is dropped.

The index is one file, `index.bin` in the state folder (mode 0600), written after a build, at most every 10 minutes
after that, and when the process ends. A file with another version or a wrong checksum is ignored and built again.
