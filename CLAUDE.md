# beast-dash

A live dashboard that runs Claude chats all day. People use it from a laptop and a phone; breaking it breaks their work.

- Zero dependencies: plain Node (`server.js`, `lib/*.js`) and a vanilla frontend in `public/`. Don't add npm packages.
- Features live in `public/f-<name>.js|css` and register `FEAT.<name>` hooks that `app.js` calls through `feat()`.
- A chat feature is built on the web and in the phone app, or gets a row in `docs/guide/web-and-app.md` with the reason. Pure logic goes to `public/shared-chat.js`; a field the app reads goes in `test/fixtures/app-contract.json`.
- A change that the app shares (`public/shared-chat.js`, `test/fixtures/app-contract.json`, a feature on both sides) is finished only when the app has it: `bun tools/shared.ts` in `../beast-dash-mobile`, its half of the feature, then `scripts/release.sh status` there says whether an update over the dashboard is enough or the stores are needed. Both halves go out in one dashboard release.
- `bin/release.sh` releases the version at the top of `docs/guide/whats-new.md` (gate, tag, GitHub release, live install); `bin/release.sh status` lists what is not released yet. Publishing needs the owner's word, once or as a standing rule.
- Cards are never see-through: every new card, panel or section box joins the shared card selector in `public/f-cards.css` (`--card-fill` + `--card-blur` backdrop), like `.tile`, `.hm-mach`, `.an`. A card with only a tint and no backdrop shows what is behind it on the phone. Check it at phone width before calling a card done.
- Process table, listening ports and GPU (NVML via dlopen) come from `probe/` (Rust, no crates, `beast-probe` child process); `lib/probe.js` falls back to the Node code per call and for good after 3 failures in a row. Containers come from the Docker socket, falling back to `docker ps`. `BD_PROBE=node` turns all of these back to the old path. Keep the fallbacks (`readProcs`, `listeningPorts`, hogs `readStat`, `nvidia-smi`, `dockerCli`) working.
- Runs on Linux and macOS. macOS code lives in `lib/mac/` and `mac/` (launchd agents, `install-mac.sh`); shared modules reach it through a one-line `if (mac) return mac.x()` at the top of the function that reads the machine, with the Linux code below left untouched so upstream merges stay clean. Never break the Linux path for macOS or the reverse. See `docs/guide/macos.md`.
- tmux panes of dev servers and other sessions show as a read-only `<pre>` polled from `/api/pane/<name>` (`capture-pane`); there is no web terminal.
- Never kill tmux sessions (`claude-*`, `bd_*`) and never `tmux kill-server`; test tmux in a throwaway session on your own socket.
- Keep the security guards in `server.js` (Host allow-list, same-origin Origin check, `Sec-Fetch-Site: cross-site` block on /api). Never send `access-control-allow-origin: *`.
- Anthropic endpoints (`lib/limits.js`): poll at most every 15 min, back off on 429.
- Session order in the UI is fixed (alphabetical by tmux name) — never sort by state.
- Updating an install goes through `./install.sh --update` (`./install-mac.sh --update`) in the folder the service runs from; never re-clone, `git clean -x`, `git stash -u` or touch `state/`. Features under Removed in `docs/guide/whats-new.md` stay removed.
- `state/` and `state-backups/` are runtime state; don't edit by hand. Claude hooks post to `/api/hook` — keep that endpoint stable.
- Plans for multi-step work live outside the repo in the plan store (`bin/plan`, format in `docs/guide/plans.md`), in English, and are never committed. Change task status only through `plan` (start / done / fail / ask). Legacy `docs/<topic>/PLAN.md` + `PROGRESS.md` stay gitignored: the dashboard shows any committed plan as a plan card to everyone who clones the repo.

## Checks

Only for a change to the code of this repo, before it is committed. Never for an install, an update or a question: a release is already tested.

- Before a commit: `bin/check.sh` checks the syntax of the files changed since `main` and runs every unit test, slowest files first (about 17 s). A file that fails is run once more by itself; a `FLAKY` line names one that passed then; say it in your report when the line says it happened before, because a test that fails only under load can be a real bug. The last line is `tests: PASS` or `tests: FAIL`.
- One file while you write or fix a test: `node bin/tests.js test/x.test.js`. (`node --test test/*.test.js` still works; the `test/` form fails on Node 24.)
- `bin/gate.sh <port>` boots an isolated copy (`BD_TEST=1`, own state, loopback) on a free port and checks every route and guard. Never use the live dashboard's port. `bin/release.sh` runs it; by hand only for a change to `bin/gate.sh` itself.
- Wait for the thing itself, not for a fixed time: poll its port, file or output in a short loop with a limit, or use the finish event of a background command. No `sleep 10` before a look. A slow test usually waits out a timeout: find what it waits for before raising a limit.
