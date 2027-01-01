# How it fits together

```
server.js            HTTP + SSE API, one tick loop (fast while someone is watching, slow when not)
lib/discovery.js     scans devRoot, classifies projects
lib/runtime.js       processes, ports, tmux sessions, containers — attributed to projects
lib/probe.js         process table, ports and GPU from probe/ (Rust, no crates), Node fallback
lib/recall.js        reads and searches every chat through recall/ (Rust, no crates); off without the binary
lib/memory.js        quotes from old chats for bd-recall    lib/mask.js  hides keys in them
lib/detach.js        moves tmux/socat into their own systemd scopes, so they outlive the service, and each chat into a scope
                     that survives when one program in it runs out of memory
lib/headless.js      chats: one headless claude -p per chat, in a tmux pane, behind a unix socket
lib/claude.js        session state from hooks; restore after reboot
lib/usage.js         transcript cost        lib/limits.js   plan limits
lib/schedule.js      queued prompts and auto-resume
lib/gitinfo.js       git diffs/commits      lib/files.js    file tree / editor
lib/expose.js        socat forwards         lib/push.js     Web Push (VAPID + aes128gcm, no deps)
lib/pairing.js       paired devices and who is refused    lib/localtoken.js, bin/local-key.sh  the key the machine's own tools send
lib/appupdates.js    fetches the phone app update that app-update.json names (url, sha256) and hands it to paired phones
lib/health.js        port health            lib/sys.js      system stats (temps kept 30 days, /api/temps?days=N)
lib/worktrees.js     git worktrees (local only)
lib/subagents.js     subagent transcripts
lib/diagnostics.js   the diagnostics file    lib/eventlog.js the events in it
public/              the UI — vanilla JS: app.js + feature modules f-*.js / f-*.css (hooks via feat())
public/shared-chat.js  tool wording, model names and state patches; the phone app carries a copy, so no DOM and no Node
lib/ui-bundle.js     joins the scripts and stylesheets index.html lists into /f-all.js and /f-all.css
bin/                 hook script + installer, HTTPS setup, icon generator,
                     gate.sh (boots an isolated copy, checks every route and the guards)
```

The dashboard never runs a chat in its own process: each one runs in a tmux pane, started with your login
environment (`nvm`, `.bashrc`), and keeps running if the dashboard restarts. tmux is only the engine; there is no
terminal in the app, and a tmux session that is not a chat shows its pane read-only.

## File routes

`<id>` is a project id (`_downloads` and `_pasted` also work for the GET routes). Every `path` is
relative to that root and resolved by `lib/files.js`: `..` segments, NUL bytes, symlinks (also
dangling ones, also in a parent folder) that lead out of the root and paths through a file are
`bad path`; a leading `/` is the root itself, and `%2F` or `\` stay plain characters of a name.

`~dev` is the dev folder itself, for pictures and videos in a folder that is not a project. `GET /api/locate-file?p=<path>`
answers with it, and only `download` takes it. Every other route, every other kind of file, hidden folders and links that
lead to one of them or out of the dev folder are a 404.

- `GET /api/tree/<id>?path=<dir>` — one folder level: `{ path, entries: [{ name, type, path, size?, mtime, status?, changed?, skip? }], git, sub }`.
- `GET /api/read/<id>?path=<file>` — `{ path, size, mtime, binary, truncated, text }` (text up to 2 MB, `null` when binary).
- `GET /api/download/<id>?path=<file>[&inline=1]` — the raw bytes, byte ranges answered, images with an ETag; `GET /api/zip/<id>?path=a&path=b` — one zip.
- `GET /api/paths/<id>` — quick open: `{ paths: [rel], truncated, git }`, sorted. Tracked + untracked,
  not ignored, not deleted (`git ls-files`); outside git a breadth-first walk that skips the noise
  folders and symlinks. Capped at 20 000 paths, `truncated: true` past that.
- `POST /api/savefile` `{ id, path, text, baseMtime?, create?, force? }` (`mtime` is the old name of `baseMtime`)
  - `200 { ok: true, path, mtime, size, created }`.
  - `create: true` writes a new file and makes its parent folders; a normal save needs the file to exist.
    Without `baseMtime` a normal save skips the mtime check.
  - `409` conflict, nothing written: `{ ok: false, conflict: true, exists, error, path, mtime, text, size?, binary?, truncated? }`
    with what is on disk now. `exists: true`: `baseMtime` is not the file's mtime (±1 ms), or `create`
    found the name taken; `exists: false`: the file was deleted (`mtime: 0`, `text: null`).
  - `force: true` writes anyway ("keep mine"), also over a taken name or a deleted file.
  - `400 { ok: false, error }` for `bad path`, `is a directory` or a failed write.
