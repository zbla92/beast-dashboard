# Codex logins

A login can be a Codex (OpenAI) login instead of a Claude Code one. A chat on a Codex login runs
`codex app-server` instead of `claude`, in the same chat view, with the same plans, rules, skills and guards.
A folder can allow several logins, Claude and Codex mixed, and each chat picks one of them.

## Setting one up

1. **Install the Codex CLI**, version 0.164 (`>= 0.164.0 < 0.165.0`), and make sure the dashboard finds
   `codex`: next to `node`, in `~/.local/bin` or in `/usr/local/bin`. Run `codex --version` to check. An older Codex
   stops the chat with "Codex … is too old"; a newer one runs, with a warning in the runner log.
2. **Create the login.** Open Settings → Claude accounts → **More logins** → **Add**. Fill in a short id (letters and
   digits, for example `work`) and choose **Codex** as the kind. Leave the folder empty for the one shown in grey
   (`~/.codex-work`), or give another place; the folder is always named `.codex-<id>`. Press **Save**: the dashboard
   creates the folder if it is missing and checks whether the login is signed in. `~/.codex` is never used, so the
   Codex CLI in your terminal keeps its own login.
3. **Sign in.** A Codex login that is not signed in gets an **Authenticate (name)** button at the top. The sheet shows
   a one-time code and **Copy code and open page**, which opens the OpenAI device page. Sign in there with your ChatGPT
   account and paste the code. There is nothing to paste back; the sheet ends with **Signed in**. Some ChatGPT workspaces switch
   device codes off, and the sheet then shows the error Codex printed. In that case sign in on the machine itself:

   ```bash
   CODEX_HOME=~/.codex-work codex login
   ```

   It opens a browser and listens on `localhost:1455`, so run it where you have a browser, or forward that port to
   your laptop.
4. **Choose the folder's logins.** Under **Folder logins** press **Add**, give the folder (for example `~/dev/work`),
   its default login, and tick **also** for every other login it may use. A folder with no entry offers every login.
   A new chat starts on the default, and the login picker lists only the allowed logins. The picker marks a Codex
   login with **Codex**.
5. **Link your rules and skills** (optional). In **Settings → How Claude works**, the **Codex logins** card has **Add**, **Update**
   and **Remove** for the links from the login's `AGENTS.md` and `skills` folder to your Claude rules and skills. A
   real file or folder already there is left alone: Codex makes its own `skills` folder on the first start, so move that
   one away first. Through the link Codex keeps its built-in skills in `.system` in your Claude skills folder, where
   Claude Code does not read them. From a terminal: `node bin/agent-rules.js --link`.
6. **Start a chat.** Press **New chat**, choose that folder, and pick the Codex login if the folder allows more
   than one. The model and effort menus then list what that login offers.

Common setups:

- **Only Claude.** Do nothing. Nothing on this page applies.
- **Claude plus a personal Codex.** Add one Codex login and no folder entry. Every folder offers both.
- **A work Codex for one folder.** Add the login and a folder entry for `~/dev/work` with the Codex login as the
  default. Tick **also** for a Claude login if chats there may still use it.

## The contract

This page is the contract between settings (`lib/settings.js`, `lib/accounts.js`), the Codex runner
(`bin/codex-runner.js`), the login and limits code (`lib/authlogin.js`, `lib/limits.js`) and the UI. Change it only
on purpose, and all of them together. The messages it names are recorded from Codex CLI 0.164.0 in
[`test/fixtures/codex/`](../../test/fixtures/codex/) (scrubbed: `~/.codex-work`, `/tmp/codex-work/project`,
`user@example.com`, `<accountId>`).

## Settings

```json
{
  "accounts": [
    { "id": "work", "dir": "~/.claude-work" },
    { "id": "cx", "dir": "~/.codex-cx", "provider": "codex" }
  ],
  "folderAccounts": [
    { "path": "~/dev/client", "account": "work" },
    { "path": "~/dev/work", "account": "cx", "accounts": ["cx", "work"] }
  ]
}
```

- `accounts[].provider` is `claude` (the default, left out when saved) or `codex`. Anything else is refused.
  `personal` and `company` are always Claude.
- `accounts[].dir` of a Codex login is its `CODEX_HOME` and is named `.codex-<id>` (a Claude login's is
  `.claude-<id>`). Saving a new login in Settings creates the folder; a login added by hand in `settings.json` shows
  up once its folder exists. `~/.codex` is never used: the Codex CLI in a terminal keeps its own login there.
- `accounts.providerOf(id, settings)` answers `claude` or `codex`.

### Folder logins

A `folderAccounts` entry allows a set of logins in a folder and everything under it, with one default:

- `{path, account}` (as before) is a set of one: every chat there uses `account`.
- `{path, account, accounts: [...]}` allows every login in `accounts`; `account` is the default for a new chat
  and must be in the list. Saving refuses a list that misses the default, repeats a login or names an unknown one.
- The longest matching path wins, `~` is expanded and symlinks are followed, as before.
- `accounts.folderLogins(cwd, settings)` returns `{account, accounts}` or `null`. Reading a hand-edited entry whose
  list misses the default puts the default first instead of failing.
- `accounts.pick(requested, cwd, settings)`: inside a set, a requested login that is in the set and present is kept,
  anything else falls back to the default. Outside any set, as before: a present login, else `personal`.
- `accounts.lockedAccount(cwd, settings)` stays and returns the default.

The chat's login picker shows only the folder's allowed logins. The places that still compare with the single
lock must test membership of `folderLogins(cwd).accounts` instead: `lockedOut`, `handoffTarget` and
`restartChat` in `lib/headless.js`, and the move-chat check in `server.js`. Until they do, a chat on a non-default
login of a set is refused on resume, restore, restart and move.

## The runner

`lib/headless.js` starts `bin/codex-runner.js` instead of `bin/headless-runner.js` when
`providerOf(account) === 'codex'`:

```
codex-runner.js --sock <path> --cwd <dir> --session-id <uuid> --start new|resume --account <id> --codex-home <dir>
                [--codex <bin>] [--name <tmux name>] [--permission-mode <mode>] [--add-dir <dir>]...
                [--model <id>] [--effort <level>] [--exit-after-result]
```

It runs one `codex app-server` per chat over stdio, newline-delimited JSON-RPC without a `jsonrpc` field, with
`CODEX_HOME=<dir>` and no `CLAUDE_*` variables. The socket protocol is the one of `bin/headless-runner.js`; the
chat code in `lib/headless.js` does not need to know which runner it talks to.

Start-up (`handshake.jsonl`):

1. `initialize {clientInfo: {name: 'beast-dash', title: 'beast-dash', version}, capabilities: {experimentalApi: true}}`,
   then the notification `initialized`. The Codex version is the part of `result.userAgent` after the first `/`
   (`beast-dash/0.164.0 (…`).
2. `--start new`: `thread/start {cwd, model, config: {model_reasoning_effort, 'features.unified_exec_tty': false,
   'features.default_mode_request_user_input': true}, approvalPolicy, sandbox, developerInstructions}` (the second
   setting: see Guards; the third gives Codex its question tool, which it otherwise has only in plan mode, and the plan
   question then came as plain text). The Codex thread id is `result.thread.id` (a UUIDv7); the runner writes it to the
   transcript (below). The dashboard's session id stays the id of the chat.
3. `--start resume`: the last `codex_thread` entry of the transcript gives the thread id;
   `thread/resume {threadId, cwd, model, config, approvalPolicy, sandbox, developerInstructions, excludeTurns: true}`
   (`thread-resume.jsonl`; without `excludeTurns` Codex sends a `deprecationNotice`). No entry or a failed resume:
   state `exited` with the reason in `error`.

The dashboard chat prompt (bd-secret, bd-sudo, bd-chat, bd-clear, the plan question, a bot's access prompt) goes in
`developerInstructions`, on start and on every resume. The plan question names Codex's own tool, `request_user_input`. `bd-wait` is left out, because this runner does not read it, and the text
says that Codex runs `bd-secret` itself. `developer-instructions.jsonl` kept a 7 KB text whole.
Do not use `turn/start.additionalContext` for it: `additional-context.jsonl` shows a 7 KB entry cut in the middle to
about 1000 tokens with no marker (the start and the end survive, the middle is gone).

Each message is `turn/start {threadId, input: [{type: 'text', text}], model, effort, approvalPolicy,
approvalsReviewer: 'user', sandboxPolicy}`. Stop is `turn/interrupt {threadId, turnId}` (`turn-interrupt.jsonl`).
Codex ends the turn but keeps a command that has run for more than a moment, so the runner then reads
`thread/backgroundTerminals/list {threadId}` and sends `thread/backgroundTerminals/terminate {threadId, processId}` for
every command the stopped turn still had open. A command left running by an earlier turn stays.
A subagent is a thread of its own that Codex keeps running, so Stop does the same for every subagent whose turn is
open (its `turn/started` and `turn/completed` carry its `threadId`), and for one that starts later with the stopped
turn as its `turn.rootTurnId`. A subagent that outlives a finished turn runs on until the next Stop or **Restart**.

### Ops on the socket

| Op | Codex runner |
|---|---|
| `hello` | the snapshot |
| `send` | `turn/start`; while a turn runs, queued in the inbox and sent when it ends |
| `interrupt` | `turn/interrupt`, then the turn's open commands are ended; the same for its subagents |
| `answer` | the reply to the pending server request (below) |
| `restart` | restarts `codex app-server` and resumes the thread |
| `model` | any id of `model/list` that is not `hidden`; applies from the next turn |
| `effort` | one of the model's `supportedReasoningEfforts` (`low` `medium` `high` `xhigh` `max`, some add `ultra`); from the next turn |
| `upgrade` | `{when: 'next-start'}` |
| `shell`, `shell-stop`, `shell-input`, `shell-drop` | the `!` commands of `lib/shells.js`, shared with the Claude runner |
| `stop-task` | error `no such task` |

A message that is exactly `/clear` starts a fresh Codex thread under a new session id with a new transcript in the
same folder, and sends a snapshot with that id (the dashboard follows it, as for Claude's `/clear`).

A `!` command runs in the chat's folder at once, also while a turn runs, with the environment of the chat (`CODEX_HOME`
of its login) but without a bot's accesses. It is typed by the user, so neither the guards nor the permission mode apply
to it. The next message carries the finished ones: `turn/start.input` and the transcript entry hold a `<bash-input>` and
a `<bash-stdout>`/`<bash-stderr>` text item for each, then the text. `/clear` takes none along.

### Snapshot

```
{ev: 'snapshot', v: 4, sessionId, state, since, turn, pending, inbox, rate, ctx, model, effort,
 version: '<codex version>', claude: null, provider: 'codex', app: '<Beast Code version>', childAt, caps: [],
 error, shells, addDirs,
 tasks: [], wake: null, lastResult, stopTask: false}
```

`state` is `idle`, `working` or `exited`. `/api/state` gives a Codex chat `provider: 'codex'`, which the UI uses to
hide the Claude-only actions.

`app` is the version the runner was started from. An update of the dashboard leaves the runners of open chats running,
so `rollCodexChats` in `server.js` starts an idle chat whose `app` is not the current version on the current runner, one
per tick, with its conversation, model and effort. It leaves a chat alone while Codex has a child process (a command
still running, an MCP server), a question, a queued message or a `!` command is open, or there is no answer yet: Codex
cannot resume a thread without a turn. The setting `chatAutoUpgrade` turns it off.

### Events

| Codex message | Socket event / what the runner does |
|---|---|
| `thread/status/changed {status: {type: 'active'}}`, `turn/started` | `state: working`, `S.turn = {startedAt, text: '', tools: []}` |
| `item/agentMessage/delta {itemId, delta}` | `delta {text}`; a new `itemId` after text first sends `block` |
| `item/completed` agentMessage (`phase` `commentary` or `final_answer`) | transcript only |
| `item/completed` agentMessage with `delivery: 'async'` and `questions` | also `pending` with `kind: 'question'` and `async: true`. Codex does not wait: the answer goes as `turn/steer`, or as a message when no turn runs or the steer is refused. The card stays after the turn, also a failed or stopped one; Skip, `/clear`, restart and exit remove it. Once the turn is over it holds neither queued messages nor a `bd-chat --notify` report |
| `item/started` commandExecution | `tool {id: item.id, name: 'Bash', what, at}`, `what` = `describeTool('Bash', {command})` |
| `item/started` fileChange | one `tool` per `changes[]` entry, `name: 'Edit'`, id `<item.id>:<n>` |
| `item/started` mcpToolCall / webSearch | `tool` with name `mcp__<server>__<tool>` / `WebSearch` |
| `item/completed` of those | `tool-done {id, error}`; `error` when `status` is not `completed` or `exitCode` is not 0 (`declined` counts) |
| `item/commandExecution/requestApproval` (id `n`) | guards, then by permission mode (below): reply, or `pending {req: {rid: 'codex-<n>', kind: 'permission', tool: 'Bash', what, input: {command}, reason, at}}`, `reason` only when a guard asks. A network request (`networkApprovalContext`, no command) skips the guards and always asks: `tool: 'Network'`, `input: {host, protocol}`, `reason` from Codex |
| `item/fileChange/requestApproval` | by permission mode, or `pending` with `tool: 'Edit'`, `input: {file_path, changes: [{path, kind, diff}]}`, also for a subagent. `kind` is what Codex sends (`{type: 'add' \| 'delete' \| 'update', move_path}`), so the card says Create, Delete, Move or Edit. Without the diff the card says so and only Deny works |
| `item/tool/requestUserInput` | `pending` with `kind: 'question'` and `questions` in the AskUserQuestion shape |
| `serverRequest/resolved {requestId}` | `resolved {rid}` |
| `thread/tokenUsage/updated` | `ctx {used: last.inputTokens + last.outputTokens, window: modelContextWindow}` |
| `account/rateLimits/updated` | `rate {status, fiveHour, sevenDay, resetsAt}` (below) |
| `error {error: {message, codexErrorInfo}, willRetry}` | `willRetry`: a log line only. Otherwise `error = message`; `usageLimitExceeded` also sets `rate.status: 'rejected'` |
| `turn/completed {turn: {status}}` `completed` | `result {subtype: 'success', reason: 'completed', ms, tools, text, truncated, isError: false, end: 'turn', interrupted: false, wake: null}`, `state: idle` |
| `turn/completed` `interrupted` | `result {subtype: 'error_during_execution', reason: 'interrupted', isError: true, interrupted: true, …}`; open tools get `tool-done` with `error: true` (Codex sends no `item/completed` for a command cut off) |
| `turn/completed` `failed` | `result {subtype: 'error_during_execution', reason: turn.error.message, isError: true, …}` |
| app-server exits | open requests `resolved`, `state: exited` |

Ignored: `thread/started`, `thread/settings/updated`, `thread/readState/changed`, `turn/moderationMetadata`,
`mcpServer/startupStatus/updated`, `remoteControl/status/changed`, `account/updated`, `deprecationNotice`,
`hook/started`, `hook/completed`, reasoning and plan deltas, and any method not listed here. Any server request not
listed here (`mcpServer/elicitation/request`, `item/permissions/requestApproval`, `item/tool/call`,
`applyPatchApproval`, `execCommandApproval`, `account/chatgptAuthTokens/refresh`, `attestation/generate`, and
unknown ones) gets `{id, error: {code: -32601, message: 'beast-dash does not handle <method>'}}` so no turn waits
for ever.

Answers: `answer {rid, decision: 'allow'}` replies `{decision: 'accept'}`, `deny` replies `{decision: 'decline'}`
(the command ends `declined` and the turn goes on, `turn-approval.jsonl`). A question is answered with
`{answers}`. `cancel` is never sent: it also ends the turn.

`rate`: Codex reports windows by length, not by name, so map by `windowDurationMins` of `primary` and
`secondary`: `300` is `fiveHour`, `10080` is `sevenDay`, each `usedPercent / 100`; `resetsAt` is the earliest
`resetsAt` (epoch seconds); `status` is `rejected` when `rateLimitReachedType` is set, else `allowed`. A window
that is missing is `null`: the recorded ChatGPT plan has only the weekly window.

## Transcript

`<cwd>/.bd/conversations/<session id>.jsonl` (`providers.transcriptFile`), written like `bin/api-runner.js`
writes it: the `.bd` folders must be plain folders, the file is opened `O_APPEND | O_CREAT | O_NOFOLLOW` with mode
`0600`, and every entry gets `uuid`, `parentUuid` (the previous entry's), `sessionId`, `cwd` and `timestamp` (ISO).
`providers.projectConversations` makes the folders and puts a `.bd/.gitignore` with `*` in, so git never sees the
conversations; one that is already there is kept, and the project's own `.gitignore` is not touched. The entries, in order of the Codex messages:

| When | Entry |
|---|---|
| after `thread/start` / `/clear` | `{type: 'system', subtype: 'codex_thread', threadId, version}` |
| `send` | `{type: 'user', message: {role: 'user', content: text}}`, or the same array as in `turn/start.input` when `!` output goes along |
| `item/completed` agentMessage | `{type: 'assistant', message: {id: item.id, type: 'message', role: 'assistant', model, content: [{type: 'text', text: item.text}]}}` |
| `item/started` commandExecution | `{type: 'assistant', message: {id: 'msg_<uuid>', type: 'message', role: 'assistant', model, content: [{type: 'tool_use', id: item.id, name: 'Bash', input: {command}}]}}` |
| `item/completed` commandExecution | `{type: 'user', message: {role: 'user', content: [{type: 'tool_result', tool_use_id: item.id, content: aggregatedOutput (at most 30000 characters), is_error}]}}` |
| fileChange | per change a `tool_use` `{name: 'Edit', input: {file_path: path}}` and a `tool_result` with `toolUseResult: {patched: true, add, del}` (lines starting `+` / `-` in `diff`, headers left out), `type: 'create'` for `kind: 'add'` |
| mcpToolCall / webSearch | `tool_use` named as in the events, `input` the call's arguments / `{query}`, and its `tool_result` |
| `turn/completed` | `{type: 'system', subtype: 'turn_duration', durationMs}` |
| interrupt | `{type: 'user', message: {role: 'user', content: '[Request interrupted by user]'}}` |
| `contextCompaction` item | `{type: 'system', subtype: 'compact_boundary', compactMetadata: {trigger: 'auto'}}` |

`command` in the transcript, the `tool` event and the guards is the command the model wrote, unwrapped from Codex's
`/bin/bash -lc '<command>'` (shell-unquoted; `commandActions[].command` holds the same text for a simple command).
The chat reader (`lib/transcript.js`) reads these entries as it reads a Claude transcript; the `codex_thread`
entry is skipped by it.

## Permission modes

Never `approvalPolicy: 'never'`, and never `granular` with everything off: under that, with full access, Codex ran
`ls` and `echo` without a single approval request (`turn-exec.jsonl`, `hooks-block.jsonl`), so the runner could
not see a command.
The runner always sets `untrusted`, so every command reaches it as `item/commandExecution/requestApproval`, even
`ls` under full access (`turn-full-access-approval.jsonl`), and decides there. The exception is a command that a
Codex `.rules` file allows, see [Rule files](#rule-files).

| `--permission-mode` | `sandboxPolicy` on `turn/start` | Command approval | File change approval |
|---|---|---|---|
| `bypassPermissions` (default) | `{type: 'dangerFullAccess'}` | guards, then accept | accept |
| `auto` | `{type: 'workspaceWrite', writableRoots: [cwd, ...addDirs], networkAccess: true}` | guards, then accept | accept |
| `acceptEdits` | as `auto` | guards, then ask the user | accept |
| `manual` | as `auto` | guards, then ask the user | ask the user |
| `dontAsk` | `{type: 'readOnly'}` | guards, then accept when every `commandActions[].type` is `read`, `listFiles` or `search`, else decline | decline |
| `plan` | as `dontAsk`, and `collaborationMode: {mode: 'plan', settings: {model, reasoning_effort}}` on `turn/start` | as `dontAsk` | decline |

Accepting under `dangerFullAccess` runs the command with full access (it wrote outside the folder in the spike).
`plan`'s `collaborationMode` is in the schema but was not tried.

## Guards

Decision: the runner runs the guards on each approval request. Codex hooks are not used.

What the spike showed (`hooks-block.jsonl`, `hooks-ask-deny.jsonl`, `hook-stdin.jsonl`):

- Codex 0.164 runs `PreToolUse` command hooks from `<CODEX_HOME>/hooks.json`, and their stdin matches Claude
  Code's: `{session_id, turn_id, transcript_path, cwd, hook_event_name: 'PreToolUse', model, permission_mode,
  tool_name: 'Bash', tool_input: {command}, tool_use_id}`, with the command unwrapped. `permission_mode` is
  `default` even under full access.
- Exit 2 with a reason on stderr, and `permissionDecision: 'deny'`, block: the command never starts and the model
  gets the reason.
- `permissionDecision: 'ask'` fails open: Codex logs `unsupported permissionDecision:ask` and runs the command. A
  guard that asks (the production-write guard) would let every write through.
- A hook runs only once trusted: `hooks.state."<CODEX_HOME>/hooks.json:pre_tool_use:0:0".trusted_hash` in
  `<CODEX_HOME>/config.toml` must hold the hash `hooks/list` reports. Hooks passed with `-c` on the command line,
  `bypass_hook_trust` and `--dangerously-bypass-hook-trust` stayed untrusted, and a project `.codex/hooks.json` is
  not read before the project is trusted.

So the runner, on `item/commandExecution/requestApproval`:

1. builds the Claude payload `{session_id: <session id>, transcript_path, cwd, hook_event_name: 'PreToolUse',
   permission_mode: <mode>, tool_name: 'Bash', tool_input: {command}, tool_use_id: itemId}` with the unwrapped
   command;
2. runs every `PreToolUse` command hook of the personal login's `settings.json` whose `matcher` matches `Bash`
   (a missing matcher matches), except the dashboard's own `bin/claude-hook.sh` and `async` ones, each with its
   `timeout` (`lib/guards.js`; the settings are read again for every command);
3. exit 2, or `hookSpecificOutput.permissionDecision: 'deny'`: reply `decline`; `ask`: a `pending` card with the
   guard's `reason` for the user, whatever the mode; exit 126 or higher (missing, not
   executable, killed): a card too;
   anything else (exit 0, `allow`, another exit code): the mode decides as in the table. A `deny` wins over an `ask`.

- A command the mode declines anyway is declined without running the guards.
- The guards fail towards the user: one that times out, is missing, not executable or killed, a settings file that cannot be read, and a
  command whose shell wrapper cannot be read exactly (`/bin/fish -c …`, an unquoted `$`) all show the card.
- Codex tells the model only "rejected by user". So before the `decline` the runner sends the reason with
  `turn/steer {threadId, expectedTurnId, input}`, puts it in the log, and files it as the command's tool result.
- The commands of a subagent arrive with the `threadId` of the subagent and go through the same guards, with that id
  as `agent_id` in the payload. Codex refuses `turn/steer` for a subagent, so the reason goes to the main thread.
- Text typed into a running command (`write_stdin`) raises no approval request under full access, so a shell left
  open would be a way around the guards. `config: {'features.unified_exec_tty': false}` on thread start and resume
  closes the input of every command at once; `features.unified_exec: false` had no effect. A `writeStdin` approval
  request, if one still comes, shows the card, which can only be denied because the text is not in the request.
- Not read: hooks in a project's own settings, hooks that are not commands, and `updatedInput`.

### Rule files

A `prefix_rule(…, decision="allow")` in a Codex `.rules` file runs the command with no approval request even under
`untrusted`, so no guard sees it. Codex reads them from two places, and the runner closes both:

- **The project's `.codex/` folder**, read once the folder is trusted. Its `config.toml` can also start MCP servers.
  Codex trusts a folder by itself when a thread starts or resumes with write access, so `sandbox` is always `read-only`
  there and each turn brings its own `sandboxPolicy`. A folder the login trusts already (`projects` in its
  `config.toml`, read with `config/read {}` before every start and resume; with a `cwd` the answer would include the
  project's own `config.toml`, which could hide the entry) is sent back as `{trust_level:
  'untrusted'}` in `config.projects`. A Codex chat therefore uses nothing from a project's `.codex/`. The project's
  `AGENTS.md` is read as usual, except in a folder marked `trusted` or `untrusted` in that `config.toml`: Codex skips
  it in an untrusted one. Remove the entry to have it read again.
- **`<CODEX_HOME>/rules/`**, where the Codex CLI in a terminal saves "don't ask again". The app-server has no switch
  for it, so a login with a `.rules` file there does not start: state `exited`, and `error` names the file to move.

Rules set by an administrator in `/etc/codex` are not checked.

## Version

Supported: Codex CLI `>= 0.164.0 < 0.165.0`, the version the fixtures come from. The runner reads the version
from `initialize`:

- older than 0.164.0: it does not start a thread; `state: exited`, `error: 'Codex <v> is too old: beast-dash needs
  0.164 or newer'`;
- 0.165.0 or newer: it runs, logs `Codex <v> is newer than the tested 0.164`, and the unknown-message rules above
  keep a changed protocol from hanging a turn.

## Login, limits and models

- Sign-in: `account/login/start {type: 'chatgptDeviceCode'}` and the `account/login/completed` notification
  (schema only), or `codex login --device-auth` with `CODEX_HOME` set, in a pty as `lib/authlogin.js` does for
  Claude. A running app-server keeps the login it started with.
- Who is signed in: `account/read {refreshToken: false}` gives `{account: {type: 'chatgpt', email, planType}}`, or
  `account: null`.
- Limits: `account/rateLimits/read` gives `rateLimits {primary, secondary, planType, rateLimitReachedType, credits}`
  with windows `{usedPercent, windowDurationMins, resetsAt}`; map them by length as for `rate`. Read at most every
  15 minutes per login, from a short-lived app-server with that login's `CODEX_HOME`; a running chat's
  `account/rateLimits/updated` is fresher, and Home shows it until the next read (`lib/live-usage.js`).
- Models: `model/list {}` gives `data[]` with `id`, `displayName`, `description`, `hidden`, `isDefault`,
  `defaultReasoningEffort` and `supportedReasoningEfforts[].reasoningEffort`.

## Hidden on a Codex chat

By the action names in `public/`:

- **Compact** and **Compact context** (`app.js`, they send `/compact`).
- **Update Claude Code** and **Restart on new version** (`app.js`).
- **Hand off** and **Hand off to** (`app.js`). A Claude chat does not offer Codex logins as a hand-off target either.
- **Fork chat** (`f-t3.js`) and **Side chat** (`f-side.js`).
- Background tasks (`f-activity.js`) and the subagents panel (`f-subagents.js`) stay empty: `tasks` is `[]` and
  `stopTask` is `false`.
- **Model** (`app.js`) lists the Codex models and efforts instead of the Claude ones.

They stay: **Runner log**, **Make a plan…** and **Clear and continue** (`f-plan2.js`), Stop, the permission
cards and the chat itself.

## Fixtures

| File | Flow |
|---|---|
| `handshake.jsonl` | initialize, `account/read`, `account/rateLimits/read`, `model/list`, `hooks/list` |
| `turn-text.jsonl` | a one-word answer: deltas, token usage, limits |
| `turn-exec.jsonl` | an `ls` with no approval (`granular`, full access) |
| `turn-approval.jsonl` | `untrusted` + `readOnly`: an approval request answered `decline` |
| `turn-full-access-approval.jsonl` | `untrusted` + `dangerFullAccess`: every command asked and accepted, with a Codex hook in the way |
| `turn-interrupt.jsonl` | `turn/interrupt` while a command runs |
| `thread-resume.jsonl` | `thread/resume` of the `turn-text` thread |
| `additional-context.jsonl` | a 7 KB `additionalContext` entry cut in the middle |
| `developer-instructions.jsonl` | a 7 KB `developerInstructions` kept whole |
| `hooks-block.jsonl` | a Codex hook that blocks with exit 2 |
| `hooks-ask-deny.jsonl` | `permissionDecision` `ask` (runs anyway) and `deny` (blocks) |
| `hook-stdin.jsonl` | what Codex hooks read on stdin |

Each line is `{dir: 'send' | 'recv' | 'hook-stdin', msg}`. `test/codex-fixtures.test.js` checks that they parse,
that every request has one answer and that they hold no home path, address or account id.
