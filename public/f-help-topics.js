'use strict';
const HELP = [
  {
    id: 'whats-new',
    title: 'What\'s new',
    icon: 'sparkle',
    short: 'What changed in each version of beast-dash, newest first, and what is new since you last looked.',
    docs: 'docs/guide/whats-new.md',
    live: true,
  },
  {
    id: 'plans',
    title: 'Plans',
    icon: 'checkSquare',
    short: 'A plan is multi-step work Claude keeps outside the repo: phases, tasks, what is next and what waits on you. The chat working on it shows it live.',
    docs: 'docs/guide/plans.md',
    sections: [
      {
        h: 'What a plan is',
        md: [
          'A plan is a piece of work too big for one chat: phases, tasks with a task card each, a **Next** note and the questions **waiting on you**. Claude writes it, works through it across sessions and `/clear`s, and Beast Code shows its progress live.',
          '',
          '- Plans are off until you turn on **Settings → Plans**. That links the `plan` command into `~/.local/bin` and adds a SessionStart hook to Claude Code\'s settings. Turning it off removes both and hides plans in the UI.',
          '- When an agent should make a plan (more than about 3 tasks, parallel agents) is up to your agent rules in `CLAUDE.md`. **Settings → How Claude works** adds them and sets when a chat on a plan stops to report.',
        ].join('\n'),
      },
      {
        h: 'Where plans live',
        md: [
          'Plans are kept in a store **outside your repos**, so they are never committed and every worktree of a repo sees the same plans:',
          '',
          '```',
          '~/.beast/plans/<repo>/<topic>/plan.md',
          '~/.beast/plans/<repo>/<topic>/events.jsonl',
          '~/.beast/plans/<repo>/_archive/<date>-<topic>/',
          '```',
          '',
          '- `plan.md` is the only source of the current state. The checkbox markers are the progress.',
          '- `events.jsonl` is an append-only log (the timeline in the panel). It never decides state.',
          '- `<repo>` is the folder name of the repo\'s main worktree; a linked worktree maps to the same folder.',
          '- `BEAST_PLANS_DIR` moves the whole store somewhere else.',
          '',
          '| Marker | Status |',
          '|---|---|',
          '| `[ ]` | not started |',
          '| `[~]` | in progress |',
          '| `[x]` | done |',
          '| `[?]` | blocked by an open question |',
          '| `[!]` | the gate failed, still open |',
        ].join('\n'),
      },
      {
        h: 'The plan command',
        md: [
          'Claude changes status only through `plan`, never by editing the markers: each command validates the file, writes it safely and logs an event. Task cards, notes and new tasks may be edited by hand in the file `plan path` prints.',
          '',
          '| Command | Does |',
          '|---|---|',
          '| `plan new <topic> --title "<t>"` | makes the plan skeleton and picks it for this session |',
          '| `plan show` | status overview |',
          '| `plan use <topic>` | this session works on that plan (`--clear` drops it) |',
          '| `plan start T3` | task → in progress |',
          '| `plan done T3 --gate "<result>"` | task → done, with the gate result |',
          '| `plan fail T3 --gate "<what failed>"` | task → failed |',
          '| `plan ask "<question>" --blocks T5` | a question for you; the named tasks wait for it |',
          '| `plan answer q1 "<answer>"` | records your answer and unblocks its tasks |',
          '| `plan next "<one line>"` | the handoff note for the next session |',
          '| `plan note "<text>"` | logs a note and lists the open tasks, because a note changes no status |',
          '| `plan context` | what the session-start hook prints |',
          '| `plan check` | what the hook after a commit or push prints |',
          '| `plan finish` / `archive` / `restore` | close, archive or bring back a plan |',
          '',
          'Which plan a command acts on: `--plan <topic>`, else the plan this session picked (`plan use`), else the repo\'s only live plan. With several and none picked it stops and lists them.',
        ].join('\n'),
      },
      {
        h: 'Plans in the dashboard',
        md: [
          '- A chat that works on a plan gets a **Plan** button in its bar with a progress ring. It opens the panel beside the conversation: phases, tasks ticking off, Next, the last gate and open questions. It shows only the plan of that chat.',
          '- **Answer** a question in the panel or in Plans. In a chat the answer joins the stack above the message box and goes out with your next Send, asking Claude to record it with `plan answer`. With no live session it is saved to the plan directly.',
          '- The tick box of a step marks it done or open again. **Edit plan…** in the ⋯ menu, and **Update plan** on a finished plan, put the plan in the message box: write what to change or add and send. **Complete plan** finishes and archives it, with **Undo**; **Keep open** leaves a finished plan where it is.',
          '- **Plans**, in the panel header, counts the plans of this organization that need you: open questions, finished plans and ones nobody works on (**Continue**, **Drop** or **Keep**). **Answer** opens the field in the row. The rest are under *In progress*, and your chat\'s project comes first. **All** shows the plans of every organization. A click opens a plan, **Back** or Esc returns one level.',
          '- The **Archived** tab of Plans has the finished ones, with a filter, to read or restore.',
          '- In a chat with no plan the panel offers **New plan**. The ⋯ menu has **Leave this plan**.',
          '- On a phone the same things are in the session\'s Options menu.',
          '- The panel updates live: the server watches the store and pushes every change.',
        ].join('\n'),
      },
      {
        h: 'How Claude learns about its plan',
        md: [
          'With Plans on, every Claude session start (new, resume, `/clear`, compact) runs `plan context` as a SessionStart hook. What it prints goes into Claude\'s context, about 400 tokens at most:',
          '',
          '- The picked plan: topic, progress, the plan file, the task in progress, failed gates, questions waiting on you, recent answers, the Next note and the next tasks.',
          '- A warning when the statuses may be behind the work: a task in progress for over a day with nothing said about it, or three notes since the last status change.',
          '- One open plan in the repo that this session did not pick: one line offering `plan use <topic>`, and an instruction not to work on it otherwise.',
          '- Several open plans and none picked: a short list and `plan use <topic>`.',
          '- Nothing to say, Plans off or any error: it prints nothing and never blocks the start.',
          '',
          'After a `git commit` or `git push` in a chat that picked a plan, a second hook lists the open tasks, so a finished one gets marked.',
          '',
          'The pick is stored per tmux session, so it survives `/clear`: the next session reads the Next note and carries on.',
          '',
          'The switch **Run to the end** at the bottom of the plan panel clears the chat and continues the plan by itself until it is finished, even with every device closed: Claude answers its own questions, tries again after a failed step, and ends with what it did, what is left for you and what it decided. If Claude is working when you turn it on, it starts when Claude is free. Turn it off at any time, there or on the line under the chat: Claude finishes the step it is on and stops. **Clear and continue** in the ⋯ menu queues `/clear` and "Continue the plan <topic>" a single time.',
        ].join('\n'),
      },
      {
        h: 'Good to know',
        md: [
          '- Archiving is never automatic. When the last task is done the plan becomes finished, and Claude asks you before archiving it.',
          '- A task blocked by a question can\'t be started or ticked until the question is answered.',
          '- Moving a repo does not move its plans: rename the folder in the store or edit its `.repo` file.',
          '- A plan file with errors is still shown, with the errors, but `plan` refuses to change it until `plan validate` passes.',
          '- Repos with an old `docs/<topic>/PLAN.md` + `PROGRESS.md` keep their Plan tab; `plan import <dir>` copies them into the store.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'queue',
    title: 'Queue',
    icon: 'clock',
    short: 'Busy chat? Send now puts your message into the running turn, After the turn queues it.',
    docs: 'docs/guide/claude-code.md#queue',
    sections: [
      {
        h: 'Messages during a turn',
        md: [
          'During a turn, you can send a message two ways:',
          '',
          '- **Send now**: it goes into the running turn and Claude reads it right away. A command or agent that is running moves to the background and goes on there; any other tool finishes first. The message shows as *Waiting for Claude* and can no longer be cancelled. In a Codex chat the message is held until the turn ends, shows as *Waiting for Codex* and can no longer be cancelled either.',
          '- **After the turn**: it waits in a queue above the message box and goes out by itself when the turn is over.',
          '',
          'Pick the default in **Settings → Sessions → Messages during a turn**. Enter does the default, Alt+Enter the other. On a phone the send button does the default and a second button the other. The choice is kept per device.',
        ].join('\n'),
      },
      {
        h: 'The queue',
        md: [
          '- Each queued message has **Send now** (into the running turn), **Edit** (back into the box) and **Cancel**.',
          '- With two or more, **Move up** and **Move down** change the order. They go out in the order you see.',
          '- Three rows show at a time; the rest are behind *N more*.',
          '- Esc in the message box stops Claude while it works.',
          '- Unsent text in the box is kept per chat.',
        ].join('\n'),
      },

    ],
  },
  {
    id: 'shell',
    title: 'Shell commands with !',
    icon: 'terminal',
    short: 'Start a message with ! to run it as a shell command in the chat\'s folder. The output shows in the chat and goes to Claude or Codex with your next message.',
    docs: 'docs/guide/claude-code.md#chat-sessions',
    sections: [
      {
        h: 'How it works',
        md: [
          'Type `!` followed by a command, for example `!git status`. The box switches to shell mode and Enter runs the command with your login shell in the chat\'s folder.',
          '',
          '- A card in the chat shows the output live, with **Stop** while it runs and × to remove it afterwards.',
          '- It works the same in Claude and Codex chats. Neither answers it: the command and its output are sent along with your next message, in the same form the terminal uses.',
          '- Removing the card means that output is never sent.',
          '- A command that runs too long is stopped after 10 minutes (`BD_HL_SHELL_MS` changes it).',
        ].join('\n'),
      },
      {
        h: 'Good to know',
        md: [
          '- When a command waits for a line of input, the card shows a **Waiting for input** field with Send and End input (^D).',
          '- Programs that need a real terminal (password prompts, `sudo`, full-screen tools) do not work. Run those in a terminal on the machine itself.',
          '- Signing in to Claude with `claude auth login` has its own Authenticate button on the card, which keeps the login alive until you paste the code.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'quotes',
    title: 'Quote and ask',
    icon: 'comment',
    short: 'Select text in a chat and press Ask Claude to attach it as a quote to your next message, with a short question of its own.',
    sections: [
      {
        h: 'Using it',
        md: [
          '- Select text in the conversation. An **Ask Claude** button appears next to the selection; press it.',
          '- On a phone hold the message: **Ask Claude** quotes all of it, **Select text** lets you pick a part first.',
          '- A quote chip appears above the message box with an **Ask about this…** field. Write what you want to know, or leave it empty.',
          '- You can add several quotes. A tray label counts them, and a chip can be opened to read the whole quote or removed with ×.',
          '- On Send, each quote goes out as a Markdown blockquote followed by its question, then your message.',
        ].join('\n'),
      },
      {
        h: 'Good to know',
        md: [
          '- A quote is cut at 4000 characters.',
          '- Quotes are kept per chat in this browser, so a reload does not lose them, but another device does not see them.',
          '- In a sent message the quote is shown folded; click it to open.',
          '- Open questions of a plan use the same chips, as **Your answer…** (see Plans).',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'pins',
    title: 'Pinned question',
    icon: 'pin',
    short: 'While you scroll through a long reply, the question it answers stays pinned at the top. Tap it to jump back to its start.',
    sections: [
      {
        h: 'What it does',
        md: [
          'A bar at the top of the chat shows your question (two lines at most) as long as its start has scrolled out of view and you are reading the reply to it. It follows you from question to question as you scroll.',
          '',
          '- Click or tap the bar to scroll back to the start of that question.',
          '- It hides when the question itself is on screen.',
          '- Messages still queued or waiting, and shell commands, are not pinned.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'find',
    title: 'Find in chat',
    icon: 'search',
    short: 'Ctrl+F (Cmd+F on a Mac) searches the whole conversation and jumps between matches, also in turns that are not loaded yet.',
    sections: [
      {
        h: 'Using it',
        md: [
          '- Press **Ctrl+F** or **Cmd+F** with a chat open, or choose **Find in chat** in the chat\'s Options menu (the way on a phone). A search bar appears over the chat.',
          '- Type to see **3 / 17**. **Enter** and **Shift+Enter**, or the arrow buttons, jump to the next and previous match. Matches are highlighted and the current one is stronger.',
          '- **Esc** or × closes the bar. If a menu or dialog is open on top, Esc closes that first.',
        ].join('\n'),
      },
      {
        h: 'Good to know',
        md: [
          '- Older turns are loaded while you search, up to the last 200 turns.',
          '- Only your messages and Claude\'s replies are searched. Turn on **Tools** to search tool calls too; a match inside a folded tool row opens it.',
          '- Search ignores upper and lower case. A phrase that is split by formatting, such as half of it in bold, is not found.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'recall',
    title: 'Earlier prompts',
    icon: 'prompt',
    short: 'Press ↑ in the message box to bring back what you sent before, newest first, and ↓ to go forward again.',
    sections: [
      {
        h: 'Using it',
        md: [
          '- With the box empty, or the cursor on its first line, **↑** fills the box with your previous message in this chat. Press it again for the one before.',
          '- **↓**, with the cursor on the last line, goes forward again. Past the newest, the box holds what you were typing before you started.',
          '- Edit the recalled text and send it, or just start typing to leave the list.',
        ].join('\n'),
      },
      {
        h: 'Good to know',
        md: [
          '- The prompts come from the chat\'s conversation file: your own messages only, also those from before a /clear, up to the last 100.',
          '- It works with a keyboard that has arrow keys. Nothing changes while a menu is open or when Shift, Alt, Ctrl or Cmd is held.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'turn-marks',
    title: 'Model changes and failed turns',
    icon: 'swap',
    short: 'A thin line in the conversation shows where the model changed, and a turn that ended in an error keeps its tool calls folded above the failure.',
    sections: [
      {
        h: 'What you see',
        md: [
          '- When the model changes between two of Claude\'s turns, a divider reads, for example, **Sonnet 5.6 → Opus 5.6**.',
          '- A turn that ended in an error or a usage limit shows the failure line in red. The tool calls it finished before that sit in one folded row above it; open the row to see them.',
        ].join('\n'),
      },
      {
        h: 'Good to know',
        md: [
          '- Markers are drawn from the conversation file, so they cover the turns that are loaded. Older turns get theirs when you load them.',
          '- Only the model is marked. The conversation file does not record the effort level.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'images',
    title: 'Images Claude opens',
    icon: 'image',
    short: 'When Claude reads an image file, its tool row shows a small thumbnail. Click it to see the image, then step through every image of the chat with the arrow keys.',
    sections: [
      {
        h: 'What you see',
        md: [
          '- A thumbnail appears under a read of a PNG, JPG, GIF or WebP file. It loads only when it scrolls into view.',
          '- Click it to open the file preview. **←** and **→** move to the previous and next image of the chat.',
        ].join('\n'),
      },
      {
        h: 'Good to know',
        md: '- Only files inside a project, Downloads or uploads can be shown, the same as for any file link.',
      },
    ],
  },
  {
    id: 'preview',
    title: 'File preview',
    icon: 'fileText',
    short: 'A file path in a chat is a link. Click it to see the file: image, PDF, video, HTML, Markdown or text, at the line the path names.',
    sections: [
      {
        h: 'What opens',
        md: [
          'Paths that Claude prints, in a project, in Downloads or in an upload folder, become links. Click one to open a preview:',
          '',
          '| File | Shown as |',
          '|---|---|',
          '| image, video | the picture or a player |',
          '| PDF | the browser PDF viewer |',
          '| HTML | a sandboxed frame: scripts do not run |',
          '| Markdown | rendered, unless the path names a line |',
          '| text and code | highlighted, scrolled to the line in `path:12` |',
          '| anything else | no preview, use download |',
        ].join('\n'),
      },
      {
        h: 'In the preview',
        md: [
          '- Buttons copy the whole file, open it in a new tab and download it. Esc closes it.',
          '- Text over 2 MB is cut; download it for the whole file.',
          '- Code blocks in chat messages have their own copy button.',
          '- A path outside your projects, Downloads and uploads is not served: the preview says so.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'files',
    title: 'Files and Code view',
    icon: 'folderOpen',
    short: 'Browse and edit project files, read diffs and see which Claude touched what: beside a chat and in Code.',
    docs: 'docs/guide/claude-code.md#what-changed',
    sections: [
      {
        h: 'Where to find files',
        md: [
          '- **Chat side panel**: the **Code** button beside a chat shows what Claude changed, one turn at a time or everything uncommitted, and any file of the repos it edited. **Files edited** lists what the session touched.',
          '- **Code**: every repo with pending work, grouped by org, with a diff and file viewer. See Work in progress.',
          '- **Ctrl+Alt+G** (**Cmd+Option+G** on a Mac) opens Code on the repo of the chat you are in, and goes back to the chat.',
        ].join('\n'),
      },
      {
        h: 'Good to know',
        md: [
          '- **Files**, in the Code panel beside a chat and in the Code view, reads and edits files; it does not delete them. Only Downloads has delete.',
          '- A path in a chat opens in the preview instead; see File preview.',
          '- Git worktrees of a repo are not projects of their own: a session in one counts for its repo.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'checkpoints',
    title: 'Checkpoints',
    icon: 'undo',
    short: 'Every turn that edits files gets a checkpoint: what changed, with a diff and an Undo that puts back only that turn\'s files.',
    docs: 'docs/guide/claude-code.md#what-changed',
    sections: [
      {
        h: 'What a checkpoint is',
        md: [
          'When a turn edits files, Beast Code snapshots the working tree of the repos the session was editing, up to six. The snapshot is made of git objects and creates no branch, tag or ref in your repos.',
          '',
          'Under the turn the chat shows a line like *3 files changed +42 −7* with **Diff** and **Undo**. The **Code** button beside the chat lists the changes by turn.',
        ].join('\n'),
      },
      {
        h: 'Undo and Redo',
        md: [
          '- **Undo** puts back only the files that turn changed. **Redo** brings the changes back.',
          '- It is refused while Claude is working in that session.',
          '- A file edited again after the turn is rewound too, so those later edits are lost. The button says so.',
          '- A file too large for the snapshot is left alone and reported.',
          '- Checkpoints are kept for 14 days.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'review',
    title: 'Review tray',
    icon: 'diff',
    short: 'Click a line in a diff to comment on it. The comments pile up in a tray and go to a session as one message.',
    docs: 'docs/guide/claude-code.md#what-changed',
    sections: [
      {
        h: 'How to review',
        md: [
          '- Click a line in a diff and write the comment (Ctrl or ⌘ + Enter adds it). The comment names the file and line.',
          '- Comments collect in the **review tray**, a pill at the bottom of the screen, also in the command palette.',
          '- In the tray pick a session and press **Send** to deliver all comments as one message, or **To chat box** to edit them first.',
          '- **Clear** drops every comment. A × removes one.',
        ].join('\n'),
      },
      {
        h: 'Good to know',
        md: [
          '- A session that waits on a permission prompt does not take a review: answer the prompt first.',
          '- The tray is kept in this browser, so it survives a reload but is not shared between devices.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'wip',
    title: 'Work in progress',
    icon: 'code',
    short: 'Mission Control counts the uncommitted files and unpushed commits of every repo, and a click opens them in the Code view. Add a brief of it to a message with ± WIP.',
    docs: 'docs/guide/claude-code.md#work-in-progress',
    sections: [
      {
        h: 'What counts',
        md: [
          'Code lists every repo under your projects folder, worktrees included, that has staged, modified or untracked files, a merge or rebase in progress, or commits that are not pushed. They are grouped by org.',
          '',
          '- A folder that holds two or more git repos is a **set**. The same branch checked out as a worktree in several repos is a **group**.',
          '- Pick a scope (everything, a set, a group, a repo, one session\'s repos) to see its changes, recent commits and a diff and file viewer.',
          '- Each file shows which Claude sessions have edited it, read from their transcripts and subagents.',
        ].join('\n'),
      },
      {
        h: 'Using it with Claude',
        md: [
          '- **± WIP** in a chat adds a brief of the pending work of a scope to the message you are writing, so Claude knows what is in flight.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'worktrees',
    title: 'Worktrees',
    icon: 'branch',
    short: 'A chat in a git worktree gets its own branch and folder, so two agents never edit the same files. Manage worktrees merges or removes them.',
    docs: 'docs/guide/claude-code.md#starting-one',
    sections: [
      {
        h: 'Starting one',
        md: [
          'In the new chat menu of a project, **Chat in a git worktree…** makes a new branch and folder under `.claude/worktrees` and starts a chat there. Use it when several agents work on one repo.',
          '',
          '- Worktrees are not listed as projects. A session in one counts for its repo, and the Code view shows the number of extra worktrees.',
          '- The repo has to be inside your projects folder for its worktrees to show.',
        ].join('\n'),
      },
      {
        h: 'Manage worktrees',
        md: [
          '**Manage worktrees** in the Code view lists every worktree with ahead and behind against the base branch, uncommitted changes and the Claude sessions working in it.',
          '',
          '- **Merge into base** runs `git merge --no-edit <branch>` in the main checkout. On a conflict it is aborted. Nothing is pushed.',
          '- **Remove** deletes the worktree. It asks about discarding uncommitted changes and about deleting the branch; git keeps an unmerged branch unless you force it.',
          '- **Prune** drops records of worktrees whose folder is gone.',
          '- Labels: *merged*, *N to merge*, *active* (files changed in the last minutes), *stale* (merged and nothing running, safe to remove), *folder missing*.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'subagents',
    title: 'Subagents and cost',
    icon: 'diamond',
    short: 'See the agents a session started, with model, prompt, steps and cost, and what each model cost today and this week.',
    sections: [
      {
        h: 'In a chat',
        md: [
          'When Claude hands work to subagents, a chip in the chat bar shows how many are running or finished. Open it for each agent: whether it is working or stuck, what it is doing now, what it did so far, model and cost.',
          '',
          '- The coloured line says how it is going. Blue: it is working. Yellow: one step takes longer than 2 minutes, or several steps in a row failed. Red: no sign of life for 10 minutes, so it is stuck or was stopped. Green: finished.',
          '- The exact commands and the task it was given are folded at the bottom.',
          '- The cost is the API-equivalent price of the tokens. On a subscription nothing is billed per token; it measures how much work was done.',
          '- Open a tool row in the chat to see an agent\'s prompt and answer.',
        ].join('\n'),
      },
      {
        h: 'In Mission Control',
        md: [
          '**Models** under the spend chart in Mission Control opens today and the week per model, for all models and for subagents. It is useful for checking that routine work runs on a cheaper model. It loads only while it is open.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'activity',
    title: 'Activity strip',
    icon: 'diamond',
    short: 'A slim line above the message box shows what a chat is still doing after its turn: background agents and background commands.',
    sections: [
      {
        h: 'What it shows',
        md: [
          'When Claude has finished its turn but still waits on something running in the background, a strip with a spinner appears above the message box and disappears when nothing runs.',
          '',
          '- **Agents** lists the background agents Claude is waiting on. Click it to open the subagents sheet.',
          '- **Silent** in amber means that agent has written nothing for more than 10 minutes, for example `silent 7h`. It may be stuck.',
          '- **Commands running** counts background shell commands started by Claude.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'secrets',
    title: 'Secrets and sudo',
    icon: 'lock',
    short: 'When an agent needs an API key or a root command, it asks on a card instead of in the chat. The value never enters the conversation.',
    docs: 'docs/guide/secrets.md',
    sections: [
      {
        h: 'How it works',
        md: [
          'An agent runs `bd-secret NAME` or `bd-sudo <command>`. A card appears in that chat with what is asked, why, and where it goes: the file the key is written to, or the folder the command runs in.',
          '',
          '- Type the value in the masked box (**Show** reveals it) and press **Save** (or **Send** for sudo). **Decline** tells the agent no.',
          '- A key is written into the project\'s `.env` (or the file the agent named) with mode 0600. The sudo password goes straight to `sudo` and is never kept.',
          '- A key is also kept in `~/.beast/secrets.json` for that project. The next chat that needs it gets it without a card. You are asked again only when the value was refused, and the card says what failed.',
          '- When another project has a key with the same name, the card offers it: **Use the one from** that project. Nothing is taken from there without your tap.',
          '- Tick **Use in all my projects** for a key that is yours and not of one project. No project asks for it again. A project with a key of its own keeps using that one.',
          '- To drop a kept key, tell the agent to run `bd-secret --forget NAME` (with `--all` for one kept for all projects). For a value that should not be kept, tell it to use `--once`.',
          '- The box clears the moment you send. The value is never shown again, stored in the browser or logged.',
          '- A card you do not answer expires after 10 minutes. If the agent asks again for the same thing, it waits on the same card.',
          '- A card from a bot stays until you answer it. The value goes to that bot\'s Access, and the chat goes on by itself.',
        ].join('\n'),
      },
      {
        h: 'A key you paste yourself',
        md: [
          'Paste a private key or a token with a known prefix (`ghp_`, `sk-`, `AKIA`…) into the message box or the side chat, and a card opens before anything goes in. The same check runs when you send.',
          '',
          '- **Save to .env** writes it into the `.env` in the chat\'s folder, and the message says "NAME is saved in .env". A name that is already there with another value is replaced only after you press **Replace in .env**.',
          '- **Paste as text** puts it into the message as it is.',
          '- Passwords and keys without a known prefix are not recognised, and neither are attached files.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'problems',
    title: 'Problem reports',
    icon: 'alert',
    short: 'A run nobody watches can tell you that something around its task is broken, and carry on. The report waits in its chat.',
    docs: 'docs/guide/problems.md',
    sections: [
      {
        h: 'How it works',
        md: [
          'An agent runs `bd-report "<what is wrong>"` when a file is missing, a credential fails, a tool fails without an error or the task cannot be done as written. It returns at once and the agent carries on.',
          '',
          '- A card appears in the chat with the kind, the time and the text. **Seen** removes it.',
          '- A chat with an unseen report shows a **Problem** button in its header that opens the same text.',
          '- When a bot needs a login or a key, the chat shows **Needs access** and a card with one field, or a button that opens the bot\'s browser. You get a push for these, unless you turned it off; a plain report sends none.',
          '- Scheduled runs and bot calls can report too, not only chats you type in.',
          '- The newest 200 reports are kept on disk; `bd-report --list` prints them.',
        ].join('\n'),
      },

    ],
  },
  {
    id: 'diagnostics',
    title: 'Diagnostics',
    icon: 'pulse',
    short: 'One file to send when something goes wrong, so whoever helps you can see what happened without your screen.',
    docs: 'docs/guide/diagnostics.md',
    sections: [
      {
        h: 'How to use it',
        md: [
          '**Settings → Tools → Diagnostics → Download**, soon after the problem. Send the file and say which chat it was and roughly when.',
          '',
          '- In it: versions, each chat with its login, state and conversation file, and the last events and errors of the dashboard and the browser.',
          '- Not in it: messages, chat titles, passwords, keys, settings. Your home folder shows as `~`.',
          '- Folder and session names are in it, so look it over before you post it in public.',
          '- Nothing is sent anywhere by itself.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'side',
    title: 'Side chat',
    icon: 'sideChat',
    short: 'Ask a quick question in a copy of the current chat without touching the main conversation, even while the main chat is working.',
    sections: [
      {
        h: 'How it works',
        md: [
          'Open it from the chat menu (**Side chat**), the **Side** button in the chat bar, or **Ctrl/Cmd + Shift + L**. On a desktop it is a panel beside the chat; on a phone it is a full-screen sheet.',
          '',
          '- On a desktop, drag the left edge to make it wider or narrower. Double-click the edge for the normal width.',
          '- Your question runs in a fork of the session: a second Claude that knows the conversation so far and answers at once, without waiting for the main chat. It answers only what you ask and leaves the work of the main chat alone. It has the same permissions as the main chat, so it changes files only when you ask for that. Nothing is written back to the main chat.',
          '- **Put into chat** adds the whole answer to the main message box as a quote. Select text in the answer and **Put selection into chat** adds only that part.',
          '- **X** hides the side chat and keeps it; opening it again shows the same conversation. **Discard** deletes it after you confirm.',
          '- A side chat never appears in the session list or push notifications. Its cost still counts in usage.',
          '- It is removed on its own when the main chat is gone, or after six idle hours.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'gestures',
    title: 'Phone gestures',
    icon: 'phone',
    short: 'Swipe between chats, swipe a chat in the list for its actions, hold a message for its menu.',
    docs: 'docs/guide/everyday-use.md',
    sections: [
      {
        h: 'Using it',
        md: [
          '- **Swipe the title** of an open chat: left is the next chat, right the previous one, in the order of the list.',
          '- **Swipe a chat in the list** to the left: **New chat** and **Rename** appear. Tap elsewhere, scroll or swipe back to close them.',
          '- **Hold a message** for half a second: copy it, ask Claude or a bot about it, or **Select text** to pick a part of it. On a reply, **Shorter** and **Simpler** ask for it again, shorter or in simple words.',
          '- **Drag the chat down** while you type to close the keyboard (iPhone app only).',
        ].join('\n'),
      },
      {
        h: 'Good to know',
        md: [
          '- A swipe never ends or deletes a chat.',
          '- The left edge of the screen stays with the back swipe of the phone, so start a little further in.',
          '- Code and links in a message have no menu on hold; there the phone selects text as usual.',
          '- Everything is also there without a gesture: tap the title for the list, and the sliders button of an open chat for its actions.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'push',
    title: 'Push notifications',
    icon: 'bellOff',
    short: 'A message on your phone or laptop when an agent finishes or needs you. Tapping it opens that chat.',
    docs: 'docs/guide/access.md#https-push-notifications-and-the-phone',
    sections: [
      {
        h: 'Turning it on',
        md: [
          'Push needs a secure origin (HTTPS). Set that up once with `bin/enable-https.sh`, open the HTTPS address on each device and press **Settings → Notifications → Push → Enable**. A test button sends one notification to check it.',
          '',
          '- Each device subscribes on its own; Settings shows how many are subscribed.',
          '- On an iPhone add the page to the Home Screen first.',
        ].join('\n'),
      },
      {
        h: 'What sends one',
        md: [
          'In **Settings → Notifications** you choose: session finished, needs permission, session error, usage limit hit, machine trouble (too hot, out of memory, runaway process, low battery), a Monday digest and a morning summary.',
          '',
          '- **Quiet hours** hold back pushes between two times.',
          '- **Sound** plays a ding on the device you are using.',
          '- Muting a chat (bell in its bar) silences its pushes.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'bots',
    title: 'Bots',
    icon: 'sparkle',
    short: 'A bot is a named helper with its own chat, memory and credentials. Teach it by talking, and call it from any chat or terminal.',
    docs: 'docs/guide/bots.md',
    sections: [
      {
        h: 'What a bot is',
        md: [
          'A bot belongs to no project. It has its own instructions, memory, history and credentials in a folder under `~/.beast/specialists`, and its own long-lived chat. Think of a `db` bot that knows a database, or a `writer` that drafts replies in your voice.',
          '',
          '- **New bot** asks one thing: what should it do? One sentence is enough, and the bot gets its name from it.',
          '- **Calls** lists every time it was asked, **Knowledge** is where you teach it and take back what it learned, **Access** holds its logins and keys.',
          '- **Chat** talks to it directly. Say "remember that we always use UTC" and it keeps that; Undo under Knowledge takes it back.',
          '- The gear has its title, icon, colour, model and permission mode.',
        ].join('\n'),
      },
      {
        h: 'Calling a bot',
        md: [
          'From any chat, ask Claude to use the bot ("ask the db bot how many people signed up today"). From a terminal:',
          '',
          '```',
          'bd-bot --list',
          'bd-bot db "how many signups today?"',
          'bd-bot --continue <runId> "shorter, please"',
          '```',
          '',
          '- Only the final answer is printed, so the bot\'s work stays out of your context.',
          '- Every call is its own chat under the bot. You can open it and continue it.',
          '- A call that takes longer than the timeout (900 s) keeps running; `bd-bot --wait <runId>` picks it up.',
          '- A bot can also be set to be used as a skill: the agent loads the bot\'s instructions and does the work itself instead of asking.',
        ].join('\n'),
      },
      {
        h: 'Credentials and limits',
        md: [
          '- When a bot needs a login or a key, it asks on a card in the chat. Never type one into a message. To change one, tell the bot which one and it asks again.',
          '- They are stored in a private folder of that bot, never committed, and only that bot gets them. **Access** lists them and removes them; on a Mac you also type them in there.',
          '- A message that contains one of the bot\'s known credentials is refused.',
          '- Four calls of one bot can run at a time.',
          '- A bot chat stays with its bot: it cannot be forked, moved or handed off.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'accounts',
    title: 'Claude accounts',
    icon: 'layers',
    short: 'Beast Code can run chats on several Claude logins, for example personal and work. You name them; a badge shows which one a chat uses.',
    docs: 'docs/guide/claude-code.md#starting-one',
    sections: [
      {
        h: 'Several logins',
        md: [
          'The default login lives in `~/.claude`. A second one lives in `~/.claude-company`, or in the folder `BD_COMPANY_DIR` names. The second one is optional: without the folder, nothing mentions it. More logins are added in Settings with an id such as `work` and its config folder, for example `~/.claude-work`; chats on them are named with `-work` at the end.',
          '',
          '- **Settings → Claude accounts** sets the names shown on cards and badges, for example "Me" and "Work".',
          '- **Folder logins** (same section) tie a folder to one login: every chat in it or below it uses that login, the dialogs show it without a choice, and the longest matching folder wins.',
          '- Every login gets the hook that reports what Claude is doing. Re-run `node bin/install-hooks.js` after moving the second folder.',
        ].join('\n'),
      },
      {
        h: 'Which account a chat uses',
        md: [
          '- **New chat** starts on the account the chosen folder usually runs on. Pick another one next to the model and effort, then press **Open chat**.',
          '- **Continue an old chat**, on the same screen, lists the past conversations of the account you pick there.',
          '- Usage limits and the 5-hour window are shown per account.',
          '- **Start the 5-hour window** (per account, in the same section) sends one tiny message at a time you set, so the window is already running when your work starts.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'downloads',
    title: 'Downloads',
    icon: 'download',
    short: 'The Downloads folder of the server, in a file explorer. Ask Claude to drop a file there and grab it from your phone.',
    docs: 'docs/guide/everyday-use.md',
    sections: [
      {
        h: 'Using it',
        md: [
          'Downloads is `~/Downloads` on the server. Inside it:',
          '',
          '- Click a file to preview it (image, PDF, text).',
          '- Tick files and download one, or several and folders together as one zip.',
          '- Ask Claude to "put the report in Downloads", then fetch it from any device.',
        ].join('\n'),
      },
      {
        h: 'Good to know',
        md: [
          '- Downloads is the one place where you can delete files from the dashboard.',
          '- A path to a Downloads file in a chat opens the same preview.',
          '- The folder is created if the server has none.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'connection',
    title: 'Connection and ports',
    icon: 'link',
    short: 'What the connection bar means, and how project ports reach your laptop or phone: tunnels, port links and the SSH settings.',
    docs: 'docs/guide/configuration.md#tunnels',
    sections: [
      {
        h: 'The connection bar',
        md: [
          'A bar appears when the page loses the server:',
          '',
          '- **Connecting** and **Reconnecting** with a timer: normal after a restart or a sleeping phone.',
          '- After about 8 seconds it says it cannot reach the server and asks whether Tailscale is on, with a **Retry** button.',
          '- **You are offline** means this device has no network.',
          '- *Showing last known state* means what you see is saved data, not live.',
        ].join('\n'),
      },
      {
        h: 'Paired devices',
        md: [
          'On your computer press **Settings → Connection → Connect a phone → Show QR code** and scan it with the phone’s camera. A code works once, for 5 minutes, and a new one replaces the old one. Any number of devices can pair.',
          '',
          '- The paired devices are listed below it, each with **Remove**.',
          '- Until you turn refusing on, every device that reaches the dashboard gets in, paired or not. `bin/bd-pair on` on the machine closes it for everything that is not paired; `bin/bd-pair list` shows first who that would be.',
          '- Lost a phone? Remove it and check that refusing is on.',
          '- Locked out? `bin/bd-pair` on the machine always gives a new code, and `bin/bd-pair off` stops refusing.',
        ].join('\n'),
      },
      {
        h: 'A Mac for builds',
        md: [
          'When the dashboard runs on Linux, its chats can build, test and sign on your Mac. Press **Settings → Connection → Connect a Mac**: an agent finds the Mac, connects it and tells you what is ready and what is missing.',
          '',
          '- The chat, its files and git stay here; the Mac gets a copy of the working tree.',
          '- Every chat may run commands on it without asking. A command that deletes files outside its own copy waits for you on a card; temporary files are free.',
          '- Setup, commands and what happens when the Mac sleeps: `docs/guide/use-your-mac.md`.',
        ].join('\n'),
      },
      {
        h: 'Tunnels and port links',
        md: [
          'Ports that projects bind on `127.0.0.1` are forwarded onto the Tailscale IP with `socat`, so `http://<tailscale-ip>:5173` opens from any of your devices.',
          '',
          '- **Settings → Tools → Tunnels** lists them. **Rebuild all** after a resume; expose any other port by hand.',
          '- **Auto-expose** forwards every loopback port by itself. Switching it on asks you to confirm.',
          '- **Settings → Connection**: *Public host for port links* is the address put into links (empty means the Tailscale IP). *SSH host alias* and *SSH user* are used for editor links and copied ssh commands.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'fullscreen',
    title: 'Full screen and Esc',
    icon: 'full',
    short: 'In a full screen browser window, a short Esc closes dialogs and previews. A second Esc within a few seconds leaves full screen.',
    docs: 'docs/guide/configuration.md#full-screen',
    sections: [
      {
        h: 'How Esc behaves',
        md: [
          'Browsers normally leave full screen on the first Esc. On desktop Chrome or Edge over HTTPS, once the window is full screen the first click or key hands Esc to the page:',
          '',
          '- A short Esc closes dialogs, Downloads and previews, and shows *Press Esc again to leave full screen*.',
          '- A second Esc within a few seconds leaves full screen.',
          '- Holding Esc also leaves.',
        ].join('\n'),
      },
      {
        h: 'Good to know',
        md: [
          '- It only applies to desktop browsers with a mouse and keyboard lock support. Phones are not affected.',
          '- After you leave, it does not grab Esc again until the window leaves full screen and enters it again.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'power',
    title: 'Sleep, wake and shut down',
    icon: 'power',
    short: 'Optional buttons that suspend the server until the next weekday morning, or power it off.',
    docs: 'docs/guide/configuration.md#sleep-button-optional',
    sections: [
      {
        h: 'What it does',
        md: [
          'With `sleepButton: true` in the config, **Settings → Power → Sleep** suspends the machine and sets an RTC alarm for the next weekday (Mon to Fri) at 07:00. The dashboard shows when it will wake.',
          '',
          '- While the machine sleeps nothing runs on it, and the dashboard cannot be reached.',
          '- It needs passwordless sudo for exactly two commands: `rtcwake` and `systemd-run`.',
          '- Meant for a desktop that does not need to run all night. A server you want 24/7 should not use it.',
        ].join('\n'),
      },
      {
        h: 'Shut down',
        md: [
          'With `shutdownButton: true` in the config, **Settings → Power → Shut down** powers the machine off a few seconds after you confirm.',
          '',
          '- Nothing switches it back on over the network: someone has to press its power key. Fine for a laptop, wrong for a server far away.',
          '- Claude sessions, terminals and dev servers end with it. **Settings → Sessions → Bring chats back after a reboot** brings the Claude sessions back on the next start.',
          '- Linux: no password needed where you are logged in at the machine (logind allows it); elsewhere it uses sudo, like Sleep. macOS: one sudoers line for `/sbin/shutdown -h now`.',
          '- If the machine is still on half a minute later, the row shows why and a push tells you.',
        ].join('\n'),
      },
    ],
  },
  {
    id: 'hooks',
    title: 'Claude hooks',
    icon: 'zap',
    short: 'Beast Code installs a small hook into Claude Code that reports what each session is doing, so a card knows within milliseconds.',
    docs: 'docs/guide/claude-code.md#knowing-what-its-doing',
    sections: [
      {
        h: 'What the hook does',
        md: [
          '`bin/install-hooks.js` registers `bin/claude-hook.sh` in the Claude Code settings of every account for: SessionStart, UserPromptSubmit, PreToolUse, PermissionRequest, Notification, Stop, StopFailure and SessionEnd.',
          '',
          '- Each event is posted to `/api/hook` on the dashboard with the tmux session name and the account.',
          '- That is how a card knows its agent is running `npm test`, waiting for permission or done.',
          '- Every event except SessionEnd runs asynchronously and never blocks Claude. SessionEnd runs synchronously with a 3 second timeout, so it is not lost when a session closes. If the dashboard is down, it fails silently.',
        ].join('\n'),
      },
      {
        h: 'Good to know',
        md: [
          '- Only sessions inside tmux report in. Anything else is invisible to the cards.',
          '- Long strings in the event are clipped to 400 characters.',
          '- Do not remove the hook or change the endpoint: states and push depend on it.',
          '- Two other hooks may be installed: a guard against searching other projects\' uploads (`--no-pasted-guard` turns it off) and, with Plans on, the plan context at session start.',
        ].join('\n'),
      },
    ],
  },
];
const HELP_LIVE = {};
