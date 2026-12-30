# Setting up Beast Code — instructions for an agent

You are installing Beast Code on the machine it will run on (the **dev server**), for a user who
will open it from another machine (laptop/phone). Read this whole file first, then work top to
bottom and verify after every step. Do not skip the verification lines — most of what goes wrong
here fails silently (a service that restarts in a loop, a hook that never fires).

## What this is

A zero-dependency Node HTTP server (no npm install — everything is Node stdlib) that runs **Claude
Code** sessions as chats and shows them in a web app: what every session is doing, what it changed,
the repos with work in progress, plans, the machine and the spend. Each chat is a headless
`claude -p` that the dashboard drives itself; Claude Code hooks tell it when a session is thinking,
waiting for permission or done.

tmux is the engine under the chats (each one runs in a tmux pane, so it survives a dashboard
restart). It must be installed; the user never works in it. tmux sessions that are not chats show as
a read-only pane view.

All mutable state lives in `state/` (gitignored). Nothing in the repo needs editing to run it —
configuration is done in the ⚙ Settings UI, which writes `state/settings.json`.

## Before you start — ask the user

1. **Where is their code?** The default `devRoot` is `~/dev`. Projects are discovered under it, and
   the *first folder level* under `devRoot` becomes the project's "org" (colour-coded grouping).
   So `~/dev/acme/web` → org `acme`, project `web`. If their layout is flat, tell them the org
   grouping will be empty — that is fine, not a failure.
2. **How will they reach it?** This matters most; see *Access* below.
3. **Do they use Claude Code, and with one login or two?** The hook installer writes to
   `~/.claude/settings.json` and, only if that folder exists, `~/.claude-company/settings.json`
   (a second login started with `CLAUDE_CONFIG_DIR=~/.claude-company`). If they use two, ask what
   to call them and set `accountLabels` in Settings.
4. **Do they want plans?** Agents keep multi-step plans outside the repos and the dashboard shows them
   live. It is off by default. See *Plans* below.
5. **Do they want the agent rules in their `CLAUDE.md`?** They choose in the dashboard: Settings →
   How Claude works. Don't walk them through every option in the terminal; ask only if they would rather do it
   there. See *Agent rules* below. Never add any without a yes.

## Requirements

Node 18+ (no external packages; developed on v24), Claude Code, and Linux with systemd (or macOS,
see [docs/guide/macos.md](docs/guide/macos.md)). Then:

| Tool | Needed for | Without it |
|---|---|---|
| `tmux` | **required** — the engine under every chat | the installer stops |
| `git` | branch/dirty/ahead-behind, the Code view, worktrees, checkpoints | those stay empty |
| `socat` | auto-forwarding loopback ports onto the tailnet | ⇄ tunnels do nothing |
| `docker` | container list and compose actions | docker section stays empty |
| `tailscale` | the intended remote access path | see *Access* |
| `jq` | smaller Claude hook payloads | falls back to a size cap |
| `python3` | only `bin/make-icons.py`, for regenerating PWA icons | nothing at runtime |
| `nvidia-smi` | GPU tile in the system stats | tile is omitted |
| `cargo` | building the Rust process probe (`bin/probe-mode.sh build`, then `rust`) | Node reads /proc and spawns `ss` — same data, a little slower |

`sudo apt install tmux socat git jq` covers most of it. Install what's missing, then say which
optional tools you skipped and what the user loses — don't silently install docker or tailscale.

## Access — decide this before installing

The server listens only on `127.0.0.1:8787` and on the machine's Tailscale IPs (re-checked every 15 s,
so it binds once tailscale is up), and **rejects every request that is not from `127.0.0.1` or a
Tailscale address** (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`, plus any `allowedPrefixes` the user set) —
see `allowed()` in `server.js`. It also only answers to its own host names (localhost, IP addresses,
`*.ts.net`, `publicHost`, `allowedHosts`) and refuses cross-site requests, so a web page in the user's
browser cannot talk to it. That is the security model; the dashboard drives Claude sessions that run
commands as the user, so it must not be exposed.

- **Tailscale (what this was built for).** Install tailscale on the server and the client, then reach
  it at `http://<tailscale-ip>:8787`. `install.sh` adds a ufw rule allowing the `tailscale0`
  interface. For push notifications and PWA install you also need HTTPS: run `./bin/enable-https.sh`
  after enabling HTTPS Certificates in the Tailscale admin console (it sets up `tailscale serve`,
  putting the dashboard on a secure origin — required, because the service worker and
  push only work in a secure context).
- **No tailscale.** Everything still works over localhost. From another machine, tunnel:
  `ssh -L 8787:localhost:8787 <server>` and open `http://localhost:8787`.
  Push notifications will not work (no HTTPS origin) — tell the user this rather than trying to
  widen the `allowed()` check.
- **Do not** put this on a public IP or behind a plain reverse proxy. If the user asks for that,
  stop and tell them what it means: anyone reaching it gets a root-equivalent way to run commands on their dev box.
  Nothing asks who they are until the user turns on [paired devices](docs/guide/access.md#paired-devices), and that is
  meant as a second lock on a private network, not as a reason to open the port.

## Install

A person at their own terminal can use the [one-command install](docs/guide/install.md#quick-start) instead. An agent
that already runs on the machine follows the steps below.

```bash
git clone https://github.com/zbla92/beast-dashboard.git ~/beast-dash   # any path works; the installer adapts
cd ~/beast-dash
./install.sh
```

`install.sh` is idempotent — re-run it after changing node version or moving the repo. It:

1. checks for Node 18+ and tmux;
2. writes `~/.config/systemd/user/beast-dash.service`, substituting the real node dir and the
   real repo path into the shipped unit template, and installs the voice unit (it only runs when
   the mic is used);
3. enables and starts the service, and removes the old `beast-term` unit if one is left over;
4. registers the Claude Code hooks (`node bin/install-hooks.js`);
5. offers the agent rules (`node bin/agent-rules.js --ask`). Without a terminal, which is your case, it
   only prints a hint and changes nothing;
6. `sudo loginctl enable-linger $USER` — **needed**, or the service dies when the user logs out;
7. adds the ufw rule if both `tailscale` and `ufw` are present, and skips it with a message if not;
8. prints which optional tools are missing and the URL.

Steps 6 and 7 use `sudo`. If the agent session cannot sudo, run `./install.sh --no-sudo`: it does the rest and
prints a `run this yourself:` line for each of the two that is still needed. Tell the user to run those lines
themselves — don't claim the install is complete before they have.

On macOS run `./install-mac.sh` instead: it installs tmux and socat with Homebrew when missing, loads the
launchd agent, registers the hooks and offers the agent rules. See [docs/guide/macos.md](docs/guide/macos.md).

**Verify:**

```bash
systemctl --user status beast-dash   # active (running), not "activating (auto-restart)"
journalctl --user -u beast-dash -n 30 --no-pager
curl -s localhost:8787/api/state | head -c 200  # JSON, not "forbidden"
```

If `beast-dash` restart-loops, it is almost always the node path in the unit — re-run `./install.sh`
from the repo directory (it reads `$(pwd)`).

## Configure

On a new install Mission Control shows a card with four steps: sign in to Claude, projects folder, first chat, phone.
Leave them to the user: the sign-in is theirs, and each step ticks itself when it is done. **Skip setup** closes the card.

The rest is in ⚙ Settings, which writes `state/settings.json`. Worth setting:

- **Projects folder** (`devRoot`) — where projects are scanned (default `~/dev`), and `scanDepth` (default 4).
- `sshHost` / `sshUser` — the client's `~/.ssh/config` alias, which turns the VS Code button into a
  working `vscode://vscode-remote/ssh-remote+<host>/<path>` link. Left empty, the button is useless.
  [docs/guide/install.md](docs/guide/install.md#the-ssh-config-block) has a matching ssh config block.
- `publicHost` — leave empty to auto-detect the Tailscale IPv4.
- `autoRestore` — bring Claude sessions back after a reboot.
- Notification rules (events, quiet hours, per-session mute) — only relevant once push works.
- `serverName` — the name in system push titles (CPU too hot, memory, runaway process).

## Voice input (optional)

Ask the user whether they want voice input transcribed on this server. If yes, run
`./bin/setup-whisper.sh` (a Python venv with faster-whisper; CUDA libraries when `nvidia-smi` works,
otherwise CPU — then set `WHISPER_MODEL='small'` in `whisper/whisper.env`). Put the languages they speak
in `WHISPER_LANGS` there. Nothing runs until the mic is pressed; the first press downloads the model
(~1.6 GB for large-v3-turbo). Without it the mic uses the browser's speech recognition.

## Process probe (optional)

If `cargo` 1.82+ is available (or the user agrees to install a minimal toolchain with rustup — distro `cargo` packages are
often older), run
`bin/probe-mode.sh build` and then `bin/probe-mode.sh rust`; `bin/probe-mode.sh status` must then say
`running: rust`. Skipping it changes nothing visible — the Node path gives the same data.

## Claude Code hooks

`bin/install-hooks.js` adds `bin/claude-hook.sh` to the SessionStart / UserPromptSubmit / PreToolUse /
PermissionRequest / Notification / Stop / StopFailure / SessionEnd hooks. The hook POSTs to the
dashboard, which is how a session knows it is thinking, waiting for permission, or done. It is
idempotent and `--remove` takes it back out.

The same command adds two more hooks:

- `bin/pasted-guard.sh`, a blocking `PreToolUse` hook on Bash, Grep and Glob. It refuses a search of the
  whole `.pasted` upload folder or of another project's folder, so one project's files don't end up in
  another project's session. `--no-pasted-guard` turns it off for good, `--pasted-guard` back on.
- `bin/plan context`, a `SessionStart` hook, only while the `plans` setting is on.
- `bin/plan-check.sh`, a `PostToolUse` hook for Bash, only while the `plans` setting is on. After a git commit or push it
  lists the open tasks of the plan the chat works on.

**Verify:** open the dashboard, start a **New chat** in a project folder, send it a prompt, and watch the
session in the rail go from *working* to *done* with Claude's reply in the chat. If the state never
changes, check `~/.claude/settings.json` really contains the hook path and that the path exists.

## Plans (optional)

If the user wants plans, have them turn on ⚙ Settings → Plans. That links `~/.local/bin/plan` and adds the
`SessionStart` hook. A session already running does not get the hook until it restarts. Do not use
`install-hooks.js --plans` for this: it does not change the setting, so the next `./install.sh` undoes it.

**Verify:** `command -v plan`, then `plan help`. If `plan` is not found, add `~/.local/bin` to `PATH`.
The format and commands are in [docs/guide/plans.md](docs/guide/plans.md).

## Agent rules (optional)

Beast Code does not tell agents how to work. [docs/guide/agent-rules.md](docs/guide/agent-rules.md) has
three opt-in sets for the user's personal `~/.claude/CLAUDE.md`:

- `dashboard` — how agents use the dashboard: upload folders, plans, starting other chats, background
  waits, bots, secrets and sudo, when to stop and ask.
- `context` — guardrails for context and tokens: which model or subagent does what, one phase per
  conversation, what to keep when Claude Code auto-compacts, when to clear and continue from the plan.
- `code` — coding rules: write like the repo's best existing code, no new abstractions or comments, edit
  files with the edit tool, "done" only with evidence, small meaningful commits.

After an install or an update, tell the user to open the dashboard: Help opens by itself on **What's new**, and
**Settings → How Claude works** has these sets for each Claude login with Add, Update and Remove, and the
preferences (a fourth, generated `prefs` set). Its scan suggests what to turn on and applies nothing until
the user presses a button. Leave the choices there.

Only if the user wants to do it from the terminal, ask one question per set and never install without a yes:

1. Show the set: `node bin/agent-rules.js --print <set>`.
2. Summarise it in two lines.
3. Ask whether to add it to their `~/.claude/CLAUDE.md`.

Install only the sets they said yes to, with a comma list (no list means all three):

```bash
node bin/agent-rules.js --install dashboard,code
node bin/agent-rules.js --status    # one line per set and file: current|outdated|absent|broken <set> <file>
```

`--remove <sets>` takes sets out again. They can edit the text; anything outside the markers is never touched.

## Updating an existing install

```bash
./install.sh --update
```

On a Mac: `./install-mac.sh --update`. Run it from the folder the dashboard runs from; it checks the tree, backs up
`state/`, runs `git pull --ff-only` and installs again (restarts the service, registers new hooks). Tell the
user to reload the dashboard page afterwards: Help opens on What's new, and Settings → How Claude
works shows any agent rules set that is `absent` or `outdated`. Read [What's new](docs/guide/whats-new.md) first: an old
install may still have the `beast-term` unit, which the installer removes.

If the agent session cannot sudo, run `./install.sh --update --no-sudo` and pass each `run this yourself:` line on
to the user. An update that starts from an `install.sh` without this flag can still stop at a sudo step after the
pull: then run `./install.sh --no-sudo` once.

An install older than 4.2.1 has no `--update` (its installer ignores the flag and pulls nothing). If
`grep -q -- --update install.sh` fails, update it once with `git pull --ff-only && ./install.sh` in the folder
the dashboard runs from (`install-mac.sh` on a Mac), under the same rules below; from then on use `--update`.

Rules for the update:

- Do not run the tests, `bin/check.sh` or `bin/gate.sh`: the release is already tested. They are only for someone who
  changes the code.
- Never clone again, never `git clean -x`, `git stash -u` or `git reset --hard`, and never edit or move `state/`:
  it holds the user's settings (including the projects folder), sessions and logins.
- If the installer stops (the service runs from another folder, local changes, local commits, the pull is not a
  fast-forward), or anything is missing afterwards (projects, sessions, a feature): STOP and ask the user, quoting
  the installer's message.
- A feature listed under **Removed** in What's new is removed on purpose: never restore it.
- An empty dashboard after an update means a wrong Projects folder (Settings → Connection) or the wrong folder, not a
  broken release.
- If the installer says both folders have state, ask the user which one to keep; never pick `--keep` or `--move`
  yourself.

## Verification checklist

- [ ] The service is `active (running)` after a reboot (this is what linger is for).
- [ ] The dashboard loads from the client machine and Mission Control shows the machine and the limits.
- [ ] A New chat in a project folder starts, answers a prompt, and its state in the rail changes.
- [ ] `~/.claude/settings.json` has `bin/pasted-guard.sh` under `PreToolUse`, unless the user turned it off.
- [ ] Only if the user wanted plans: `plan help` works in a new shell.
- [ ] Only if the user wanted rules: `node bin/agent-rules.js --status` says `current` for every set they chose.
- [ ] Only if HTTPS is set up: Settings → Notifications → Push → Enable, then trigger a notification (send a
  prompt in a chat and leave the tab).

## Things worth knowing before the user asks

- The service is a `systemd --user` unit. It needs **linger** to survive logout; `install.sh`
  enables it. Without it the user will report "it stops when I disconnect".
- The unit template contains `__NODE_DIR__` / `__REPO__` placeholders; `install.sh` fills them in.
  Never copy the template by hand — always go through the installer.
- The file upload uses `devRoot` from `state/settings.json`; uploads land in
  `<devRoot>/.pasted/<project>/`, or `_unsorted` when there is no project. Project folders are swept after
  30 days and `_unsorted` after 7. Details in [Uploaded files](docs/guide/claude-code.md#uploaded-files).
- The *Usage limits* card reads the OAuth token from `~/.claude/.credentials.json` and calls
  Anthropic's usage endpoint every 15 min. It shows "no credentials" until Claude Code has been
  logged in on this machine. It never refreshes the token itself.
- Two Claude logins: `~/.claude` and optionally `~/.claude-company` (`CLAUDE_CONFIG_DIR`). The
  hook installer only touches the second one if the folder exists. Their ids inside the code are
  `personal` / `company` (they name the folders); the names shown in the UI come from
  `accountLabels` in Settings → *Claude accounts* — ask the user what to call them.
- The docs ([docs/guide](docs/guide/README.md)) use placeholders for the tailnet (`100.x.y.z`, `<server>.<tailnet>.ts.net`);
  substitute the user's real values when you report the URL.

## What is in this repository

A cleaned, general version of a personal setup: no hostnames, usernames, project names or runtime
state. Org colours are hashed from the folder name, so any layout gets stable colours. `state/` and
`state-backups/` are gitignored and must stay that way: `state/push.json` holds the **VAPID private
key** and the browser push subscriptions, and the backups are tarballs of `state/` without the push files.
