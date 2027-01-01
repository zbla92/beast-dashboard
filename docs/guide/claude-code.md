# Claude Code

Beast Code treats Claude Code sessions as first-class citizens. Every Claude session is a chat: a
headless `claude -p` that the dashboard drives itself and renders as a conversation.

## Starting one

The large **New chat** button opens an empty chat ([below](#chat-sessions)). The chat menu of a project also offers
*Resume last chat in this folder* and *Chat in a git
worktree…* (a new branch and folder under `.claude/worktrees`, so two agents never edit the same
files). Two Claude Code logins are supported: the default `~/.claude`, and a second one kept in
`~/.claude-company`, or in the folder `BD_COMPANY_DIR` names if yours lives elsewhere (e.g. `~/.claude-work`: run
`systemctl --user edit beast-dash`, add `Environment=BD_COMPANY_DIR=%h/.claude-work` under `[Service]`, restart, then
re-run `BD_COMPANY_DIR=~/.claude-work node bin/install-hooks.js`). What they are called on the cards is
yours — ⚙ Settings → *Claude accounts* (e.g. "Me" / "Work"). The second one is optional; if the
folder doesn't exist, nothing mentions it. A login can also be a Codex login, and a folder can allow several logins
with a default for a new chat; see [Codex logins](codex.md). Sessions are listed in a fixed order (by org, then project)
that never changes with their state. Git worktrees are not listed as
projects of their own: a session running in one counts for its repo, and the picker shows a ⎇ chip
with each worktree's branch and status (the repo itself has to be inside `devRoot` for its
worktrees to show up).

## Chat sessions

A chat on a Codex login looks the same but runs the Codex CLI, and a few actions are missing from it. See
[Codex logins](codex.md#hidden-on-a-codex-chat).

**New chat** is where you choose the folder, login, model and effort. **Open chat** (or Enter) opens an empty chat
there, ready to type in. *Find a project* searches every project by any words of its folder (arrows and Enter pick);
under it stand the recent ones and a tab for each group folder. It starts in the project of the chat you had open, else
in the last folder you used on this device. A folder tied to one login shows only that login. Text that a link or
another screen hands over is shown under the choices and waits in the opened chat for you to send. Opening starts a
small runner in tmux (`claude-chat-<date>-<time>`) that keeps one headless `claude -p` process (stream-json) behind a unix socket, in that folder, on the
login, model and effort you picked. Messages, Stop, questions Claude asks and permission prompts all go through
that socket, so a chat needs no terminal at all, survives a dashboard restart, and is restored
after a reboot. It writes the same transcript files Claude Code always writes,
so cost, search and push work unchanged. When your text points at another project, *Looks like …* offers to
switch; it changes nothing until you press it, and never shows once you have picked a folder yourself. It weighs
project names in the text (also with case endings), paths, the chosen folder and what you used lately, and costs
no tokens. Chats run with `--dangerously-skip-permissions`, like
the sessions the dashboard starts.

The chat header shows a **context meter** and a menu: *New chat here*,
*Compact context* (when idle), *Rename*, *Move to folder* (same conversation, Claude continues in
another project or folder), mute, copy the attach command, *Kill session*. Right-click a session in the
left rail for the short version: rename, side chat, fork, new chat here,
snooze, mark unread, mute, move to folder, kill. A chat that is waiting
on a question or a permission prompt pushes to your phone.

*New chat here* opens an empty chat at once, with the same folder, login, model and effort, and closes this one. A chat
that is still working, waits for you, has something queued or runs a server asks first.

When the prompt cache of a chat with at least 100k tokens of context has expired, a card above the
box says so: your next message **compacts the chat first**, then goes out by itself; until then it
shows as queued. **Send as is** skips that until the chat runs again, **Compact now** and **New
chat** act at once. Slash commands, `!` commands and answers to a question or a permission never
compact, nothing compacts without a message, and Codex chats are left alone.

*All*, *Active* and *Inactive* above the sessions in the left rail filter the list. *Active* is every session that
works now or worked in the last 24 hours, *Inactive* is the rest. A restart of the machine does not count as work.

A message that starts with **`!`** is a shell command, as in Claude Code: the box
turns into shell mode, Enter runs it with your login shell in the chat's folder, and a card in the
chat shows the output live, with Stop while it runs (10 min limit, `BD_HL_SHELL_MS`) and × to
drop it. Claude doesn't answer it; the command and its output go along with your next message, in
the same `<bash-input>` / `<bash-stdout>` form Claude Code uses. A command can wait for input: type a line into its card.
It works the same in a Codex chat.

**Continue an old chat** on the New chat screen lists the past conversations of each login (title, first and last
prompt, the projects it touched, grouped by day) and opens one as a chat.
**Fork chat** (session menu, when Claude is not in a turn) starts a new chat from the conversation
so far and leaves the original as it is.

### Background work

A chat can keep working after its turn ends: background commands, monitors and subagents run on, and Claude
wakes when one of them ends. The runner follows them from the claude stream, and the row above the composer lists
them. Subagents and other background tasks always hold the chat: it shows what it waits for (*2 agents working*, *Command running*), not *Done*, and the done push
waits until they end. A background command or monitor always holds when Claude marks it as something it is waiting
for, by running `bd-wait` with the task id the Bash or Monitor tool returned:

```bash
bd-wait b1x2y3z4
```

`bd-wait` only checks the id and prints a line. The runner reads the id from that Bash call itself, so nothing is
sent over the network, and the id has to be written out in the command: `bd-wait "$ID"` is not seen. A marked command holds until it ends, with no time limit.

On Linux an unmarked command is judged by what it does. One that listens on a port is a dev server and never holds, so
the chat shows *Done* as soon as the turn ends. Any other command started for the last prompt holds until it ends, for
up to 30 minutes after the turn ended; a file watcher counts as one of these, and so does `docker compose up`, whose ports belong to Docker. The dashboard finds the processes of a
command through its output file. Where it can't, and on macOS, an unmarked command never holds. A chat whose runner started before
this rule keeps the older one until it restarts: commands started for the last prompt hold for up to 15 minutes
after the turn ended. `./install.sh` links `bd-wait` next to `bd-chat`.

### From an agent or a script

An agent that hands work to a new session, for example in another repo, starts it with the `bd-chat` command:

```bash
bd-chat new --cwd ~/dev/org/repo "Continue the plan: plan show, then T2"
bd-chat new --account company -  < first-message.txt
bd-chat new --empty
bd-chat new --notify "Fix the failing test"
```

It asks the running dashboard to start the chat (`POST /api/chat-new` on `127.0.0.1`), so it is a chat in the UI
like one you started. The folder defaults to the current one and must be inside `devRoot` or a project, and not in `.pasted`. The account
defaults to the login the shell runs under (`CLAUDE_CONFIG_DIR`). The port comes from `BEAST_DASH_PORT`, which every
session the dashboard starts has. `./install.sh` links the command into `~/.local/bin`, and `--remove` takes it out.

With `--notify` the chat that ran the command hears how it ended. When the new chat's first run is over, including the
background work it waits on, the caller gets one queued message: the chat's name, the outcome (done, failed, stopped by
the user, restarted before it finished or chat closed) and its last answer, cut to 1,500 characters. The message says it
comes from the dashboard and not from you, and the chat shows it as an event line. A caller that reached its usage limit
gets it after the auto-resume. The dashboard works out the calling chat itself, so `--notify`
needs a chat it runs, on Linux, and a first message (not `--empty`). The wait survives a restart of the dashboard and is
dropped after 24 hours. A caller that was closed in the meantime, or a bot, gets nothing.

To hand a task to a [bot](bots.md) and get back only its answer, use `bd-bot` (`bd-ask` is its older name):

```bash
bd-bot --list
bd-bot writer "Reply to this message: ..."
bd-bot writer - --file ~/notes/thread.txt < task.txt
bd-bot --continue <runId> "Shorter, please"
```

It prints the final text on stdout and nothing else, so the bot's work stays out of the caller's context. A run that
outlives `--timeout` (default 900 s) keeps going; `bd-bot --wait <runId>` picks it up. `--no-wait` prints the run id only.
Exit codes: 0 ok, 1 run error, 2 usage, 3 dashboard unreachable, 4 timed out. `./install.sh` links both names next to `bd-chat`.

To look something up in old chats, use `bd-recall "<words>"`; see [Search inside old chats](memory.md#bd-recall).

Don't start a chat any other way. A `claude-chat-*` tmux session made by hand, or by loading the dashboard's `lib/`
code in another process, runs the chat runner, but the dashboard never records it as a chat and shows it only as a
read-only pane.

### A chat clears its own context

An agent with a long context and approved work left goes on in the same chat with `bd-clear`:

```bash
bd-clear "Goal: ... Done: ... Files: ... Last check: ... Decided: ... Next: ..."
bd-clear -  < note.txt
```

It queues `/clear` and then the note (`POST /api/chat-clear` on `127.0.0.1`, `{ session, text }`). Both go out when the
turn has ended and nothing the chat waits for is still running, so it should be the last command of the turn. The note
is all the chat knows afterwards. A line in front of it says that the chat wrote it, not you. No done push is sent in between.

Until the turn ends the note is in the chat's queue, where you can read it, take it out or cancel it. **Stop** drops it
too. A second `bd-clear` in the same turn replaces the first. The older messages stay in the chat: scroll up past the line
that marks the `/clear`. While the clear runs, you can go on reading, and a small row at the end of the chat on the web shows the note; **Don't continue** there
still clears the chat but does not send the note.

It works in Claude and Codex chats, not in bots. Exit codes: 0 queued, 1 refused or dashboard unreachable, 2 usage.
`./install.sh` links it next to `bd-chat`.

## What changed

Every turn that edits files gets a **checkpoint**: a snapshot of the working
tree of the repos the session was editing (up to six), taken as git objects without creating any branch, tag or ref, with
the list of files, `+/−` and a diff. The chat shows *3 files changed +42 −7* under the turn with
**Diff** and **Undo**; Undo puts back only the files that turn changed (and **Redo** brings them
back), it is refused while Claude is working, and a file the snapshot could not hold (too large) is
left alone and reported. The **Code** button beside the chat lists them by turn. Checkpoints are kept
for 14 days. **Peek**, the panel beside the chat, shows the last turn's changes or the pending changes of the repos
the session edited (**Changes**), any file (**Files**) and an editor: **E** edits in place and Ctrl/Cmd+S saves. It is a
sheet on a phone, and **Focus** fills the window. Every file named in the chat opens in it at its line.
While Claude works, Peek opens on **Now**: the tool it is running, and each edited file reloading as the edit lands
with the changed lines flashed; **Follow** stops when you scroll and counts what landed out of view. The rail has
**Changed** and **Files** (a repo tree with a filter), **Cmd/Ctrl+P** opens any file of the chat's repos, **N** and
**P** jump between changed blocks, and **S** shows a diff side by side once the panel is wide enough.
**Ctrl+Alt+G** (Cmd+Option+G on a Mac) opens the Code view on the chat's repo, and again goes back to the chat. Diffs mark the
changed words inside a line, and a fold between hunks expands in place. **± WIP** adds a brief of the pending
work to the message you are writing. On the diffs, a click on a line opens a comment box; the
comments go to the **review tray** (a pill at the bottom, also in the palette), from which they are
sent to a session, or into its chat box.

## Snooze

*Snooze* in the session menu dims a chat in the list and holds back its *done* push for an hour or until
8:00 tomorrow. A permission prompt, an error or a usage limit ends it early, and *Unsnooze* brings it back.

## Work in progress

Mission Control counts the uncommitted files and unpushed commits; a click
opens **Code**. Code lists every repo under `devRoot` — worktrees included — that has staged,
modified or untracked files, a merge or rebase in progress, or commits not pushed, grouped by org.
A folder that holds two or more git repos is a *set*; the same branch checked out as a worktree in
several repos is a *group*. Choose a scope (everything, a set, a group, a repo, or one session's
repos) to get its changes and recent commits, a diff and file viewer, and which Claude sessions have edited each file, read from their transcripts and
subagents.
The brief of any scope can be added to a session's message. `?view=code` opens it directly.

## Knowing what it's doing

`bin/install-hooks.js` registers `bin/claude-hook.sh` as a Claude Code
hook (SessionStart, UserPromptSubmit, PreToolUse, PermissionRequest, Notification, Stop,
StopFailure, SessionEnd). Every event is POSTed to the dashboard tagged with the tmux session, so a
session knows within milliseconds that its agent is running `npm test`, waiting for a permission, or done.
Permission prompts and questions Claude asks are shown in the chat as cards with buttons.

## Talking to it

Open the session — the conversation rendered from the transcript: your messages on
the right, Claude's on the left in the order it happened, tool calls behind a step count below each
reply (open one for the Edit / Write diff, the Bash command and output, an agent's answer — loaded
only when opened), *worked 3m 12s* at the end of each turn, and while Claude works a live turn with what it is running and its
own status line (`✻ Testing… 4m 08s · ↓ 7.5k tokens`) plus ■ Stop. *Files edited* links to the
diffs. Drop or paste files (or tap 📎) to attach them, up to 500 MB each — they land in `<devRoot>/.pasted/<project>` and show as tiles above the
text (images as thumbnails with the upload's progress on them, click to open, × to remove); their paths go out at the end of your message. Send while a file uploads and the message goes out once it is in (*Cancel* keeps it in the box); a failed upload stays with *Try again*. A big paste (32 KB and more) is attached as a file instead of flooding the box. ■ Stop interrupts a turn. *Runner log* under *Advanced* in the session's Options menu shows the runner's
terminal output.

Reading a long chat:

- A chat shows only the conversation. The commands, edits and reads of a reply are behind *8 steps ›* or
  *Worked for…*; a click opens them.
- The question a long reply answers stays pinned at the top while you scroll; a click goes back to its start.
- The ticks left of the chat are your messages, oldest on top; the bright ones are on screen. Hover one to read it, click it
  to go there, also when it is not loaded yet. With the keyboard: arrows, then Enter.
- **Ctrl/Cmd+F** or **Find in chat** searches the conversation and loads older turns as needed; Enter and Shift+Enter
  step through the matches.
- A thin line marks where the model changed between turns. A turn that ended in an error or a usage limit shows its
  failure line, with the tool calls it finished folded into one row above it.

Pictures:

- An image Claude reads (PNG, JPG, GIF, WebP) shows as a thumbnail in its tool row. A click opens it, and the left and
  right arrow keys step through every image of the chat.
- `![chart](~/Downloads/chart.png)` in a reply shows as a small picture, from a project, Downloads or uploads, or from
  any folder in your dev folder that is not hidden. A picture named only by its path keeps the link and shows small under
  that line, in your own messages too; a path in a table or a code block stays text.
- A video (MP4, MOV, WebM) written the same way shows one frame with a play button. It never plays in the chat: a click
  opens it large and plays it there.

Charts:

- Ask for a chart, progress bars or a diagram and Claude can put it into the answer. It writes one HTML page and runs
  `bd-show`, which checks the page in Chrome and gives it a line for the answer. The page loads nothing from
  the network, cannot reach the dashboard and opens only inside a chat.
- Point at a chart and press the button above it to open it larger.
- The dashboard keeps the pages in `state/shows/` for 90 days, at most 1000 of them. After that only the title stays.

Scroll up in a chat and the older messages load by themselves, also those from before a `/clear`. A line marks where
each new conversation starts, and what is above the last line is dimmed: Claude does not see it and it costs no tokens,
the dashboard only reads the files Claude Code keeps on disk (`cleanupPeriodDays` in Claude Code's settings says for how
long). Of one very large conversation only the last 48 MB is shown.

In the message box, **↑** on the first line brings back what you sent before (also from before a /clear), **↓** goes
forward again. On an open session you can start typing or paste without clicking the box first.

## Uploaded files

Every upload goes to the folder of the project it was sent from: `<devRoot>/.pasted/<project>/`. The server finds
the project from the session's working directory (a worktree counts as its main repo), so a session only needs its
own folder. Anything without a project goes to `_unsorted`. A file is removed after 30 days in a project folder and
after 7 days in `_unsorted`; task attachments in `keep/<project>/` stay until you delete them.

`bin/install-hooks.js` installs `bin/pasted-guard.sh` as a `PreToolUse` hook for Bash, Grep and Glob. It refuses a search of the whole
`.pasted` folder or of another project's folder and still allows a file named by its full path. It catches the common
command forms, not all of them: sessions can read the whole disk, so this prevents accidents and is not a lock.
To turn it off, also for later installs, run `node bin/install-hooks.js --no-pasted-guard`; `--pasted-guard` turns it back on.

The hook only stops the search. To have agents follow the same rule from the start, add the [agent rules](agent-rules.md) (three opt-in sets: dashboard, context, code).

## Queue

While Claude works, **After the turn** queues a message and it goes out when the turn is over; **Send now** puts it into the running turn. So that Claude reads it right away, a command or agent it is running moves to the background and goes on there; the chat stays busy until it ends. Another tool finishes first, and so does a call that later calls of the same step wait for.

Queued messages go out in the order you see. *Move up* and *Move down* change it (`POST /api/schedule-move`, `{ id, dir }` with `up` or `down`). A `/clear`, a `/compact`, a "continue" after a usage limit and a message that has already started do not move, and nothing moves past them.

Settings → Sessions → *Continue after a usage limit* sends a "continue" a minute after the limit resets.

## Cost and limits

The *spent today* figure and the 7-day bars price the tokens in the local transcripts at API list price
(on a subscription nothing is billed per token — it measures how much work the agents did). *Usage
limits* shows the same 5-hour / 7-day windows as `/usage` inside Claude Code. For that it reads the
OAuth token Claude Code keeps in `~/.claude/.credentials.json` and asks Anthropic's usage
endpoint — the token is never sent anywhere else and never refreshed by the dashboard. A Codex login's windows come
from its own Codex CLI instead. Both are asked every 15 minutes; see [Login, limits and models](codex.md#login-limits-and-models).

Between two polls the 5-hour and weekly numbers follow what Claude and Codex report with their answers in a running
chat, with no extra requests. Limits per model come only from the poll.

## Claude Code versions

Chat sessions run Claude Code without its interactive screen, so with only chats running nothing
installs new releases on its own. The dashboard does it: every hour it asks which release is current
(your `autoUpdatesChannel`, default `latest`) and runs `claude update` when a newer one is out.
If that fails, Mission Control shows the error with **Try again**; it also retries by itself after 6 hours.
Turn it off with *Update Claude Code automatically* in Settings, and Mission Control then shows an **Update**
button instead. `DISABLE_AUTOUPDATER` has the same effect and `DISABLE_UPDATES` turns off the check too.

A broken build would break every chat.
So each new build is started once as a test (a quick start that sends no prompt); one that passes
is kept as the *last good build* (the two latest are copied into `state/claude-lkg/`), one that
fails raises a banner and chats keep running on the last good one. The banner offers **Check again**, **Use X anyway** (pin it) and **Unpin**.
When a new version passes, chat sessions move over one by one: idle ones at once, busy ones after
their turn (setting *Move chats to a new Claude Code*, `chatAutoUpgrade`).

The Claude Code version also decides which models you get. Chats, bots and subagents start on an alias (`opus`,
`sonnet`, `haiku`, `fable`), and Claude Code turns it into the newest version it knows: Opus 5.6 and Sonnet 5.6 need
2.1.354 or later, and an older one keeps starting 5.5. A model set by its full id, or an
`ANTHROPIC_DEFAULT_OPUS_MODEL`-style variable in `settings.json`, stays on that version until you change it.

## After a reboot

Sessions are remembered (`state/claude-sessions.json`); a banner offers
*Restore all* (each chat resumes its conversation in the folder where that conversation was saved), or turn on Settings → Sessions → *Bring chats back after a reboot*.
With that setting on, a chat that was cut in the middle of a turn also gets a message: check what already took effect, don't
repeat a finished step, then carry on. It is not sent to a chat you stopped, one that was waiting for your answer or for a
usage limit, one cut more than 6 hours ago, or one that was cut again right after that message. *Restore all* only brings
the chats back.
The card also shows ↻ when a newer Claude Code is installed; one click restarts the session on it.
Installed with mise (Omarchy), Claude Code can't update itself, so ↻ shows the newer release instead:
one click runs `mise upgrade claude` and restarts the session (*Update Claude Code* in the palette just installs it).

## Search

`⌘K` then `? words` searches every past conversation on the machine; open one
read-only and use **Continue in chat** to pick it up (same conversation). *Copy prompt link* in the palette makes a URL that opens New chat with
a prompt (and optionally a project) filled in; nothing runs until you send it.
