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
