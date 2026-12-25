# One-command install

This page is the contract between `bootstrap.sh`, `bin/welcome.js`, `bin/welcome-prompt.md`, `bin/welcome-finish.sh`
and `install.sh --no-sudo`. Change it only on purpose, and all of them together.

```bash
curl -fsSL <where bootstrap.sh is served> | bash
```

| Stage | File | Runs in | Sudo |
|---|---|---|---|
| 1. Check, download, sign in | `bootstrap.sh` | the person's terminal | yes, each command shown first |
| 2. Ask, install, report | Claude Code with `bin/welcome-prompt.md`, through `bin/welcome.js` | Claude Code in the same terminal | never |
| 3. Finish | `bin/welcome-finish.sh` | the person's terminal | yes, one question per command |

In the terminal lines below `<product>` stands for the visible name of the dashboard. Everything else is literal,
except the parts in angle brackets.

## Stage 1: `bootstrap.sh`

- Bash that also works on 3.2 (macOS), with `set -euo pipefail`. The whole body is in `main() { ... }`, called on the
  last line, so a download that was cut off runs nothing.
- It never reads stdin, because stdin is the script. Every question is `read -r answer </dev/tty` and every
  interactive child gets `</dev/tty`.
- It has no domain of its own: it clones from the GitHub address in [Install](install.md#quick-start).
- It sends no telemetry, opens no port and never runs Tailscale Funnel.

### Overrides

| Variable | Default | |
|---|---|---|
| `BD_DIR` | `~/beast-dash` | the folder to install into |
| `BD_REPO_URL` | the GitHub address of this repository | what to clone |
| `BD_REF` | `main` | the branch or tag to clone |
| `BD_CLAUDE_BIN` | `claude` on PATH | the Claude Code program to use |
| `BD_NO_CLAUDE=1` | off | plain questions (`node bin/welcome.js plain`) instead of the sign-in and the welcome chat |

### Order of work

1. **Preflight**, which changes nothing. No usable `/dev/tty`: exit 2. Root, a system that is neither Linux with
   systemd nor macOS, a user without a service bus (`systemctl --user show-environment` fails, typical after `su`), or
   macOS without Homebrew: exit 3.
2. **Existing install.** Linux: `WorkingDirectory` in `~/.config/systemd/user/beast-dash.service`. macOS:
   `~/Library/LaunchAgents/com.beastdash.dash.plist`. When there is one, offer the update: `./install.sh --update` or
   `./install-mac.sh --update` in that folder. Then exit. The welcome never starts and `state/` is not touched.
3. **Folder.** `BD_DIR` does not exist, or is a clone of this repository without a service (an interrupted run): go on.
   Anything else: exit 4.
4. **Needs**: git, curl, tmux, Node 18+, Claude Code, and on Linux linger. One table, one question.
   - Packages: `apt`, `dnf` or `pacman` with sudo on Linux, `brew` on macOS.
   - Node: the distro package when it is 18 or newer. Otherwise the official LTS tarball, checked against its
     `SHASUMS256.txt`, unpacked to `~/.local/share/beast-dash/node` without sudo. The path must stay the same, because
     `install.sh` writes the node folder into the service unit.
   - Claude Code: `curl -fsSL https://claude.ai/install.sh | bash`. The script puts `~/.local/bin` first in its own PATH.
   - Linger: `sudo loginctl enable-linger <user>`, or the service stops at logout.
   - "No", no sudo, or a sudo that fails: print the commands to run by hand, exit 5.
5. **Clone** `BD_REPO_URL` at `BD_REF` into `BD_DIR`, with full history: updates are `git pull --ff-only`.
6. **Sign-in.** `claude auth status` exits 0 when signed in and 1 when not. When not: `claude auth login </dev/tty`.
   If that fails or is declined, run `node bin/welcome.js plain </dev/tty` instead of the chat.
7. **Welcome chat**, with the line below.
8. **After Claude exits**, whatever happened in it: `node bin/welcome.js report`, then `bin/welcome-finish.sh` when
   steps are pending. When `apply` never ran, say so and offer the plain questions.

Running it again is safe. An existing service goes to step 2, a half-finished run goes on where it stopped, and answers
already given are offered as defaults.

### The line that starts Claude Code

Run in `BD_DIR`, with `claude` replaced by `BD_CLAUDE_BIN` when it is set:

```bash
claude --model sonnet --permission-mode default --system-prompt-file bin/welcome-prompt.md --allowedTools "Bash(node bin/welcome.js:*),Read,Glob,Grep" -- "Start the <product> welcome." </dev/tty
```

- The `--` is needed. `--allowedTools` takes a list, so without it the start message is read as one more tool name.
- `--permission-mode default` is needed. Without it a `defaultMode` in the person's own settings decides, and that can be
  `bypassPermissions`. `claude --help` lists the same mode as `manual`; both spellings are accepted.
- `--system-prompt-file` replaces Claude Code's own system prompt. A missing file is an error, not an empty prompt.

What the allow-list lets through (Claude Code 2.1.358):

| Command | |
|---|---|
| `node bin/welcome.js <anything>` with plain or single-quoted arguments | runs |
| the same followed by `;`, `&&`, `\|\|`, `\|` or `&` and a command that needs permission | asks |
| the same with `$(...)`, backticks, `<(...)` or `> file` | asks |
| an environment variable or a node option in front, another script, `bin/welcome.jsx` | asks |
| `node bin/welcome.js facts; id` | runs, because Claude Code runs `id` without asking anyway |

Claude Code checks each part of a compound command on its own, so the pattern adds nothing beyond `welcome.js`.
Commands that Claude Code itself treats as read-only never ask, with or without the pattern. `Read`, `Glob` and `Grep`
on the list also cover files outside `BD_DIR`; without them only files inside it are read without a question. Allow
rules in the person's own Claude Code settings still apply.

### Exit codes

| Code | Meaning |
|---|---|
| 0 | installed, updated, or nothing to do |
| 1 | anything else |
| 2 | no terminal to ask in |
| 3 | this machine or this user cannot run it yet |
| 4 | the folder is taken by something else |
| 5 | something it needs was declined or could not be installed |
| 130 | interrupted |

Every exit other than 0 ends with one line that says what to do next.

## Terminal lines

The exact wording. "Name" marks the lines that carry the product name.

| When | Line | Name |
|---|---|---|
| Start | `This sets up <product> on this machine. It asks before it installs anything.` | yes |
| Needs, found | `  tmux          found` | |
| Needs, missing | `  tmux          missing   sudo apt-get install -y tmux` | |
| Linger off | `  after logout  off       sudo loginctl enable-linger <user>` | |
| Nothing missing | `Everything it needs is here.` | |
| Question | `Install what is missing? [y/N]` | |
| Clone | `Downloading to ~/beast-dash` | |
| Signed in | `Claude Code is signed in.` | |
| Not signed in | `Claude Code is not signed in. It needs a paid Claude plan or an API key; the free plan does not work.` | |
| Sign-in failed | `Not signed in. Going on with plain questions; the dashboard offers the sign-in again.` | |
| Before the chat | `Claude Code opens now. It may first ask for a theme and whether you trust this folder. If it then waits silently, type: start` | |
| `apply` never ran | `The welcome stopped before it installed anything. Answer the questions here instead? [Y/n]` | |
| Existing install | `<product> is already installed in <folder>.` | yes |
| Update question | `Update now? [Y/n]` | |
| Update declined | `To update later: cd <folder> && ./install.sh --update` | |
| Finish, start | `These steps need your password. Each command is shown first.` | |
| Finish, one step | `  sudo tailscale up --qr --timeout 300s` and then `Run it? [y/N]` | |
| PATH | `To use claude in new terminals, add this to your shell profile: export PATH="$HOME/.local/bin:$PATH"` | |

The columns of the needs table are 14 and 10 characters wide. The names in it are `git`, `curl`, `tmux`, `Node 18+`,
`Claude Code` and `after logout`. On a Mac `./install.sh` reads `./install-mac.sh` in these lines and in the ones below.

The last line of each failure:

| Code | Line |
|---|---|
| 2 | `No terminal to ask in. By hand: git clone <repo> ~/beast-dash && cd ~/beast-dash && ./install.sh` |
| 3, root | `Run this as a normal user: adduser <name>, log in as that user over SSH, then run this command again.` |
| 3, no user bus | `Log in directly as <user>, over SSH or on the machine and not with su, then run this command again.` |
| 3, system | `This needs Linux with systemd, or macOS. On WSL, turn systemd on first, then run this command again.` |
| 3, Homebrew | `Install Homebrew with the command above, then run this command again.` |
| 4 | `<folder> already has something else in it. Pick another folder: BD_DIR=~/another-folder, then run this command again.` |
| 5 | `Run the commands above yourself, then run this command again.` |
| 1 | `It stopped before it was done. Running this command again is safe and goes on from here.` |

## Stage 2: `bin/welcome.js`

The only thing in the welcome chat that changes the machine, and the one program Claude may run without a question. It
must not be able to do anything outside the key table.

| Command | Does |
|---|---|
| `facts` | reads the machine, changes nothing |
| `set <key> <value>` | stores one answer in `state/welcome.json` |
| `apply` | installs, applies the answers, records the pending steps |
| `report` | prints the closing report as text; `--json` prints the data |
| `plain` | asks the same questions in the terminal, sets the same keys, then does `apply` and `report` |

`facts`, `set`, `apply` and `report --json` print one JSON object on stdout and nothing else. Exit codes: 0 done, 1 it
failed, 2 unknown command, key or value. A failure prints `{ "ok": false, "error": "<one sentence>" }`; a failed `apply`
adds `"step"` (`install`, `wait` or `answers`) and `"log"`, the last lines of the installer.

### `facts`

```json
{
  "ok": true,
  "os": "linux",
  "ssh": true,
  "user": "me",
  "home": "/home/me",
  "port": 8787,
  "tailscale": { "installed": true, "up": false, "ip": null, "name": null },
  "ufw": { "installed": true, "on": true },
  "docker": false,
  "socat": true,
  "cargo": { "installed": true, "version": "1.82.0", "ok": true },
  "python3": true,
  "nvidia": false,
  "folders": ["~/dev"],
  "service": { "installed": false, "running": false, "dir": null },
  "defaults": { "where": "server", "tailscale": "yes", "config": "recommended", "devRoot": "~/dev", "rules": "none", "voice": "no", "fastparts": "no", "https": "no" },
  "offered": ["where", "tailscale", "config", "devRoot", "rules", "voice"],
  "welcome": { "version": 1, "answers": {}, "appliedAt": null, "pending": [], "failed": [] }
}
```

- `os` is `linux` or `macos`. `ssh` is true when `SSH_CONNECTION` is set.
- `ufw.on` comes from `ENABLED=yes` in `/etc/ufw/ufw.conf`, because `ufw status` needs root.
- `cargo.ok` means 1.82 or newer, which the search program needs.
- `folders` are the existing ones of the folders `lib/firstrun.js` suggests, in its order.
- `defaults` holds the stored answer when there is one. `offered` lists the questions that make sense on this machine.
- `welcome` is `state/welcome.json`, or the empty shape above when there is no file.

### `set`

Prints `{ "ok": true, "key": "where", "value": "server", "defaults": {}, "offered": [] }`, with `defaults` and `offered`
as in `facts`, worked out again. An unknown key or value stores nothing.

| Key | Values | Default | What `apply` does with it |
|---|---|---|---|
| `where` | `server`, `own` | `server` when `ssh`, else `own` | nothing in settings: it picks defaults and the wording of the report |
| `tailscale` | `yes`, `no` | `yes` for `server`, `no` for `own`; not offered when tailscale is up, which counts as `yes` | `yes`: pending steps `tailscale-install` when missing, `tailscale-up` when not up, `ufw-tailnet` when ufw is on. `no`: the report explains localhost and the SSH tunnel |
| `config` | `minimal`, `recommended`, `custom` | `recommended` | `minimal`: nothing. `recommended`: `plans` and `autoResume` on, and `autoRestore` on for `server`. `custom`: the `feature.<id>` answers |
| `devRoot` | an absolute path or one that starts with `~/` | the first of `folders`, else `~/dev` | `POST /api/first-run/folder` |
| `feature.plans`, `feature.autoResume`, `feature.autoRestore` | `on`, `off` | `off` | `POST /api/setup/apply`, used only with `config` `custom` |
| `feature.pastedGuard`, `feature.claudeAutoUpdate`, `feature.chatAutoUpgrade` | `on`, `off` | `on` | the same |
| `rules` | a comma list of `dashboard`, `context`, `code`, or `none` | `none` | `POST /api/setup/apply`, once per set. It edits the person's `CLAUDE.md`, so it is always a question of its own with a plain yes |
| `voice` | `yes`, `no` | `no`; offered with python3 | `yes`: `bin/setup-whisper.sh`, or a missing item without python3 |
| `fastparts` | `yes`, `no` | `no`; offered with `cargo.ok` | `yes`: `bin/probe-mode.sh build` and `bin/recall-build.sh`. A running dashboard uses them after its next start |
| `https` | `yes`, `no` | `no`; offered with tailscale `yes` | `yes`: pending step `https`, and the setting in the Tailscale admin console in the report |

### `apply`

1. Runs `./install.sh --no-sudo`, or `./install-mac.sh`, with stdin closed. With a terminal on stdin the installer would
   ask about the agent rules itself.
2. Waits until `http://127.0.0.1:<port>/api/state` answers.
3. Applies the answers. Every request goes to `127.0.0.1` with the key from `bin/local-key.sh`.
4. Runs the optional builds and records the pending steps. A build that fails is a missing item in the report, not a
   failed `apply`.

It can take longer than the two minutes Claude Code gives a command by default: the prompt asks for a Bash timeout of
600000 ms. Running it twice gives the same result.

It never writes `state/settings.json`. A settings file that exists before the first start hides the first-run card and
makes the server treat the install as an old one. It never sets `allowedPrefixes`, `allowedHosts`, `publicHost`, `port`,
`sshHost` or anything about accounts.

```json
{
  "ok": true,
  "url": "http://127.0.0.1:8787",
  "applied": ["devRoot", "feature.plans", "feature.autoResume"],
  "pending": ["tailscale-up", "ufw-tailnet"],
  "failed": [{ "key": "voice", "error": "python3 could not make a virtual environment" }],
  "runYourself": ["sudo loginctl enable-linger me"]
}
```

`runYourself` holds the commands `install.sh --no-sudo` printed, without those a pending step covers.

### The two endpoints

| Request | Body | Answer |
|---|---|---|
| `POST /api/first-run/folder` | `{ "path": "~/dev" }` | 200 `{ "ok": true }`. Makes a missing folder, but only inside the home folder. The path is data and never reaches a shell |
| | a relative path, a file, or a missing folder outside home | 400 `{ "ok": false, "error": "..." }` |
| | any path, after the first-run card was finished or when there never was one | 409 |
| `POST /api/setup/apply` | `{ "action": "feature:<id>:on" }` or `:off` | 200, `features` in the answer has the new value |
| | `{ "action": "rules:<set>:install" }`, one set per request | 200, `rules` in the answer has the state per login and `log` what was done |
| | anything else, `rules:none:install` and a comma list included | 400 `{ "error": "unknown action" }` |

- A 200 for `rules` does not mean the text is in: a `CLAUDE.md` that cannot be written is only named in `log`. The set is
  in when `rules[].sets.<set>` is `current`.
- Both give the same result when repeated. The first-run card stays pending after them, with its folder step done.
- After a 409 the folder chosen in the dashboard stays. That is not a failed `apply`.

### `state/welcome.json`

```json
{
  "version": 1,
  "answers": { "where": "server", "tailscale": "yes", "feature.plans": "on" },
  "appliedAt": "2026-01-31T12:00:00.000Z",
  "pending": ["tailscale-install", "tailscale-up"],
  "failed": []
}
```

`answers` holds only keys and values from the table. `appliedAt` is null until `apply` finished. `pending` keeps the
order of the table in stage 3. The file belongs to `bin/welcome.js`; `bin/welcome-finish.sh` only reads it, and `report`
leaves out a pending step that is already done.

### The conversation

`bin/welcome-prompt.md` follows this order, one question at a time, each with a default. `plain` asks the same questions
with this wording:

1. A short greeting, then `facts`, and two lines about what was found.
2. `Is this a server you reach from other devices, or the computer you sit at?`
3. `Do you want Tailscale, so your phone and laptop can reach the dashboard?` Without it: this machine only, or an SSH
   tunnel, and no phone. It never suggests a LAN address or `allowedPrefixes`: the server does not listen there.
4. `Which setup: minimal, recommended, or one by one?` with exactly what recommended turns on.
5. `Where is your code?` with the folders that were found.
6. `Add the agent rules to your CLAUDE.md?` on its own. Then voice, the faster parts and HTTPS, only when `offered`.
7. The choices read back in a short list, a yes, then `apply`. On a Mac, once: a sleeping MacBook stops the chats.
8. `report` in plain words, and last: `Type /exit. The installer finishes the steps that need your password and prints
   your link.`

It starts the welcome on any first message. When something fails it shows the error, says what it means, offers one fix
and asks before it runs anything other than `welcome.js`. The hooks only work in Claude sessions started after the
install, so this chat does not show in the dashboard.

### The report

Five parts, always in this order, with these headings:

| Heading | `--json` | Holds |
|---|---|---|
| `Your dashboard` | `dashboard: { local, tailnet, tunnel }` | the links that work now, null for the others. `tailnet` when Tailscale is up. For a server without it `tunnel`: `ssh -L <port>:localhost:<port> <user>@<this server>`, with the port and the user filled in |
| `Set up` | `done: [text]` | what was installed and turned on |
| `Waiting for your password` | `pending: [{ id, command }]` | the steps stage 3 runs |
| `Still missing` | `missing: [{ id, lose, add }]` | what you lose without it, and how to add it later |
| `Next` | `next: [text]` | open the link; the dashboard goes through sign-in, projects, first chat and phone |

An empty part says `Nothing.` Ids in `missing`:

| Id | Without it |
|---|---|
| `tailscale` | no phone; when it is installed but not connected, the report says that |
| `https` | no push notifications. A setting in the Tailscale admin console that no script can change, then `bin/enable-https.sh` |
| `socat` | dev servers are not reachable from other devices |
| `docker` | no container list |
| `python3` | no voice input on this machine |
| `cargo` | a slower process list and search |
| `path` | `claude` is not found in new terminals |
| `signin` | no chats until you sign in to Claude |
| `phone` | the phone step and device pairing, both done in the dashboard |
| `sleep` | no Sleep button; it needs a sudoers line |

A `failed` build is listed under `python3` or `cargo` with its error, and a declined step stays under its own item.

## Stage 3: `bin/welcome-finish.sh`

For each id in `pending`: print the exact command, ask on `/dev/tty`, run it there. An id that is not in this table is
ignored with a warning.

| Id | Command |
|---|---|
| `tailscale-install` | `curl -fsSL https://tailscale.com/install.sh \| sh` |
| `tailscale-up` | `sudo tailscale up --qr --timeout 300s`; after a timeout it prints how to run it later |
| `ufw-tailnet` | `sudo ufw allow in on tailscale0 comment 'tailnet: beast-dash + dev ports'` |
| `https` | `bin/enable-https.sh`, after a reminder about the admin console setting |

Then it waits up to 30 seconds for the dashboard to listen on the new tailnet address, which the server checks every 15
seconds, and prints `node bin/welcome.js report`.

On macOS the Tailscale script only opens the App Store page.

## `install.sh --no-sudo`

Works alone and with `--update`. The two steps that need sudo print a line instead and the script goes on to the link,
with exit code 0:

```
  run this yourself: sudo loginctl enable-linger <user>
  run this yourself: sudo ufw allow in on tailscale0 comment 'tailnet: beast-dash + dev ports'
```

The first is left out when linger is on, the second when `tailscale` or `ufw` is missing and on an update, as in a
normal run. Without the flag nothing changes. `install-mac.sh` needs no sudo: it accepts the flag and ignores it.
