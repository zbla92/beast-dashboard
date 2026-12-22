# Features

Beast Dash is one Node process with **zero npm dependencies**. Point it at the folder that holds
your projects and it runs your Claude Code sessions as chats you can follow from anywhere:

- **Two layouts, one app** — on a desktop a rail keeps every live session one click away (state,
  what it is doing) and the session opens right beside it; on a phone a tab bar (Mission ·
  Sessions · Code · Bots), sheets that slide up. Colour has one job: warm
  means *waiting on you*, cool means *the machine is working*.
- **Mission Control** is the overview: the machine with every CPU core drawn over time, what is happening now
  (chats working, agents running, spend against a usual day, uncommitted files), a row per Claude login with its
  limits, the spend as a line chart (Day, Week, Month, Year), what is running, and AI health.
- **Every Claude session is a chat** — a headless Claude run, rendered from the transcript. **New chat**
  opens an empty chat right away; *Continue an old chat* on it finds any past conversation and opens it as a chat.
  Chats run on the server, so they keep working **24/7** without your laptop. Busy? **After the turn**
  queues your message and it goes out the moment Claude finishes. Unsent text is kept per chat.
- **Peek** — a panel beside the chat (a sheet on the phone, or the whole window) with what the last turn
  changed or the uncommitted changes of the chat's repos, any file, and an editor. Every file named in a
  chat opens there at its line.
- **Code view** — work in progress across all repos and git worktrees: stage, commit and push, branches,
  diffs. Checkpoints let you see and undo what a Claude turn changed.
- **One card per request** — a permission, a question, a plan approval, a secret or a sudo password asked
  by Claude is a card in the chat; a pill above the message box counts what waits on you.
- **Push notifications** to your phone and laptop when an agent finishes or needs you — tapping one
  opens that conversation, also when the app was in the background.
- **Voice input** — tap the mic, talk, Stop: transcribed on your own server with Whisper
  (optional, [setup](configuration.md#voice-input-whisper)); falls back to the browser's speech
  recognition.
- **Review tray** — click a line in any diff to comment on it; the comments pile up in a tray and
  go to a session as one message (or into its chat box to edit first).
- **Project icons** — every project, and every org folder, gets a tile: the icon found in the
  project, otherwise a glyph for its stack, or one you set yourself
  ([details](configuration.md#project-icons)).
- **Tunnels** — ports that projects bind on `127.0.0.1` are forwarded onto your Tailscale IP with
  `socat`, so `http://100.x.y.z:5173` just works from any of your devices.
- **Cost** — what your Claude sessions cost, by day, week, month and year, and by model.
- **System** — CPU (per core + temperature), memory, GPU, disk, network and, on a laptop, the
  battery; each tile opens a 24-hour detail. **Heavy processes** get their own card: what is keeping
  cores busy or holding GBs of memory, in words, with Stop / Kill. A push when the CPU runs hot,
  memory runs out, a process pins several cores for 10+ minutes or the battery runs low. Optionally,
  **Stop idle services** stops a dev server, process or container nobody has used for hours.
- **Downloads** — `~/Downloads` on the server in a file explorer: preview images / PDFs / text,
  tick files and download one, or several (and folders) as one zip. Ask Claude to "drop the
  report in Downloads" and grab it from your phone.
- **Uploads by project** — a file you attach goes to that project's own folder, so sessions of different projects
  don't see each other's uploads by accident. See [Uploaded files](claude-code.md#uploaded-files).
- **Plans** — turn on ⚙ Settings → Plans and agents keep multi-step work in a plan outside the repo, through the
  `plan` command. The session shows phases, tasks, what is next and what waits on you, live, and you answer from there.
  Finished plans ask once whether to archive. See [Plans](plans.md).
- **Bots** — standing agents with their own chat, memory and settings, called from any chat with `bd-bot`.
  See [Bots](bots.md).
- **Secrets and sudo** — a chat asks for a key or the sudo password on a card, and the value never enters the
  conversation. See [Secrets and sudo](secrets.md).
- **Agent rules** — three opt-in sets for your `CLAUDE.md` (dashboard, context, code). `./install.sh` offers
  them. See [Agent rules](agent-rules.md).
- **Codex logins** — a login can run the Codex CLI instead of Claude Code, and a folder can allow several logins. See
  [Codex logins](codex.md).
- **Git worktrees** — every worktree of a repo with ahead/behind, changes, which Claude works in it;
  diff, merge into the base branch (aborts on conflict), remove, prune.
- **Subagents and cost by model** — the agents a session spawned (type, model, prompt, steps, cost)
  from the chat bar, and the cost per model under the spend chart in Mission Control.
- **Sleep and Shut down (optional)** — buttons that suspend the server with a wake alarm, or power it off
  ([setup](configuration.md#sleep-button-optional)).
- **Updates itself** — a window says when a new release is out, and **Update now** lets Claude install it in a chat you
  can watch; open pages reload into a new build on their own when idle, and Claude Code is kept up to date.

tmux sessions that are not chats show their pane as read-only text. It runs on a home server, a VPS or
any Linux machine you can SSH into, and on a Mac. No accounts, no cloud, nothing leaves your tailnet.

## A tour

*Screenshots from a demo box: example projects, two Claude Code sessions, made-up usage numbers.*

![Mission Control: every Claude Code session, the machine, the spend, what is running](../screenshots/home.png)

### See how well the AI is working

**AI health** in Mission Control shows the number of alarms on a button that lists them, and a tile for each of
Cost per task, Rework, Interrupts, Guard blocks,
3+ compacts, Cold cache, Opus subs and Limits, with the change against the previous 7 days and an 8-week sparkline.
Click a tile for 28 daily bars, the split per login and the top contributors: sessions (with **Open conversation**),
guards, plans, agent types and limit stalls.

![AI health in Mission Control: three alarms, eight tiles and the daily bars of Guard blocks with the sessions behind them](../screenshots/analytics.png)

The server recomputes it every 5 minutes. The first run reads the last 28 days, and the panel says *collecting
data* until that is done. The formulas, thresholds and alarm rules are in [Analytics](analytics.md).

### Talk to Claude from anywhere

**Chat** renders the session from its transcript the way the Claude app does: your messages on the
right; Claude's turn on the left **in order** — what it said, the tools it ran in between, what it
said next — and while it works a live turn with what it is running right now and its own status line.

![Chat with a working session: your prompts, Claude's replies, the live turn with the running tool and Claude's status line](../screenshots/chat.png)

Consecutive tool calls fold into one quiet row (*ran a command · edited 3 files · read 2 files ›*);
open it, then open any call: Edit / Write as a real diff with `+6 −1`, Bash with its command and
output, an agent with its prompt and answer. Questions Claude asked you (and your answers) and its
to-do list stay inline. **Focus**, in the chat's Options menu, hides the tool rows and leaves the conversation.
While you scroll through a long reply, the question it answers stays pinned at the top of the chat; tap it to get back to its start.
**Ctrl+F** (Cmd+F) or **Find in chat** in the Options menu opens a find bar over the chat: it searches the conversation, loads older turns as needed and steps through the matches with Enter and Shift+Enter.
In the message box, **↑** on the first line brings back what you sent before (also from before a /clear), **↓** goes forward again.
A thin line marks where the model changed between turns (*Sonnet 5.6 → Opus 5.6*); a turn that ended in an error or a usage limit shows its failure line with the tool calls it finished folded into one closed row above it.
When Claude reads an image file (PNG, JPG, GIF, WebP), its tool row shows a small thumbnail that loads when it scrolls into view; a click opens the file preview, and the left and right arrow keys step through every image of the chat.
Open it to see exactly what Claude changed: the Edit / Write diffs and the Bash commands with their results.

![A turn with its tool calls opened: Edit diffs in red and green, the new file, the test command](../screenshots/chat-tools.png)

**Done, waiting for you** — a finished session shows Claude's summary, and push tells
you it is your turn.

![Chat of a finished session: Claude's summary with a list and a question](../screenshots/chat-done.png)

A file path in a reply opens Peek: image, PDF, Markdown, or code at the named line.
An image written as Markdown, `![chart](~/Downloads/chart.png)`, shows as a small picture in the reply itself (PNG, JPG, GIF, WebP from a project, Downloads or uploads); a click opens it large, and the arrow buttons or keys step through the pictures of that reply. A picture named only by its path keeps the link and shows small under that line, in replies and in your own messages; a path in a table or a code block stays text.

![A file named in a chat opened in the preview](../screenshots/chat-preview.png)

### Start anywhere, pick up anything

**New chat** — the large button opens an empty chat over the whole window. The folder, login, model and
effort stand at the top, a search over all your projects and a tab for each group under them, the message box at the bottom. Nothing starts
until you send the first message, so changing any of them costs nothing. When your words point at another
project, a button offers to switch to it. **Continue an old chat** lists past conversations on the same screen.

![New chat: the folder, login, model and effort at the top, project search with recent projects, and the message box](../screenshots/new-chat.png)

**Code** — every repo with pending changes or unpushed commits, grouped by org; repos that sit in
one folder form a set, worktrees of the same branch across repos form a group. Pick a scope to see
its changes, commits and files, with a diff or file viewer, and which live Claude is editing what.

![Code view: repos with staged, modified and untracked counts, unpushed commits, live session dots, and a diff on the right](../screenshots/code.png)

**Icons** — every project gets one: found in the project, a tech glyph otherwise.

### Files

![Downloads explorer with an image preview and two files selected](../screenshots/downloads.png)

### Plan the work

**Plans** — with ⚙ Settings → Plans on, the chat that works on a plan shows it beside the conversation: phases, tasks ticking off, what is next and the questions waiting for you. See [Plans](plans.md).

![A chat with the Plans panel and an open question](../screenshots/plan-panel.png)

**⌘K: jump anywhere**

![Command palette with sessions and projects](../screenshots/palette.png)

### On the phone

![Phone: home, chat, the plan, a diff, Downloads](../screenshots/phone-strip.png)

<p align="center">
<img src="../screenshots/phone-sessions.png" width="19%" alt="Phone: session switcher">
<img src="../screenshots/phone-chat-done.png" width="19%" alt="Phone: a finished session">
<img src="../screenshots/phone-plan.png" width="19%" alt="Phone: the plan in session Options">
</p>
