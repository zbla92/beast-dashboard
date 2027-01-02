# Install

## Who this is for

You keep your repositories on one always-on Linux machine and work on them from wherever you are.
You run one or more **Claude Code** sessions on it and want to see at a glance what each one is
doing, answer a permission prompt from the phone, check a diff, and get a push when an agent is
done — without opening a laptop or juggling SSH windows.

If that is you, Beast Code is the page you leave open.

## Requirements

- Linux with **systemd** (Ubuntu/Debian/Fedora/Arch … — the installer uses `systemctl --user`), or a Mac ([macOS](macos.md))
- **Node 18+** (developed on 26) — no `npm install` needed
- **tmux** — required, used under the hood: every chat runs in a tmux pane so it outlives the dashboard. You never touch it
- **Claude Code** — the sessions the dashboard runs
- **Tailscale** on the server and on your devices — the intended way to reach it (see [Access](access.md))

Optional, each one unlocks a feature and is skipped cleanly when missing:

| Tool | Gives you |
|---|---|
| `git` | the Code view (changes, commits, push), worktrees and checkpoints |
| `socat` | automatic port forwarding onto the tailnet |
| `rg` (ripgrep) | conversation search in under a second (falls back to `grep`, a few seconds on a large history) |
| `docker` | container list, compose up/down, container logs |
| `ffmpeg` | the frame shown for a video in a chat (without it a dark tile with the play button) |
| `codex` 0.164 (`>= 0.164, < 0.165`) | chats on a Codex login, see [Codex logins](codex.md#setting-one-up). `./install.sh` does not install it; it only offers to link a Codex login's `AGENTS.md` and `skills` to your Claude rules and skills |
| `jq` | smaller Claude hook payloads (falls back to a size cap) |
| NVIDIA driver | the GPU tile (read through NVML by the Rust probe, `nvidia-smi` otherwise) |
| `cargo` 1.82+ (Rust, via rustup) | the faster process probe, see [Configuration](configuration.md#process-probe-optional), and the [search inside old chats](memory.md) |
| `python3` | icon regeneration |
| `mise` | the update button for a Claude Code that mise installed (`mise outdated claude`) |
| `sudo` without a password for `rtcwake` and `systemd-run` | only for the optional Sleep button |

```bash
sudo apt install tmux git socat jq     # Debian / Ubuntu
```

## Quick start

One command, on the machine the dashboard will run on, as a normal user (not root):

```bash
curl -fsSL https://raw.githubusercontent.com/zbla92/beast-dashboard/main/bootstrap.sh | bash
```

1. It lists what is missing (git, curl, tmux, Node, Claude Code) and asks before it installs anything.
2. It downloads Beast Code to `~/beast-dash` and signs in to Claude Code if needed.
3. Claude Code opens in your terminal and asks a few short questions: server or your own computer, Tailscale or not,
   how much to turn on, where your code is. Then it installs and tells you what is still missing.
4. After you type `/exit`, the steps that need your password run one by one, each shown first, and you get your link.

Running it again is safe: on a machine that already has the dashboard, it offers the update. How each stage works, the
exit codes and the overrides are in [One-command install](one-command-install.md). To read the script before you run it,
open the address above in a browser.

### By hand

```bash
git clone https://github.com/zbla92/beast-dashboard.git ~/beast-dash
cd ~/beast-dash
./install.sh
```

The installer writes a `systemd --user` unit for the dashboard, starts it, registers the
Claude Code hooks, offers the three opt-in sets of [agent rules](agent-rules.md), enables *linger* (so the service survives logout) and — if `tailscale` and
`ufw` are both present — allows the tailnet interface through the firewall. It prints the URL at
the end, normally `http://<tailscale-ip>:8787`.

Open it. A card on Mission Control takes you through the rest:

1. **Sign in to Claude**, with your own account.
2. **Projects folder** — where your repositories are, normally `~/dev`. The first folder level below it becomes the
   grouping (`~/dev/acme/web` → org *acme*, project *web*).
3. **First chat** — write what you want done and watch it work.
4. **Your phone** — the address to open on it. Read [Access](access.md) first.

That is the whole setup. Everything else has defaults, and [the guide](everyday-use.md) shows the rest in ten minutes.

Optional: **Settings → Connection → SSH host alias** is the name of this server in `~/.ssh/config` on your laptop. It
makes the *copy ssh command* actions work.

To try it without installing anything: `node server.js` and open `http://localhost:8787`.

### The ssh config block

The SSH host alias is an entry like this in `~/.ssh/config` on your laptop (use the Tailscale IP or
the `<server>.<tailnet>.ts.net` name of the server):

```
Host myserver
    HostName 100.x.y.z
    User youruser
```

Then put `myserver` into `sshHost` in ⚙ Settings.

## Setting it up with an AI agent

[AGENT-SETUP.md](../../AGENT-SETUP.md) is written for Claude Code (or any agent) doing the installation on
a machine that is not the author's: what to ask the user first, the access model, every step with
its verification, and what to say when something is missing. Point your agent at it:

> Read AGENT-SETUP.md in this repo and install Beast Code on this machine.

## The daily count

So that we know how many installs are in use, the dashboard sends one small request a day to `beastcode.farmablaz.com`:
its version, Linux or Mac, and whether it is the first one ever, this week and this month. There is no ID in it and
nothing about you, your projects or your chats, and the site does not store the IP address. The totals are public: the
dashboard asks for them once an hour and shows them on Home under **Beast Code in use**. Days are in UTC. Switch it off in
Settings → Sessions → Count this install, and nothing is sent, nothing is asked and the card is gone; the same goes when
the check for new versions is off. The code is
[`lib/installcount.js`](../../lib/installcount.js).

## Update

When a new release is out, a window in the dashboard says so, with what is new in it. **Update now** opens a chat in the
folder the dashboard runs from: Claude runs the update below, checks that the dashboard came back, and if something
stops it, says what is wrong and asks before it fixes anything. **Later** closes the window on every device for that
version; the line in Mission Control stays. The check asks GitHub once an hour which release is the latest and sends nothing about
you; switch it off in Settings → Sessions. Once a day it also sends [the daily count](#the-daily-count). From 4.4.1 or older, update by hand once:

```bash
./install.sh --update          # ./install-mac.sh --update on a Mac
```

Run it from the folder the dashboard runs from, then reload the page. It stops without changing anything when the
service runs from another folder, when the tree has local changes or local commits, or when the pull is not a
fast-forward. Otherwise it backs up `state/` into `state-backups/`, runs `git pull --ff-only` and installs again:
the installer restarts the services, registers new hooks and offers the [agent rules](agent-rules.md) (three opt-in
sets: dashboard, context, code). Nothing in `state/` needs migrating. See [What's new](whats-new.md).

From 4.2 or older there is no `--update` yet: run `git pull --ff-only && ./install.sh` once in the folder the
dashboard runs from, then use `--update` from then on.

`state/` (settings, sessions, logins) stays in the folder the service runs from. If you installed from a new clone
and the installer says the service runs from another folder, either update in that folder, or run `./install.sh --move`
in the new one to copy `state/` over first.

If the dashboard came up empty after an update because a new clone took over, run `./install.sh` in the old folder.
When both folders have state, it asks you to choose: `--keep` runs from this folder with its own `state/`, and `--move`
takes the other folder's `state/` after moving this one aside to `state-backups/moved-<date>`.

If Mission Control says the projects folder does not exist or has no projects, nothing was lost: set Settings → Connection →
Projects folder.

## Uninstall

```bash
./install.sh --uninstall          # stops and removes the services
node bin/install-hooks.js --remove   # takes our hooks out of Claude Code's settings
node bin/agent-rules.js --remove     # takes the agent rules out of CLAUDE.md, if you added them
./bin/enable-https.sh off         # if you set up tailscale serve
```
