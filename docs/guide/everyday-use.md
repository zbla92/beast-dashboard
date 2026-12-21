# Everyday use

- **Mission Control** — the machine (every CPU core over the last minutes, memory, GPU, network, disk), what is
  happening now, the limits of each login, the spend chart (Day, Week, Month, Year; *Models* under it for the cost by
  model), heavy processes, and what is running (dev servers, processes, containers) with ports, CPU, memory and stop.
  **AI health** shows eight numbers on how well the AI setup works this week, with its alarms behind a button
  (see [Features](features.md#see-how-well-the-ai-is-working)).
- **Rail** (desktop) — every live session, one line each, in a fixed order (alphabetical by name — positions
  never jump), with the icon of its project and its state; a session opens beside it. The focus button in the
  session bar hides the rail for screen sharing.
- **Code** — work in progress across repos and worktrees (see [Claude Code](claude-code.md#work-in-progress)); opens from the menu, or from the uncommitted files in Mission Control.
- **Peek** — the panel beside a chat: the last turn's changes or the uncommitted changes of its repos, and any
  file. Drag its edge to resize it, or switch it to Focus to fill the window; on a phone it is a sheet. See [Claude Code](claude-code.md#what-changed).
- **Typing in a session** — on an open session nothing needs a click first: start typing (or paste) and
  it goes into the message box. There are no single-key shortcuts.
- **New chat** — the large button above the session list, and in the middle of the tab bar on the phone. Choose the
  folder, login, model and effort, type and send. See [Claude Code](claude-code.md#chat-sessions).
- **Sessions** — the session panel with a list; a tmux session that is not a chat opens as a read-only view of its pane.
- **Gestures** (phone) — swipe the title of an open chat left for the next chat and right for the previous one, in the
  order of the list; swipe a chat in the list left for *New chat* and *Rename*; hold a message to copy it, ask Claude
  about it or select its text. The buttons and menus do the same without a gesture. In the iPhone app, dragging the chat
  down closes the keyboard.
- **Help** — opens by itself on **What's new** after an update or a fresh install, once per version for the whole
  install.
- **Settings** — every switch, in one place. **How Claude works** adds the agent rules to each Claude login and sets how
  Claude works with you; a scan suggests what to turn on and applies nothing until you press its button. See
  [Agent rules](agent-rules.md).
- **⌘K / Ctrl+K** — jump to any session or project, start a chat, run actions, search conversations.
- **Full screen** (desktop Chrome / Edge over HTTPS) — when the window is full screen, the first
  click hands Esc to the page: a short Esc closes dialogs, Downloads and previews and says *Press Esc
  again to leave full screen*; a second Esc within a few seconds leaves.

- **Tunnels** (⚙ → Tunnels) — loopback-only ports of running projects are forwarded onto the
  Tailscale IP automatically; *Rebuild all* after a resume; manual expose for anything else.
  `mac/beast-tunnel.sh` is the optional laptop-side `ssh -L` helper for the rare service that
  must be `localhost`.
- **Menubar** — `mac/beast-menubar.sh` is an xbar/SwiftBar plugin: how many agents need you,
  right in the macOS menubar.
