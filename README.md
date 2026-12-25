<div align="center">

# Beast Dash

**Your Linux box and your Claude Code agents, in one tab on your laptop and phone.**

Close the laptop. The agents keep working. Your phone tells you when one needs you.

![release](https://img.shields.io/github/v/release/zbla92/beast-dashboard?style=flat-square&color=6366f1&label=release)
![zero dependencies](https://img.shields.io/badge/npm%20dependencies-0-22d3ee?style=flat-square)
![self-hosted](https://img.shields.io/badge/self--hosted-no%20cloud-ff6b95?style=flat-square)
![license](https://img.shields.io/badge/license-MIT-64748b?style=flat-square)

</div>

<br>

<table>
<tr>
<td width="50%" valign="top">

### Know who needs you
Every session at a glance: *working*, *done*, *needs permission*. The ones waiting on you light up, and none of them ever moves.

</td>
<td width="50%" valign="top">

### Talk to it like a chat
Claude's turn in order: what it said, what it ran, what it changed. Reply, steer or queue.

</td>
</tr>
<tr>
<td><img src="docs/screenshots/home.png" alt="Mission Control"></td>
<td><img src="docs/screenshots/chat.png" alt="A chat: a request, the work folded into one line, the answer"></td>
</tr>
<tr>
<td width="50%" valign="top">

### See exactly what changed
Real diffs for every edit, a checkpoint per turn, undo just that turn.

</td>
<td width="50%" valign="top">

### Start in one click
Pick the folder, login, model and effort, and type. Nothing runs until you send it.

</td>
</tr>
<tr>
<td><img src="docs/screenshots/chat-tools.png" alt="Tool calls opened: diffs and test output"></td>
<td><img src="docs/screenshots/new-chat.png" alt="New chat with the folder, login, model and effort at the top"></td>
</tr>
<tr>
<td width="50%" valign="top">

### Follow the plan
Phases and tasks tick off live beside the chat. Questions for you wait on top.

</td>
<td width="50%" valign="top">

### Review beside the chat
The changes open next to the conversation. Click a line to comment on it.

</td>
</tr>
<tr>
<td><img src="docs/screenshots/plan-panel.png" alt="A chat with the Plans panel and an open question"></td>
<td><img src="docs/screenshots/changes.png" alt="The changed files beside the chat"></td>
</tr>
</table>

<div align="center">

### Made for the phone, too

<img src="docs/screenshots/phone-strip.png" alt="On the phone: Mission Control, sessions, a chat, the changes" width="100%">

</div>

## Also in the box

<table>
<tr><td width="33%">🔔 <b>Push</b><br><sub>tap it, land in that chat</sub></td><td width="33%">🎙 <b>Voice</b><br><sub>talk, transcribed on your own server</sub></td><td width="33%">🗂 <b>Code view</b><br><sub>every repo with work in progress: stage, commit, push</sub></td></tr>
<tr><td width="33%">🌿 <b>Git</b><br><sub>diffs, branches, worktrees</sub></td><td width="33%">👀 <b>Peek</b><br><sub>a panel beside the chat: what changed, any file, edit in place</sub></td><td width="33%">📝 <b>Review tray</b><br><sub>comment on diff lines, send as one message</sub></td></tr>
<tr><td width="33%">📊 <b>Mission Control</b><br><sub>what is happening now, limits per login, spend by day, week, month, year</sub></td><td width="33%">🔥 <b>System</b><br><sub>CPU, GPU, memory, the processes eating them</sub></td><td width="33%">🌐 <b>Tunnels</b><br><sub><code>localhost:5173</code> reachable from any of your devices</sub></td></tr>
<tr><td width="33%">🗺 <b>Plans</b><br><sub>agents keep multi-step work outside your repos, you watch it live</sub></td><td width="33%">🔐 <b>Secrets & sudo</b><br><sub>a chat asks on a card; the value never enters the conversation</sub></td><td width="33%">📁 <b>Downloads</b><br><sub>grab what Claude made, from your phone</sub></td></tr>
<tr><td width="33%">📎 <b>Uploads by project</b><br><sub>one project's files stay out of another's session</sub></td><td width="33%">📜 <b>Agent rules</b><br><sub>three opt-in sets for your <code>CLAUDE.md</code></sub></td><td width="33%">📈 <b>Cost</b><br><sub>what your sessions cost, per day and per model</sub></td></tr>
</table>

### Bots

A bot is a standing agent with a name, its own chat, memory and settings. Ask one from its chat, or from any other chat or script with `bd-bot <name> "<task>"`; only its answer comes back. Credentials for other providers live in its settings. Teach it by telling it in its chat: "remember ...". See [Bots](docs/guide/bots.md).

One Node process. **Zero npm dependencies.** No accounts, no cloud. Nothing leaves your tailnet.

## Try it

```bash
curl -fsSL https://raw.githubusercontent.com/zbla92/beast-dashboard/main/bootstrap.sh | bash
```

It checks what is missing and asks before it installs anything. Then Claude Code opens in your terminal, asks a few short questions, sets the dashboard up and tells you what is still missing. Steps that need your password run in your terminal, each shown first.

Or by hand:

```bash
git clone https://github.com/zbla92/beast-dashboard.git ~/beast-dash
cd ~/beast-dash && ./install.sh
```

Open the link it prints. Four steps on the first page do the rest: sign in to Claude, projects folder, first chat, phone.

Needs Linux with systemd (or macOS), Node 18+, tmux (used under the hood, you never touch it) and Claude Code; Tailscale to reach it from your devices.
On a Mac the one command is the same; by hand, run `./install-mac.sh` instead, see [macOS](docs/guide/macos.md).
**Read [Access](docs/guide/access.md) before you expose it.** Prefer to let an agent set it up? Hand it [AGENT-SETUP.md](AGENT-SETUP.md).

To update: `./install.sh --update` (`./install-mac.sh --update` on a Mac) from the folder the dashboard runs from, then reload the page. From 4.2 or older, once: `git pull --ff-only && ./install.sh`.

## Learn more

**[The guide](docs/guide/everyday-use.md)**: ten minutes, everything you need every day.

[Install](docs/guide/install.md) ·
[Access](docs/guide/access.md) ·
[What's new](docs/guide/whats-new.md) ·
[Reference](docs/guide/README.md#reference), for when you need one detail

<sub>MIT licensed.</sub>
