# Plans

A plan is a multi-step piece of work an agent runs across sessions: phases, tasks, what is next and
what waits on you. Beast Code keeps plans **outside your repos** and shows them live on every
session.

![A chat with the Plans panel and an open question](../screenshots/plan-panel.png)

This page is the contract the CLI (`bin/plan`), the SessionStart hook, the server and the
UI share. Parser, serializer and validator: [`lib/planfile.js`](../../lib/planfile.js). Examples:
[`test/fixtures/plans/`](../../test/fixtures/plans/).

- `plan.md` is the only source of current state. Checkbox markers are the progress.
- `events.jsonl` next to it is an append-only log (the timeline). It never decides state.
- Agents change status only through `plan` (it validates and logs each change). Content
  (task cards, notes, new tasks and phases) may be edited by hand; run `plan validate` afterwards.
- The feature is opt-in: ⚙ Settings → Plans, setting `plans` (default `false`). With it off, no hook is installed and
  the UI hides plans.
- This page says how plans work. When an agent should make one is in the [agent rules](agent-rules.md) (three opt-in sets: dashboard, context, code).

## 1. `plan.md`

```markdown
---
topic: search-v2
title: Search v2
repo: /srv/demo-app
status: active
created: 2026-11-03T07:58:00Z
---

Goal: replace the LIKE-based search with a ranked full-text index.

## Next

T6 Query endpoint: finish cursor pagination, then run the gate.

## Waiting on you

- q1 Re-index the legacy synonym lists, or only copy them? · blocks T9 · asked 2026-11-03T10:41:00Z
  Re-indexing changes ranking for existing queries; copying keeps them as they are.

## Phase 1 — Index

- [x] T1 Index schema · Opus · gate ✓ 12 tests
  Goal: freeze the search_documents table.
  Owns: db/migrations/0042_search.sql
- [!] T2 Contract tests · Sonnet · gate ✗ lint · 2 errors
- [~] T3 Query endpoint · Sonnet
- [?] T4 Import legacy synonyms · Opus
- [ ] T5 Runbook
```

### Frontmatter

Between two `---` lines, one `key: value` per line (no YAML quoting; the value is the rest of the
line). Unknown keys are kept as they are.

| Key | Required | Value |
|---|---|---|
| `topic` | yes | `[A-Za-z0-9][A-Za-z0-9._-]{0,63}`; equals the plan's folder name in the store |
| `title` | yes | one line, not empty |
| `repo` | yes | absolute path of the repo's **main** worktree |
| `status` | yes | `active`, `finished` or `done`, table below; anything else is a validation error |
| `created` | yes | ISO time, UTC, `2026-11-03T07:58:00Z` |
| `archived` | no | ISO time, set by `plan archive` |
| `outcome` | no | archived plans only: `done`, `partial`, `dropped` or `superseded`, set by `plan archive` |
| `superseded_by` | no | archived plans only, with `outcome: superseded`: the topic of the plan that took over |
| `keep_until` | no | ISO time, set by `plan keep`: until then the plan is no loose end |

A plan archived before `outcome` existed has none; readers take `done` when every task is done,
else `partial`.

| Status | Meaning | Set by |
|---|---|---|
| `active` | work is going on | `plan new`, a reopen, `plan restore` of an incomplete plan |
| `finished` | every task is done, or someone called it finished. Still a live plan: resolved, claimable, changeable, in `plan context` of a session that claimed it, mapped to the sessions that claimed it. Nothing archives it by itself | the `plan done` of the last task, `plan finish`, `plan restore` of a complete plan |
| `done` | archived: lives in `_archive/`, refuses changes until restored | `plan archive` |

### Sections

Level-2 headings (`## `, outside fenced code) split the file. The text before the first one is the
**preamble** (free text, e.g. the goal). Section order is free; `plan new` writes preamble, Next,
Waiting on you, then you add phases.

- `## Phase N — Name` — a phase. `N` runs 1, 2, 3… in file order. Em dash with a space on each
  side. Free intro text may come before the first task.
- `## Next` — required, once, may be empty. Free text: the handoff note an agent reads after
  `/clear` ("what exactly to do next"). Replaced with `plan next`.
- `## Waiting on you` — required, once, may be empty. Open questions for the user.
- Any other `## Heading` (Decisions, Notes, Gate…) is kept verbatim and shown as a text section.

### Task line

```
- [<marker>] <id> <title>[ · <model>][ · gate ✓|✗[ <text>]]
```

| Marker | Status | Meaning |
|---|---|---|
| `[ ]` | `todo` | not started |
| `[~]` | `doing` | in progress |
| `[x]` | `done` | finished |
| `[?]` | `blocked` | needs you (usually blocked by an open question) |
| `[!]` | `failed` | the gate failed; the task is still open |
| `[-]` | `skipped` | left open when the plan was archived `partial`; only an archived plan has it |

- `id`: `T` + number, optional lowercase letter for an insert (`T3`, `T3a`); unique in the plan.
- Fields are separated by ` · ` (space, U+00B7 middle dot, space). Segments after the title are
  read from the left: a model name starts the fields; until then, ` · ` is part of the title.
- `model`: `Opus`, `Sonnet`, `Haiku`, `Fable` or `main` (the main session). Optional.
- `gate`: optional and always last; everything after `gate ✓ ` / `gate ✗ ` to the end of the
  line is the gate text, so it may contain ` · ` (`gate ✗ lint · 2 errors`). `gate ✓` alone is fine.
- **Task card**: the lines under a task indented by two spaces (blank lines inside are allowed)
  are its body, free markdown: goal, plan sections to read, files it owns, files it must not
  touch, the command that must pass. Tabs are an error.

### Question line (in `## Waiting on you`)

```
- <qid> <question>[ · blocks <T5>, <T6>] · asked <ISO time>
  <optional detail, indented two spaces>
```

`qid` is `q` + number and is never reused within a plan (numbering continues past answered
questions, which leave the file; the answer goes to `events.jsonl`). `blocks` names tasks that
can't start until it is answered. `asked` is required.

### Canonical form and validation

- `parse(serialize(parse(x)))` is stable and `serialize(parse(x)) === x` for every canonical file
  (no warnings). The parser keeps blank lines between blocks.
- Accepted with a **warning** and written back canonical: `[X]`, model in another case, `## Phase
  1 - Name` (`-`, `–`, `:`), `## next`, `blocks T2,T3`, CRLF, a missing final newline,
  whitespace-only lines (written back empty).
- **Errors** (`plan.md:<line>: <message>`): missing/invalid frontmatter keys, phases not numbered
  1…N, unknown marker, task without id or title, duplicate task or question ids, unknown task
  field, bad gate syntax, text between tasks that is not indented, tab-indented card lines,
  question without `asked`, `blocks` naming a task that does not exist, `## Next` or
  `## Waiting on you` missing or repeated, `outcome` not one of the four or on a plan that is not
  archived, `superseded_by` without `outcome: superseded`, a `[-]` task on a plan that is not
  archived. The CLI refuses to change a plan with errors and prints
  them; the server still serves it (best effort) with the errors attached.

## 2. `events.jsonl`

One JSON object per line, appended with `O_APPEND` after `plan.md` has been written. Keys appear in
this order and are omitted when empty:

```json
{"ts":"2026-11-03T10:21:00.000Z","type":"fail","task":"T5","session":"claude-search","gate":{"ok":false,"text":"lint · 2 errors"}}
```

| Key | Type | |
|---|---|---|
| `ts` | ISO time with ms (`Date#toISOString`) | required |
| `type` | see below | required |
| `task` | task id | start, done, undo, fail; optional on note |
| `q` | question id | ask, answer |
| `phase` | phase number | phase |
| `session` | tmux session name of the writer, if any | optional; required on release (the session that let go) |
| `text` | string | create: title · ask: question · answer: the answer · note: the note · phase: phase name · finish: `all tasks done` or `marked finished` · archive: the outcome · release: why (`moved to <repoDir>/<topic>`, `claim cleared`, `session gone`, …) · keep: the new `keep_until` |
| `gate` | `{ ok: boolean, text: string }` | done (optional), fail (required, `ok: false`) |

Types: `create` (plan made or imported), `start`, `done`, `undo` (a task went back to open), `fail`, `ask`, `answer`, `note`, `phase`
(every task of phase N is done; written by `plan done` when it completes a phase), `finish`
(the plan became finished), `reopen` (a finished plan went back to active), `archive`, `restore`,
`release` (a session's claim on the plan ended: it moved to another plan, dropped the claim, or the
session is gone) and `keep` (`plan keep`). `release` and `keep` are not work: they never count as
the plan's last activity for loose ends.
`plan next` and hand edits write no event. Readers skip lines that are not valid JSON or fail
validation and report how many they skipped.

Derived from events (not stored in `plan.md`): a task's `started` (last `start`), `finished` (last
`done`, cancelled by a later `undo`), the plan's `lastGate` (last event with `gate` whose task was not
undone after it) and `updated` (last event).

## 3. Store layout

```
$BEAST_PLANS_DIR                      default ~/.beast/plans
  .claims/<urlencoded tmux name>.json  {"plan":"<repoDir>/<topic>","at":"<ISO>"}
  <repoDir>/
    .repo                             absolute path of the main worktree + "\n"
    <topic>/plan.md
    <topic>/events.jsonl
    <topic>/.lock                     present while a plan command writes
    <topic>/legacy-PLAN.md            only for imported plans (copies)
    _archive/<YYYY-MM-DD>-<topic>[-N]/plan.md, events.jsonl
```

- **Repo resolution** from any directory: `git rev-parse --path-format=absolute --git-common-dir`;
  if it ends in `/.git`, the main worktree is its parent, otherwise (submodule, bare repo) the
  first entry of `git worktree list --porcelain`. Paths are realpaths. So a linked worktree
  (`.claude/worktrees/x`, `git worktree add …`) maps to the same plans as the repo. Not in a git
  repo: commands that need a repo fail unless `--repo <path>` is given.
- **repoDir** = basename of the main worktree, characters outside `[A-Za-z0-9._-]` replaced by
  `-`, leading `.`, `_`, `-` dropped, max 48 chars (empty → `repo`).
- **Collisions**: the folder belongs to the repo written in its `.repo`. Another repo with the same
  basename takes `<name>-2`, `<name>-3`, … (first free slot, created with an exclusive write).
  Moving a repo does not move its plans: rename the folder or edit `.repo` by hand.
- **Archive**: `plan archive` sets `status: done`, `archived:` and `outcome:`, marks the open
  tasks of a `partial` plan `[-]`, drops `keep_until`, logs `archive` with the outcome as text, and
  moves the folder to `<repoDir>/_archive/<date>-<topic>` (`-2`… if taken). Then it removes every
  session's claim on the plan. The topic is free again.
  A failed move puts `plan.md` and `events.jsonl` back, so the plan stays live as it was.
- **Outcome**: by default `done` when every task is done, else `partial`. `--outcome dropped`
  (given up, open tasks stay as they were) and `--outcome superseded --by <topic>` (another plan
  took over) are the owner's call. Refused: `done` with open tasks and `partial` with none (exit 1),
  an unknown outcome, `--by` without `superseded` or a bad topic (exit 2).
- **Restore**: `plan restore <folder>` moves `<repoDir>/_archive/<folder>` back to
  `<repoDir>/<topic>` (topic from the frontmatter), drops `archived:`, `outcome:` and
  `superseded_by:`, opens skipped tasks again (`[?]` when an open question blocks them, `[!]` when
  their gate failed, else `[ ]`), sets `status: finished` if the plan has tasks and all are done,
  else `active`, and logs `restore`.
- Plan **ids** (API and SSE): `<repoDir>/<topic>`, archived: `<repoDir>/_archive/<folder>`.
- Folders and files are only read when they are real directories/files (symlinks are skipped).

## 4. CLI: `bin/plan`

`plan <command> [args] [flags]`. Global flags: `--plan <topic>` (pick the plan), `--repo <path>`
(resolve the repo from this path instead of the cwd), `--session <name>` (default: the tmux
session of `$TMUX_PANE`, found the way `bin/claude-hook.sh` does; none outside tmux). A bare `--`
ends the flags: every argument after it is text, even one that starts with `--`
(`plan answer --plan search-v2 -- q1 "--plan=x copy them"`).

**Which plan** a command acts on:
1. `--plan <topic>` in the current repo;
2. else the session's claim (`plan use`), if it points to an active plan of this repo;
3. else the repo's only live plan (`status` is not `done`, so `finished` counts);
4. else exit 3 with the candidates listed.

A session that has no live claim also claims the plan it acted on with a command that changes it
(`start`, `done`, `undo`, `fail`, `ask`, `answer`, `next`, `note`, `finish`, `reopen`), so a chat that works on a plan
keeps it. A live claim is never taken away this way, not even with `--plan` on another plan.
Read-only commands claim nothing. When a session's claim moves from one live plan to another
(`new`, `use`), the plan it left gets a `release` event (`moved to <repoDir>/<topic>`); `use --clear`
logs `claim cleared`.

| Command | Does | Event |
|---|---|---|
| `new <topic> --title "<t>" [--goal "<g>"]` | creates the plan skeleton (and `.repo`), claims it for the session, prints the `plan.md` path | create |
| `list [--all] [--json]` | plans of this repo (`--all`: every repo, archived too) | |
| `show [--json]` | status overview; `--json` = the detail shape of §5 | |
| `path` | prints the absolute `plan.md` path (for hand edits) | |
| `validate [file]` | parses the plan (or a file) and prints errors and warnings | |
| `context` | SessionStart hook mode, below | |
| `use <topic>` / `use --clear` | the session claims a plan of this repo / drops its claim | release on the plan left |
| `start <T> [--force]` | → doing. Refused if done or blocked by an open question. Also refused, naming the chat, when the step is already doing and the session of its last `start` is another one that tmux still has; `--force` takes it over. The same session, a session that is gone, and a caller or a start without a session are allowed | start |
| `done <T> [--gate "<text>"]` | → done, gate `✓ <text>` (no `--gate` clears the gate). Refused if blocked. The last open task adds ` · plan finished. The user decides in the dashboard whether to archive it; archive only when the user says so.` to the output | done (+ phase, finish) |
| `undo <T>` | → open (`[ ]`, gate gone; `[?]` when an open question still blocks it). On a finished plan also → active. Already open or blocked: exit 0, `already open`, nothing written | undo (+ reopen) |
| `fail <T> --gate "<text>"` | → failed, gate `✗ <text>` | fail |
| `ask "<question>" [--blocks T5,T6] [--detail "<text>"]` | adds the next `qN` to Waiting on you; named tasks → blocked (done tasks refused) | ask |
| `answer <qN> "<answer>"` | removes the question; tasks it blocked go back to todo unless another question still blocks them | answer |
| `next "<text>"` | replaces the `## Next` text (`""` empties it) | |
| `note "<text>" [--task T]` | logs a note only, and prints the open tasks: a note changes no status | note |
| `finish` | active → finished, also with open tasks, and prints `<topic> · plan finished. The user decides in the dashboard whether to archive it; archive only when the user says so.` Already finished: exit 0, `already finished`, nothing written | finish |
| `reopen` | finished → active, for steps added by hand. Every step done: exit 1. Not finished: exit 0, `already open`, nothing written | reopen |
| `keep [--days N]` | sets `keep_until` N days ahead (default 7, 1–365), prints `<topic> kept until <ISO>` | keep |
| `archive [--outcome done\|partial\|dropped\|superseded] [--by <topic>]` | archives the plan, active or finished, and clears its claims (see §3). Prints `archived <topic> -> <repoDir>/_archive/<folder>` | archive |
| `restore <folder>` | brings an archived plan of this repo back (see §3). Topic taken: exit 1, `plan <topic> already exists for <repo>` | restore |
| `import <dir> [--topic <name>]` | copies a legacy `docs/<topic>/` (PLAN.md + PROGRESS.md) into the store, below | create |
| `help` | usage | |

- Every mutation takes `<dir>/.lock` (exclusive create, waits up to 3 s, a lock older than 15 s is
  stale), re-reads and validates `plan.md`, applies the change, writes `plan.md` atomically (temp
  file + fsync + rename), then appends the events.
- **Finish and reopen** happen inside the lock of the command that causes them:
  - `done` leaving every task done on an `active` plan → `finished`, event `finish` with text
    `all tasks done`. `plan finish` writes the text `marked finished`.
  - `reopen`, `start`, `fail`, `ask --blocks`, `undo`, or a `done` that leaves a task open, on a `finished` plan →
    `active`, event `reopen`. A task added by hand does not reopen the plan; `reopen` or its `start` does.
    `ask` without `--blocks`, `answer`, `next` and `note` leave the status alone.
- **Archiving is never automatic.** A finished plan waits for the user's decision in the
  dashboard: the output of `plan done` and `plan finish` says so, and so does `plan context`. An
  agent archives only when the user says so.
- Output: one short line on success (`T6 doing · Query endpoint`), errors on stderr as
  `plan: <message>`. `--json` output is the API shape.
- **Exit codes**: `0` ok · `1` refused (bad state change, unknown task or question, plan has
  validation errors, plan exists, lock busy) · `2` usage (unknown command or flag, missing
  argument, bad id, topic or folder) · `3` no plan (not in a repo, no active plan, several and none
  picked, `--plan` not found, no such archived folder).
- **import**: title = first `# ` heading of PLAN.md (else the topic); each `##`-section of
  PROGRESS.md with checkboxes becomes a phase (a `Phase N — ` prefix is stripped); top-level
  checkboxes become tasks, `[x]` → done, others → todo; a leading `T3` keeps its id when unique,
  others get the next free `T<n>`; a trailing `(Opus)`-style model becomes the model field;
  indented checkboxes go into the task card. `## Next` = the first open task. PLAN.md and
  PROGRESS.md are copied as `legacy-PLAN.md` / `legacy-PROGRESS.md`. The repo is never written to.

### `plan context` (SessionStart hook)

Installed (only when `plans` is on) as a SessionStart command hook. It reads the hook input JSON on
stdin — `session_id`, `transcript_path`, `cwd`, `hook_event_name: "SessionStart"`, `source`
(`startup`, `resume`, `clear`, `compact`, `fork`) — and resolves the plan from `cwd` and the tmux
session. Only a claim or `--plan` picks a plan here; the repo's only live plan is not enough. Claude Code adds a SessionStart hook's plain stdout (exit 0) to the
agent's context; it caps it at 10,000 characters, our budget is ≈ 400 tokens (≤ 1,600 chars).

- No claim and no unfinished live plan for the repo, `plans` off, or any error: **prints nothing**,
  exit 0. It never fails the session start. With no claim, finished plans are never offered.
- A claimed plan whose statuses may be behind (a task `doing` with no event about it for a day, or three notes since the last
  status change) gets a line that says so and asks to compare the open tasks with the work first.
- `cwd` not inside a git repo (e.g. a folder of projects): the unfinished live plans whose `repo` is
  that folder or below it, most recently changed first, max 5; nothing when there are none:

```
Not a git repository. Active plans in repos under /home/u/dev:
demo-app/search-v2 "Search v2" 4/10, now T6 (/home/u/dev/demo-app)
Continue one by working in its repo, or pass --repo <path> to the plan CLI.
```
- No claim and one unfinished live plan:

```
Open plan in this repo, not picked by this session: search-v2 "Search v2" 4/10. If the user wants to continue it: plan use search-v2. Do not work on it otherwise.
```
- The claimed plan (or `--plan`), facts, no instructions in imperative system style:

```
Plan search-v2 "Search v2" (demo-app): 4/10 tasks done, phase 2/3 API. File: /home/u/.beast/plans/demo-app/search-v2/plan.md
Status changes go through the plan CLI: plan start|done|fail|ask|answer|next|note (plan help).
Now: T6 Query endpoint (Sonnet), doing since 10:34 UTC.
Failed: T5 Contract tests, gate ✗ lint · 2 errors.
Waiting on the user: q1 Re-index the legacy synonym lists, or only copy them? (blocks T9)
Answered: q2 "Keep the old /search route during the rollout?" → Yes, until the app ships v4.
Next: T6 Query endpoint: finish cursor pagination (`after` param), then run the gate. …
Then: T7 Rate limits (Sonnet), T8 Feature flag (Haiku).
```

  A finished plan gains the line `This plan is finished. The user decides in the dashboard whether
  to archive it; archive only when the user says so.` after the second line.
  Lines without content are left out; `Next:` is clipped to 600 chars, `Then:` lists up to 3 todo
  tasks after `now`. `Answered:` lists up to 3 `answer` events newer than the plan's last `start`
  event, oldest first, as `qN "<question, clipped to 80>" → <answer, clipped to 160>`, joined
  with `; `.
- Several unfinished live plans and no claim: one line per plan (`search-v2 4/10, now T6`, max 5) plus
  `Pick one with: plan use <topic>`.

### `plan check` (PostToolUse hook)

`bin/plan-check.sh` runs after every Bash call while Plans is on, and starts `plan check` only when the call mentions a
git commit or push. For a session that claimed a plan with open tasks it prints one line of `additionalContext` that
lists them. It never blocks, says nothing to subagents, and prints nothing on any error.

## 5. Server API

Plans are read from the store (`BEAST_PLANS_DIR`, default `~/.beast/plans`).

- `GET /api/plans` (also `?v=2`) — `{ plans: [PlanSummary], requests: [PlanRequest] }`.
  Live plans plus plans archived in the last 14 days (`&archived=1`: all).
- `GET /api/plan/<repoDir>/<topic>` and `GET /api/plan/<repoDir>/_archive/<folder>` — `PlanDetail`,
  `404 {error:"no such plan"}`.

`PlanSummary` = `summarize()` in `lib/planfile.js` plus server fields:

```js
{ id: 'demo-app/search-v2', repoDir: 'demo-app', projectId: 'demo-app' /* project whose path is repo, or null */,
  sessions: ['claude-search'] /* tmux sessions that claimed this plan */,
  offered: ['claude-other'] /* sessions in this repo with no claim, when this is its only unfinished live plan */,
  mtime: 1762166460000 /* plan.md, ms */,
  topic, title, repo, status: 'active', created, archived: null,
  outcome: null /* archived: the frontmatter outcome, else done/partial by task count */,
  supersededBy: null, keepUntil: null, updated,
  done: 4, total: 10, pct: 40, complete: false,
  finished: false /* status finished, or active with every task done */,
  finishedAt: null /* status finished: last finish event; else, when finished: latest task finish; else null */,
  phase: { n: 2, of: 3, name: 'API', done: 1, total: 4 },
  now: { id: 'T6', title, status: 'doing', model: 'Sonnet', gate: null, since: '<ISO>' },   // first doing, else first failed
  next: { id: 'T7', title, status: 'todo', model: 'Sonnet', gate: null },                  // first todo
  nextNote: '<## Next, max 300 chars>',
  waiting: [{ id: 'q1', q: '…?', blocks: ['T9'], asked: '<ISO>' }],
  lastGate: { ok: false, text: 'lint · 2 errors', task: 'T5', at: '<ISO>' },
  errors: 0,
  stuck: [{ id: 'T3', since: '<ISO>' }] /* doing, no event about it for a day */,
  loose: { reason: 'waiting', since: '<ISO>' } /* or null, below */ }
```

`PlanRequest`, one per finished plan that waits for the archive decision (finished, live, not kept):

```js
{ kind: 'plan-finished', id: 'demo-docs/release-notes', topic, title, repoDir, projectId, done, total,
  since: '<ISO finishedAt>' }
```

`loose` in the summaries and detail is computed with the live claimers: `claimers` are the sessions
whose claim names the plan, `live` the sessions the dashboard lists, `newest` the newest `created`
of the repo's other live plans.

**Loose ends**: `summarize(doc, events, { now, claimers, live, newest })` says why a live plan
needs a look. `claimers` = sessions that claim it, `live` = tmux sessions that exist (`null`: all
claimers count as alive), `newest` = `created` of the newest other plan of the repo. Activity is the
last event that is not `release` or `keep` (else `created`). The first rule that holds wins:

| `reason` | When | `since` |
|---|---|---|
| `finished` | the plan is finished and waits for the archive decision | `finishedAt` |
| `waiting` | a question has waited `waitingDays` | the oldest `asked` |
| `idle` | a live session claims it, no activity for `quietDays` | activity |
| `stuck` | a live session claims it and a task is `doing` with no event about it for `stuckDays` (a live claimer otherwise means no loose end) | the oldest such event |
| `gone` | every session that claims it is gone | activity |
| `released` | the last claim event is a `release` after the last activity | the release |
| `nearly` | at most `nearlyOpen` tasks open, at least `nearlyPct` % done, no activity for `quietDays` | activity |
| `replaced` | a newer plan of the repo exists and no activity for `replacedDays` | activity |
| `quiet` | no activity for `quietDays` | activity |

`loose` is `null` for an archived plan, before `keep_until`, and when no rule holds. The thresholds
are `LOOSE` in `lib/planfile.js`: `waitingDays` 1, `stuckDays` 1, `quietDays` 3, `replacedDays` 7, `nearlyOpen` 2,
`nearlyPct` 85, `keepDays` 7 (the `plan keep` default). Examples: `test/fixtures/plans/loose/`.

**Claim cleanup** (`lib/planfile.js`, for the server when a session is deleted or archived):
`readClaims(root)` → `[{ session, repoDir, topic, at }]`; `takeClaim(root, session, repoDir, topic)`
and `releaseClaim(root, session, text)` log `release` on the live plan left and return its id or
`null`; `clearClaimsOn(root, repoDir, topic)` removes every claim on a plan and returns the sessions;
`pruneClaims(root, { live })` removes claims on plans that are no longer live (`dropped`) and claims
of sessions not in `live`, with a `session gone` release (`released`), and returns `{ dropped, released }`.

`PlanDetail` = `detail()` plus the same server fields: the summary, with `nextNote` in full and

```js
{ preamble: '…',
  phases: [{ n, name, intro, done, total,
    tasks: [{ id, title, status, model, gate: { ok, text } | null, body, by: ['q1'], started, finished }] }],
  waiting: [{ id, q, detail, blocks, asked }],
  sections: [{ heading: 'Decisions', text: '…' }],
  timeline: [/* last 200 events, oldest first */],
  errors: [{ line, msg }] }
```

The task in `now` may carry `steps: [{ c, s }]` — the mapped session's latest TodoWrite list
(`c` = text, `s` = `pending` | `in_progress` | `completed`), added by the server (phase 3).

- **Answering in the dashboard** — when the plan's live session is a chat, an answer does not go
  out on its own: it joins the stack above that chat's message box, like an Ask Claude quote, and one
  Send delivers them all with the instruction to record each with `plan answer`. A terminal session
  gets one message per answer. With no live session the answer is saved through the endpoint below.

- `POST /api/plan-answer` `{ id, q, text }` — answers an open question of a live plan, the same
  as `plan answer` (the dashboard's Save to plan, used when no live session runs the plan). It runs
  this checkout's `bin/plan` (`answer --repo <repo> --plan <topic> -- <q> <text>`) with no shell,
  cwd = the store root, `TMUX`/`TMUX_PANE` removed, 10 s timeout, one at a time. Checks first:
  unknown `id` → `404 no such plan`; archived → `400`; no `.repo` marker → `409`; `q` not like
  `q1` → `409`; `text` not a string, empty or over 2,000 chars after trimming, or with control
  characters → `400`; `q` not an open question → `409 no open question qN`. Then the exit code
  decides: `0` → `200 { ok: true, id }`, `1` → `409`, `2` → `400`, `3` → `404`, no start or timeout
  → `500`; the error is the first line of stderr without `plan: `, max 300 chars. It is an `/api`
  POST, so the Host, same-origin and `Sec-Fetch-Site` guards apply.
- `POST /api/plan-finish` `{ id }` — `plan finish` on a live plan: `200 { ok: true, id }` with the
  same id, also when it was already finished.
- `POST /api/plan-archive` `{ id, outcome?, by? }` — `plan archive` on a live plan: `200 { ok: true, id }`
  with the new id `<repoDir>/_archive/<folder>`. Without `outcome` it is set by task count. The panel's
  Done sends `outcome: 'done'`, Drop `outcome: 'dropped'`; `by` (a plan topic) goes with
  `superseded`. An outcome the tasks contradict (`done` with open tasks) → `409`, an unknown
  outcome or `by` → `400`. Undo is `plan-restore` with the returned id.
- `POST /api/plan-keep` `{ id, days? }` — `plan keep` on a live plan (`days` a whole number from 1 to
  365, default `keepDays`): `200 { ok: true, id }`. Until `keepUntil` the plan is no loose end and no
  request. There is no undo; keeping again moves the date.
- `POST /api/plan-continue` `{ id, account? }` — starts a new chat in the plan's repo (the
  `chat-new` code path) whose first message tells Claude to run `plan use <topic>` and
  `plan context` and carry on: `200 { ok: true, id, session }`. Archived plan → `400`; a refused chat
  start (bot folder, folder outside the dev folder) → its status and error.
- `POST /api/plan-restore` `{ id }` — `plan restore` on an archived plan:
  `200 { ok: true, id }` with the new id `<repoDir>/<topic>`; topic taken → `409`.
- `POST /api/plan-step` `{ id, task, done }` — the tick box of a step: `plan done` (`done: true`) or
  `plan undo` (`done: false`) on a live plan, `200 { ok: true, id }` with the same id. `task` not a
  task of that plan → `409 no task T`; `done` not a boolean → `400`. Ticking a task that is already
  done answers `200` and writes nothing, so its gate stays. A blocked task refuses with `409`.
- `POST /api/plan-complete` `{ id }` — the Complete press: `plan finish`, then `plan archive`, one
  after the other in one queue slot. `200 { ok: true, id }` with the new archived id. If archive fails
  after finish the plan stays finished and the error comes back.

  These run `bin/plan` the way `plan-answer` does, in the same queue, with the same exit code
  mapping and guards. Unknown or malformed `id` → `404 no such plan`; an archived id for finish,
  archive, step or complete, or a live id for restore → `400`; no `.repo` marker → `409`. Errors are
  `{ ok: false, error }`. Agents use the CLI; the dashboard presses `plan-step`, `plan-complete`,
  `plan-archive`, `plan-restore`, `plan-keep`, `plan-answer` and `plan-continue`.

**No auto-archive**: no timer archives anything. A plan is archived only when the user presses
Archive or says so. A plan with `status: active` and every task done stays as it is; `summarize`
reports it as `finished`.

**Plan finished**: when the server first sees a live plan that is finished and not yet asked about
(its last task was just ticked, or it was already finished when the server started), it sends one push
(`kind: 'plan'`, `plan: <id>`, tag `plan-<id>`, opening `/?view=home&plan=<id>`) asking whether to
archive it, and the plan stays in `requests` until the user completes it (`plan-complete`) or keeps it
open (`plan-keep`). The push follows the notification settings and quiet hours; while they hold it
back the plan stays unasked. The asked mark is kept in the dashboard's state (`plan-asked.json`)
for as long as the plan stays finished: reopening it with an open task, archiving it or restoring it
resets it, so the next finish asks again and one finish never asks twice.

**Run to the end**: `POST /api/plan-auto` `{ session, topic, on }` turns it on (`on: true`) for a live
chat and the plan it claims (`404` for no live chat or no such plan of that chat) and queues `/clear` and
the continue message, or turns it off. It is kept per chat in the dashboard's state (`plan-auto.json`) and
pushed with the rest as `claude.planAuto`. The continue message tells Claude not to stop and not to ask: it
answers every question itself, logs it with `plan note` or `plan answer`, and ends the last task with what
it did, what is left and every question it decided. Production, secrets, deleting data and messages to
other people are prepared, not run. Every 5 seconds the server looks at each such chat:

- Claude works, waits for background work or has something queued, or you pressed Stop: it waits. After a
  Stop it goes on once a message from you has been answered.
- The chat rests and its plan events since your last message and the last round have a `done` or a `fail`
  (with the clear preference *after each phase*: a `phase`; with *never*: nothing): `/clear` and the
  continue message.
- The chat rests without that: after 30 seconds the continue message alone, in the same context.
- A question card is sent back for Claude to decide. A permission card waits 10 minutes for you, then it is
  declined and the step is left for you.
- Five rounds in a row without a `done`, with a longer pause before each: it stops and the line under the
  chat says it is stuck. **Try again** starts it again.
- A finished or archived plan or a closed chat turns it off; so do the switch and **Turn off** under the chat
  (`on: false`). A queued `/clear` and continue message of the run are dropped. While Claude works it also gets a
  message to finish the step it is on and stop; until the chat rests the entry stays with `stopping: true`, no card is
  answered for you, and turning it on again starts a new run. `told: false` in the answer: the message did not get
  through, so Claude stops at the end of the turn.

While it goes on by itself, the end of a round, a question it answers for you and an error it retries send no push.
One comes when the plan is finished, when it is stuck, and when Claude needs a permission, a secret or a login.

**Claims**: archiving removes every claim on the plan (`plan archive`). A claim whose session no
longer exists in the dashboard (deleted chat, `Stop`, forgotten session) is released with a
`session gone` event, right when the session is deleted and every minute.

With `BD_TEST=1` all these endpoints answer `403 test copy has no plan store` unless `BEAST_PLANS_DIR`
is set and is not the user's real store (`~/.beast/plans` or below it), so a test copy can never
change real plans.

**Session ↔ plan**: for a tmux session, its cwd is resolved to a repo as in §3; the plan is its
claim (`.claims/<name>.json`) if that names a live plan of the same repo, else none. The repo's only
plan is not mapped to a session that did not pick it; it is only offered (`offered` above). `/clear`
keeps the tmux session and so the claim.

The switch **Run to the end** is at the bottom of the plan panel, on an open plan of the chat that works on it, and the
chat itself never asks. While it runs, a line under the chat says so and can turn it off. **Clear and continue** in the
⋯ menu does one round. **Update plan** on a finished plan and **Edit plan…** in the ⋯ menu put the plan in the message
box; what you write goes out with a line that tells Claude how to change the plan and, if it was finished, to run
`plan reopen`. Settings → How Claude works → *Clear the context* sets when a round ends. The same page has *Ask before
a large request whether to make a plan*, which switches the question a chat asks before it starts large work (only
while Plans is on).

In the dashboard the **Plan** button of a chat opens the plan panel. It shows only the plan of that chat, never another
chat's plan or an archived one; a chat with no plan sees *No plan in this chat* and **New plan**. The ⋯ menu of the
session's own plan has `Leave this plan`, which asks Claude to run `plan use --clear`; it is how a chat kept by `/clear`
gets rid of an old plan. It needs a live session. On a phone the panel opens from the session Options menu:
`Plan · {topic} {done}/{total}` with a plan. Without one the menu has `Plans`, which opens the Plans dialog.

**Plans** is a dialog (a full-height sheet on a phone), opened by the button in the panel header. From a chat it shows
the plans of that chat's organization, and the button carries the number of those that need you. A switch at the top,
the organization or **All**, applies to both tabs. A chat outside any project, the Home tile and a `?plan=` link to a
plan of another organization show all of them. The **Open** tab lists each plan once, as a compact row with its name, project and
steps done, under two counted titles. *Needs you* holds, in this order, the plans with an open question (**Answer**
unfolds the field in the row, one at a time), the finished ones (**Complete** / **Keep open**) and the abandoned ones
with a short reason (**Continue** / **Drop** / **Keep**; a nearly done one offers **Archive** instead of **Drop**). *In
progress* holds the rest. In both, the plans of the current chat's project come first. The plan of this chat is
tagged *this chat*, and a click on it closes the dialog and shows the panel. Any other row opens that plan inside the
dialog, with a back button to the list. The **Archived** tab lists the archived plans, newest first, with a filter by
name, title or project; one opens read only, with **Restore this plan**. Esc and the Back button go one level: the
unfolded answer field or the plan, then the list, then the closed dialog. The Home tile for plans to close and a
`?plan=` link open the same dialog.

**Complete** on a finished plan asks nothing. The panel then shows *Completed · archived* with **Undo** until it is
closed or the chat gets another plan, the card in the chat goes away, and from Plans the row leaves the list. With the
panel closed, or from Plans, a toast offers **Undo** for 8 seconds. Undo restores the plan; archiving removed its claims, so no chat holds it until one picks it
again. **Complete anyway**, with steps still open, asks first, and so does **Drop**.
**Live updates**: the server watches the store (`fs.watch`, recursive) and broadcasts on the
existing `/api/events` stream, debounced ~300 ms per plan:

```
event: plan
data: {"id":"demo-app/search-v2","mtime":1762166460000,"removed":false}
```

Clients refetch `GET /api/plan/<id>` (and the summary). An archive sends `removed: true` for the
old id and an event for the new one; a restore does the same in the other direction.
