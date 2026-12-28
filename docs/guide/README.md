# Beast Code documentation

**Read [the guide](everyday-use.md).** Ten minutes: the first run, chats, changes and undo, plans, bots and the phone.
That is all you need.

To set it up: [Install](install.md), then [Access](access.md) before other devices open it.

## Reference

Not for reading through. Open a page when you need that one thing.

**Using it**

- [Claude Code](claude-code.md) — chats in detail, Peek, checkpoints, Code, the queue, cost and limits, versions
- [Plans](plans.md) — the `plan` command, the file format, the hook and the API
- [Search inside old chats](memory.md) — find a chat by any word, `bd-recall`, the search program and what it reads
- [Bots](bots.md) — memory, access, calls, icons and the API
- [Codex logins](codex.md) — a login on Codex instead of Claude Code
- [Secrets and sudo](secrets.md) — `bd-secret` and `bd-sudo`: a value goes to a chat without entering the conversation
- [Agent rules](agent-rules.md) — the opt-in rule sets for your `CLAUDE.md`

**Setting it up**

- [Install](install.md) — requirements, install, update, uninstall
- [One-command install](one-command-install.md) — the stages, exit codes and overrides of `bootstrap.sh`
- [Access](access.md) — who can reach it, SSH tunnel, VPS, HTTPS, push
- [macOS](macos.md) — what differs on a Mac
- [Use your Mac](use-your-mac.md) — chats on a Linux machine build, test and sign on your Mac
- [Configuration](configuration.md) — every setting, tunnels, icons, Sleep, voice input, full screen, menubar

**When something is off**

- [Diagnostics](diagnostics.md) — one file to send, and what is in it
- [Problem reports](problems.md) — `bd-report`: a chat reports a missing file, a failing login or a broken tool
- [What's new](whats-new.md) — the changes by version

**How it works inside**

- [How it fits together](architecture.md) — the code layout
- [Analytics](analytics.md) — the numbers in AI health: formulas, thresholds, alarms
- [Session waste report](cost-report.md) — `bin/cost-report`: where tokens went that could have been saved
- [Unattended runs](unattended.md) — bot calls: the note, the clock and the time budget
- [Web and phone app](web-and-app.md) — which features each side has, and what they share
