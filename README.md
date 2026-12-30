<p align="center">
  <img src="public/icon.svg" width="88" height="88" alt="Beast Code logo">
</p>

<h1 align="center">Beast Code</h1>

<p align="center">All your AI agents, live in one dashboard.</p>

<p align="center">
  <a href="#install"><strong>Install</strong></a> ·
  <a href="https://beastcode.farmablaz.com">Website</a> ·
  <a href="docs/guide/everyday-use.md">Guide</a> ·
  <a href="docs/guide/README.md">Docs</a> ·
  <a href="docs/guide/whats-new.md">What's new</a> ·
  <a href="https://github.com/zbla92/beast-dashboard/releases">Releases</a>
</p>

<p align="center">
  <img src="docs/screenshots/hero.webp" width="100%" alt="Mission Control on a laptop: CPU cores over time, memory, GPU, limits, spend and running servers. In front of it a phone with the list of chats, two of them waiting for an answer">
</p>

Beast Code runs Claude Code and Codex on a computer that stays on. Your laptop only opens a browser tab, so its memory and battery stay free. Close it, and the agents keep working. Your phone tells you which one needs you.

## What you get

- **Every agent, live.** Run several chats at once. Each one says in a word where it is: working, done, or waiting for you.
- **Your own subscriptions.** It drives the Claude Code and Codex logins you already have. Keep work and private apart, folder by folder.
- **Laptop and phone.** The same chats on both. Approve a command, answer a question or read a diff from the bus.
- **See what changed.** The diff sits next to the chat. Comment on a line, undo a single turn, then commit and push.
- **Plans you can follow.** Long work runs as a list of steps that tick off live, with the open questions on top.
- **The whole machine.** CPU, memory, GPU, dev servers, usage limits and what you spent today, on one page.
- **Zero npm dependencies.** One Node process and plain JavaScript. No account to make and no server of ours in the middle.
- **Yours to change.** MIT licensed. Take it, change it, do whatever you want with it.

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/zbla92/beast-dashboard/main/bootstrap.sh | bash
```

It checks what is missing and asks before it installs anything. Then Claude Code opens in your terminal, asks a few short questions and sets the dashboard up with you.

| You need | |
| --- | --- |
| A computer that stays on | Linux with systemd, or macOS (beta) |
| Tools | Node 18+, tmux and git |
| An agent | [Claude Code](https://claude.com/product/claude-code), signed in. [Codex](docs/guide/codex.md) can be added next to it |
| For the phone | [Tailscale](https://tailscale.com/download), optional |

<details>
<summary><strong>Install by hand</strong></summary>

```bash
git clone https://github.com/zbla92/beast-dashboard.git ~/beast-dash
cd ~/beast-dash && ./install.sh
```

On a Mac run `./install-mac.sh` instead, see [macOS](docs/guide/macos.md). Open the link it prints; the first page walks you through the rest. You can also hand [AGENT-SETUP.md](AGENT-SETUP.md) to an agent and let it do the work.

</details>

<details>
<summary><strong>Update</strong></summary>

Run this in the folder the dashboard runs from, then reload the page:

```bash
./install.sh --update
```

On a Mac it is `./install-mac.sh --update`. From 4.2 or older, once: `git pull --ff-only && ./install.sh`.

</details>

Beast Code can run commands on your machine, so **read [Access](docs/guide/access.md) before you open it to other devices.**

## A closer look

<table>
<tr>
<td width="50%"><img src="docs/screenshots/changes.png" alt="A chat with the diff of the changed files next to it"></td>
<td width="50%"><img src="docs/screenshots/plan-panel.png" alt="A chat with its plan next to it: finished steps, the running one and an open question"></td>
</tr>
<tr>
<td valign="top"><strong>The diff next to the chat.</strong> Every file the agent touched, line by line, before you commit anything.</td>
<td valign="top"><strong>The plan next to the chat.</strong> What is done, what is running, and the question that blocks the next step.</td>
</tr>
</table>

<p align="center">
  <img src="docs/screenshots/phone-app.png" width="100%" alt="Four screens of the phone app: the overview, the list of chats, a permission request with Allow and Deny, and a diff">
</p>

**The phone app.** For [iPhone and Android](docs/guide/access.md#the-phone-app), open to everyone while it is in testing. The web page works on a phone too.

Also in the box, all optional: [bots](docs/guide/bots.md) you teach once and ask from any chat, voice input transcribed on your own machine, push notifications, tunnels to your dev servers, and [secrets](docs/guide/secrets.md) that reach a chat without entering the conversation.

## Why I built it

I built a gaming PC for a sim rig. Then work on AI took over, up to 20 hours a day, and there was no time left to drive. The most powerful computer I own was sitting around doing nothing.

So I put it to use. It now runs the databases, backends and frontends I work on, and the agents that write most of the code. I send a prompt from a café, and the heavy work happens at home.

With several agents running at once, terminal tabs stopped being enough. I could not tell which chat had finished and which one was waiting for my approval. I built Beast Code to see all of it in one place.

It is a starting point, not a finished box. Open a chat in the dashboard, describe what you miss, and let an agent build it into your copy.

## Documentation

- [The guide](docs/guide/everyday-use.md): ten minutes, everything you need every day
- [Install, update, uninstall](docs/guide/install.md)
- [Access from a phone or another computer](docs/guide/access.md)
- [Codex logins](docs/guide/codex.md)
- [Configuration](docs/guide/configuration.md)
- [How it fits together](docs/guide/architecture.md)

[All docs](docs/guide/README.md) has the full list.

## Contributing

Small, focused fixes are the easiest to merge. For anything bigger, open an [issue](https://github.com/zbla92/beast-dashboard/issues) first. Please don't add npm packages: having none is the point.

```bash
bin/check.sh
bin/gate.sh 4999
```

The first checks the changed files and runs the tests. The second boots an isolated copy on a free port and checks every route.
`bin/stress.sh` is a separate check under load: requests per second, latency, memory and open files after dropped connections.

## License

[MIT](LICENSE). Made by TGCode.
