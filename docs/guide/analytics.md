# Analytics

The AI health card in Mission Control answers one question: is the AI setup working well this week, and if
not, where does it go wrong. It shows eight numbers (KPIs) with a trend and a status, and alarms for
broken configuration. Alarms are absent while everything is fine.

This page is the contract the scanner, the KPI and alarm rules, the two state logs, the server
routes and the panel share. Constants (thresholds, windows, alarm texts):
[`lib/analytics.js`](../../lib/analytics.js). Test data with the frozen expected output:
[`test/fixtures/analytics/`](../../test/fixtures/analytics/).

- Everything is computed on the server. The browser only formats.
- The scanner reads **main transcripts only**. Subagent transcripts are never opened; subagent cost
  comes from `usage.models()` and the subagent type and model from `agent-*.meta.json`.
- `state/analytics.json` holds counters and ids, never conversation text.
- Settings files are read for hooks and `env` key names only, never values, never `.env*` or
  credentials.
- Paths come from `accounts.configDir()`, `STATE`, `planfile.storeRoot()` and `specialists.root()`,
  so Linux and macOS share the code. No script name or `~/bin` is written into the code.

## 1. Time windows

All days are **local calendar days** (`YYYY-MM-DD`, the same `dayOf` as `lib/usage.js`).

| Name | Days |
|---|---|
| current window | today and the 6 days before it (`WINDOW.days` = 7) |
| previous window | the 7 days before the current window |
| week `k` of the series, `k` = 0…7 | the 7 days ending `7 × (7 − k)` days before today; week 7 is the current window, week 6 the previous |

A KPI's `value` is its formula over the current window, `prev` over the previous window, and
`series` the 8 weekly values, oldest first (`series[7] = value`, `series[6] = prev`). Rolling
windows (`last 24 h`, `7 × 24 h`) are named as such where an alarm uses them.

Rounding: `Math.round(x × 10^d) / 10^d` with `d` = the KPI's `decimals` (K1: 2, K8: 0, all others:
1). Status is decided on the rounded value.

## 2. `state/analytics.json`

The scanner's cache. Written by the server only, atomically (`writeJsonAtomic`).

```json
{
  "v": 1,
  "backfilled": true,
  "scannedAt": 1797422400000,
  "files": {
    "/home/user/.claude/projects/-home-user-work-demo/a1000001-0000-4000-8000-000000000001.jsonl": {
      "size": 48211, "mtime": 1797421800000, "offset": 48211, "account": "main",
      "sessionId": "a1000001-0000-4000-8000-000000000001",
      "lastReq": "req_a1000030", "lastReqTs": 1797414900000, "rejected": false
    },
    "/home/user/.claude/projects/-home-user-work-demo/a1000001-0000-4000-8000-000000000001/subagents/agent-a0000001.meta.json": {
      "counted": true
    }
  },
  "days": {
    "2026-12-16": {
      "main": {
        "prompts": 9, "interrupts": 1, "rejections": 0, "toolUses": 90, "blocks": 3,
        "guards": { "write-guard": 3 }, "autoCompacts": 1,
        "cw": 9000, "coldCw": 0, "coldUsd": 0, "colds": 0,
        "sessions": { "a1000001-0000-4000-8000-000000000001": 1 },
        "agents": {}
      }
    }
  },
  "sessions": {
    "a1000001-0000-4000-8000-000000000001": {
      "account": "main", "cwd": "/home/user/work/demo", "first": 1797242400000, "last": 1797414900000,
      "startTokens": 42006, "prompts": 29, "interrupts": 1, "rejections": 0, "toolUses": 290,
      "blocks": 3, "guards": { "write-guard": 3 }, "autoCompacts": 3, "cw": 56000, "coldCw": 0,
      "recentBlocks": [[1797411660000, "write-guard"], [1797411660000, "write-guard"], [1797411720000, "write-guard"]],
      "recentErrors": []
    }
  },
  "subs": {
    "2026-12-15": { "opusSubUsd": 5, "subUsd": 14, "totalUsd": 40 }
  }
}
```

| Key | Type | |
|---|---|---|
| `v` | `1` | another value: the cache is dropped and rebuilt |
| `backfilled` | boolean | `true` once the first 28-day backfill finished; until then the API answers `ready: false` |
| `scannedAt` | ms or `null` | end of the last scan |
| `files[path]` | object | one per main transcript, keyed by absolute path |
| `files[path].size`, `.mtime` | number | as of the last scan; a file whose `mtime` and `size` did not change is skipped |
| `files[path].offset` | number | bytes consumed; a file shorter than `offset` was rewritten and is read again from 0 (its old counters stay) |
| `files[path].account` | account id | from the config dir the file was found under |
| `files[path].sessionId` | string | the file name without `.jsonl` |
| `files[path].lastReq` | string or `null` | dedupe key of the last request seen (section 4) |
| `files[path].lastReqTs` | ms or `null` | time of the last request that reached the API (cold resume, section 4) |
| `files[path].rejected` | boolean | the last `user` line was a user-rejected tool result (section 4) |
| `files[metaPath]` | `{ counted: true }` | an `agent-*.meta.json` already counted into `days[…].agents` |
| `days[day][account]` | counters | one bucket per local day and account, table below |
| `sessions[sessionId]` | counters | lifetime counters of one main transcript, table below |
| `subs[day]` | `{ opusSubUsd, subUsd, totalUsd }` | K7 inputs per day (section 6) |

Day bucket counters (every key present, `0` or `{}` when nothing happened):

| Key | Type | Counted from (section 4) |
|---|---|---|
| `prompts` | number | prompt lines |
| `interrupts` | number | interrupt lines, minus the one that follows a user rejection |
| `rejections` | number | user-rejected tool results |
| `toolUses` | number | `tool_use` blocks |
| `blocks` | number | guard blocks |
| `guards` | `{ [guard]: number }` | guard blocks by guard name |
| `autoCompacts` | number | auto compact boundaries |
| `cw` | number | cache-write tokens of requests |
| `coldCw` | number | cache-write tokens of cold resumes |
| `coldUsd` | number | price of those tokens, unrounded |
| `colds` | number | cold resumes |
| `sessions` | `{ [sessionId]: number }` | every session with a request or an auto compact that day → its auto compacts that day |
| `agents` | `{ ["<agentType>\|<family>"]: number }` | subagents started that day, by type and model family |

Session record:

| Key | Type | |
|---|---|---|
| `account`, `cwd` | string | `cwd` from the first line that has one; used only as a label |
| `first`, `last` | ms or `null` | first and last request that reached the API |
| `startTokens` | number or `null` | `input + cache_read + cache_creation` tokens of the first request |
| `prompts`, `interrupts`, `rejections`, `toolUses`, `blocks`, `guards`, `autoCompacts`, `cw`, `coldCw` | as in the day bucket | lifetime of the file |
| `recentBlocks` | `[[ms, guard], …]` | guard blocks of the last 48 h (`KEEP.recentMs`), pruned whenever the session is written |
| `recentErrors` | `[ms, …]` | `api_error` lines of the last 48 h, pruned the same way |

Readers always filter `recentBlocks` and `recentErrors` by time themselves; pruning is only for size.

Scanning (`SCAN`):

- The first run reads every main transcript with `mtime` in the last 28 days from offset 0, in the
  background, 8 files at a time, then sets `backfilled: true`. Later runs every 5 minutes read only
  files whose `mtime` or `size` changed.
- Main transcripts are `<configDir>/projects/<project>/<sessionId>.jsonl`. Nothing under
  `<sessionId>/subagents/` is read as a transcript.
- Retention: day buckets 84 days (`KEEP.days`); a session is dropped together with its `files`
  entries only when its `last` and the `mtime` of every one of its main transcripts (as stored in
  `files`) are older than 28 days (`KEEP.sessionDays`), so a dropped file is never seen as new
  again. `subs` follows `days`.
- Bot (specialist) chats are main transcripts like any other and are counted.

Subagent types (A11): when a main transcript is scanned, its `<sessionId>/subagents/agent-*.meta.json`
files without a `files` entry are read once. `agentType` and `model` (an alias like `sonnet` or a
model id) come from the meta file; the start time is the `timestamp` of the first line of the
matching `agent-*.jsonl` (only that line is read). The agent is counted in
`days[startDay][account].agents["<agentType>|<family(model)>"]`. A meta file without `model` is
marked counted and skipped.

## 3. Logs

Two append-only JSON-lines files in `state/`, one object per line.

### `state/limits-log.jsonl`

Written by `lib/limits.js` after a successful poll, one row per account, **only when the row would
differ** from that account's last row (ignoring `at`).

```json
{"at":1797421500000,"account":"main","s":12,"w":70,"sr":1797429600000,"wr":1797768000000,"x":[{"n":"Opus","p":40,"r":1797768000000}]}
```

| Key | Type | |
|---|---|---|
| `at` | ms | poll time (`fetchedAt`) |
| `account` | account id | |
| `s`, `w` | number or `null` | `session.pct`, `weekly.pct` |
| `sr`, `wr` | ms or `null` | `session.resetsAt`, `weekly.resetsAt` |
| `x` | `[{ n, p, r }]` | scoped windows: `name`, `pct`, `resetsAt`; `[]` when none |

### `state/session-log.jsonl`

Written from `claude.onChange` whenever a chat's state differs from the previous record's state.

```json
{"at":1797160200000,"tmux":"claude-demo","account":"main","sessionId":"a1000001-0000-4000-8000-000000000001","from":"working","to":"limit"}
```

| Key | Type | |
|---|---|---|
| `at` | ms | time of the change |
| `tmux` | tmux session name | |
| `account` | account id or `null` | |
| `sessionId` | string or `null` | Claude session id at that moment |
| `from` | state or `null` | `null` the first time a chat is seen |
| `to` | state | one of `claude.STATES` |

Retention (`LOGS`): rows older than 90 days are dropped. `limits-log.jsonl` is rewritten when it
passes 2 MB, `session-log.jsonl` when it passes 5 MB; the rewrite keeps the last 90 days and, if that
is still above the cap, only the newest rows that fit in half of it. Rewrites are atomic
(temp file + rename). Both files are part of the nightly `state/` backup.

## 4. Reading a transcript

Lines are read in file order. A line is parsed only if its text contains one of `PREFILTER`
(`"type":"assistant"`, `"type":"user"`, `"type":"system"`); everything else (`api-request-blob`,
`mode`, `queue-operation`, …) is skipped unparsed. After `JSON.parse` the line's own `type` decides;
lines with `isSidechain: true` are skipped. A line that does not parse is skipped (a half-written
last line is re-read on the next scan, as in `lib/usage.js`). The day of every count is `dayOf` of
the line's `timestamp`.

**Requests** (`assistant` lines with `message.usage`). The dedupe key is `requestId`, else
`message.id`. A line whose key equals the file's `lastReq` is the same request streamed in parts: its
usage is not counted again. Otherwise `lastReq` = key, and the request counts if it **reached the
API**: model is not `<synthetic>` and at least one of the four token counts is non-zero. For such a
request:

- `cw += cache_creation_input_tokens`; the session joins `days[day][account].sessions`.
- **Cold resume** when `lastReqTs` is set, `timestamp − lastReqTs ≥ 60 min` (`COLD.gapMs`) and
  `cache_creation_input_tokens ≥ 20000` (`COLD.cacheWrite`): `colds += 1`, `coldCw += cw`,
  `coldUsd += (cw5 × price.cw5 + cw1 × price.cw1) / 1e6` with `price` from `lib/usage.js` and
  `cw5`/`cw1` split as in `costOf`. The first request of a file is never cold.
- The first request of the file sets `sessions[id].first` and
  `startTokens = input_tokens + cache_read_input_tokens + cache_creation_input_tokens`.
- `lastReqTs` = its timestamp, `sessions[id].last` likewise.

**Tool calls**: every `tool_use` block in `message.content` of every `assistant` line counts once in
`toolUses`, including lines that repeat a `requestId` (each streamed line carries different blocks).

**User lines**, in this order:

1. **Tool result line**: `message.content` is an array with at least one `tool_result` block.
   - `toolDenialKind === "user-rejected"` on the line: `rejections += 1` (once per line) and the
     file's `rejected` flag is set.
   - Every `tool_result` block with `is_error: true` whose text matches `GUARD_BLOCK`
     (`^PreToolUse:<Tool> hook error: [<command>]`) is a **guard block**: `blocks += 1`,
     `guards[name] += 1`, and `[ms, name]` goes to `recentBlocks`. The block's text is its
     `content` string, or the `text` of the first `text` block when `content` is an array.
     `<tool_use_error>Blocked: …` and other errors are not guard blocks.
   - Guard name: the last whitespace-separated token inside the brackets, surrounding quotes removed,
     basename, extension removed (`/\.[A-Za-z0-9]+$/`): `[bash "/home/user/hooks/push-guard.sh"]` →
     `push-guard`. An empty result is `unknown`.
2. **Interrupt**: the content (a string, or the first `text` block of an array) starts with
   `[Request interrupted by user` (`INTERRUPT_PREFIX`). `interrupts += 1`, except when the file's
   `rejected` flag is set: Claude Code writes `[Request interrupted by user for tool use]` right after
   every rejection, and that pair is one interruption.
3. **Prompt**: not `isMeta`, not `isCompactSummary`, and `turnOrigin` is `human` or `sdk`
   (`PROMPT_ORIGINS`). `prompts += 1`. Command echoes (`<command-name>`, no `turnOrigin`), task
   notifications (`turnOrigin: task_notification`) and peer or system messages are not prompts.

Every `user` line clears the `rejected` flag except a user-rejected tool result line, which sets it.

**System lines**:

- `subtype: compact_boundary` with `compactMetadata.trigger === "auto"`: `autoCompacts += 1` in the
  day bucket, in `days[day][account].sessions[id]` and in the session. Manual compacts are ignored.
- `subtype: api_error`: the timestamp goes to `recentErrors`.

## 5. Plan events

Plan events are read from every `events.jsonl` under `planfile.storeRoot()`, including
`<repo>/_archive/*/`, on every refresh (they are small and are not cached). Each file is replayed
in order with a `done` flag per task id; events without `task` (including `reopen`, which is
plan-level and always comes together with a task event) are ignored.

| Event | Flag before | Counts |
|---|---|---|
| `done` | not done | **finished** at its `ts`; flag set |
| `done` | done | nothing (a repeated `plan done`) |
| `undo` | done | **undone** and **reverted**; flag cleared |
| `undo` | not done | nothing (an undo of `start`) |
| `fail` | not done | **failed** |
| `fail` | done | **failed** and **reverted**; flag cleared |

A `done` event without a `gate` key counts toward A13, whether or not it is a finish.

## 6. KPIs

All have `unit` and `decimals` from `KPIS`; for all of them lower is better.

| Id | Label | Value | Unit |
|---|---|---|---|
| K1 | Cost per task | `usd / tasks` | `usd` |
| K2 | Rework | `rework / finished × 100` | `pct` |
| K3 | Interrupts | `(interrupts + rejections) / prompts × 100` | `per100` |
| K4 | Guard blocks | `blocks / toolUses × 1000` | `per1000` |
| K5 | 3+ compacts | `over / sessions × 100` | `pct` |
| K6 | Cold cache | `coldCw / cw × 100` | `pct` |
| K7 | Opus subs | `opusSubUsd / totalUsd × 100` | `pct` |
| K8 | Limits | `stalls` | `count` |

A value whose denominator is `0` is `null`. The terms, for any set of days:

- **K1**: `usd` = sum of `usage-history.json` `days[day][account]` over the days and all accounts.
  `finished`, `reverted` from section 5; `tasks = max(0, finished − reverted)`.
  `parts: { usd, finished, reverted, tasks }`. `byAccount[a] = usd(a) / tasks`.
  `baseline` = median of the non-null values among `series[3…6]` (the 4 weeks before the current
  one; mean of the two middle values when even), rounded to 2 decimals, `null` when there is none.
- **K2**: `rework = undone + failed`. `parts: { finished, undone, failed, rework }`. `byAccount: {}`
  (plans have no account).
- **K3**: `parts: { prompts, interrupts, rejections }`.
- **K4**: `parts: { toolUses, blocks, guards }` with `guards` summed over the days.
- **K5**: `sessions` = distinct session ids in the `sessions` maps of the days; a session's auto
  compacts are summed over those days, `over` = sessions with a sum `≥ 3` (`COMPACTS`).
  `parts: { sessions, over, autoCompacts }`.
- **K6**: `parts: { cw, coldCw, coldUsd, colds }`, `coldUsd` rounded to 2 decimals.
- **K7**: sums of `subs[day]` over the days. `parts: { opusSubUsd, subUsd, totalUsd }`.
  `byAccount: {}` (`usage.models()` has no account split). On every refresh the scanner calls
  `usage.models(1)` and stores today's row: `opusSubUsd` = cost of `agents` with `family: opus` and
  `type !== 'reviewer'`, `subUsd = days[0].sub`, `totalUsd = days[0].main + days[0].sub`. A stored row
  is replaced only by one with a `totalUsd` at least as high. The first backfill fills the 7 days
  `usage.js` holds with `models(k)` minus `models(k − 1)` for `k` = 1…7.
- **K8**: from `session-log.jsonl`. A **stall** is a row with `to: limit` and `from !== 'limit'`
  whose `at` falls on one of the days; it lasts until the earliest of the next row of the same
  `tmux`, the reset time of that account's limit window, and now. The reset time comes from the
  latest `limits-log.jsonl` row of that account at or before the stall's `at`: `sr` when `s` ≥ 100,
  else `wr` when `w` ≥ 100, else the soonest of `sr` / `wr` that is after `at`. When none is known,
  the reset does not apply.
  `value` = number of stalls; `parts: { stalls, hours, peaks }` with `hours` = summed stall length in
  hours (1 decimal) and `peaks[account]` = highest `w` in `limits-log.jsonl` rows on those days.
  `byAccount[a]` = stalls of account `a`. A week whose first day starts before the log's first row
  has value `null` (no data yet).

Except for K2 and K7, `byAccount` covers every configured account (`accounts.ids()`), using the KPI's
own formula on that account's buckets (`null` when that account's denominator is 0).

## 7. Status and thresholds

`status` is one of `good`, `watch`, `bad`, `nodata` (`STATUSES`). `THRESHOLDS` holds `{ good, watch }`
per KPI: `x ≤ good` → `good`, `x ≤ watch` → `watch`, else `bad`.

| Id | Compared `x` | good | watch | bad |
|---|---|---|---|---|
| K1 | `(value / baseline − 1) × 100`, change against the baseline | ≤ 15 | ≤ 40 | > 40 |
| K2 | value | ≤ 3 | ≤ 5 | > 5 |
| K3 | value | ≤ 3 | ≤ 5 | > 5 |
| K4 | value | ≤ 3 | ≤ 6 | > 6 |
| K5 | value | ≤ 5 | ≤ 10 | > 10 |
| K6 | value | ≤ 20 | ≤ 35 | > 35 |
| K7 | value | ≤ 15 | ≤ 25 | > 25 |
| K8 | stalls and `hours` | 0 stalls and ≤ 2 h | 1–2 stalls and ≤ 2 h | ≥ 3 stalls or > 2 h (`THRESHOLDS.K8.hours`) |

`nodata` when `value` is `null`, when K1 has no `baseline` (or it is 0), and for K8 while the session
log does not cover the whole current window (its first row is after the window's first midnight;
the panel says "collecting data"). K8 still reports `value` and `parts` then.

## 8. Alarms

An alarm exists only while its rule holds. Each one is
`{ id, level, text, count, since, ref }`; texts come from `ALARMS` with `{placeholders}` filled in.
There is one alarm per distinct text. Order: `bad` before `watch`, then alarm number (A2 before A10),
then `ref.id`, then `text`.

Durations (`{duration}`): under 60 minutes `N min`, under 48 hours `N h`, otherwise `N days`, each
rounded to the nearest whole unit.

| Id | Level | Rule | Text | `count` · `since` · `ref` |
|---|---|---|---|---|
| A1 | bad | A hook command in an account's `settings.json` points at a file that is missing or not runnable | `Hook script missing on {account}: {event} → {path}` | 1 · `null` · `account` |
| A2 | watch | An account lacks a hook or `env` key that every other account has | `{account} is missing {key} that the other accounts have` | 1 · `null` · `account` |
| A3 | watch | One guard blocked ≥ 10 calls in the last 24 h, or ≥ 3 in one session in the last 24 h | `{guard} blocked {n} calls this week ({prev} last week)` | `n` · first block of that guard in the last 24 h · `guard` |
| A4 | watch | Of a bot's last 10 runs started in the last 7 × 24 h, ≥ 2 ended in `error` | `{bot}: {n} of the last {runs} runs failed` | `n` · start of the oldest failed one · `bot` |
| A4 | watch | A bot run is still open (no `endedAt`, state not `done`, `error`, `stopped`) 30 min after `startedAt` | `{bot}: a run has been open for {duration}` | open runs over 30 min · start of the oldest · `bot` |
| A5 | watch | The same problem `kind` for the same bot (`login.bot`), else site (`login.site`), else chat (`session`) was reported ≥ 2 times in the last 7 × 24 h | `{kind} problem reported {n} times for {who}` | `n` · oldest of them · `bot`, `site` or `chat` |
| A6 | watch | An account's weekly window runs out before its reset, and the reset is more than 24 h away | `{account}: weekly limit runs out about {duration} before reset` | 1 · `null` · `account` |
| A7 | watch | An account's limits have an `error`, or `fetchedAt` is more than 1 h old (or missing) | `{account}: limits not updating ({error})` or `… (last update {duration} ago)` | 1 · `fetchedAt` · `account` |
| A8 | watch | A live chat's session has ≥ 3 auto compacts | `{session} has compacted {n} times: continue in a fresh chat` | `n` · `null` · `chat` |
| A9 | bad | A live chat is in `error` for more than 15 min, or `working` with no event for 30 min | `{session} has been stuck for {duration}` | 1 · when it got stuck · `chat` |
| A10 | watch | The median `startTokens` of sessions whose `first` is in the current window is ≥ 40000, or ≥ 25% above the previous window's | `New chats now start at {k}k tokens (was {prevK}k)` or `New chats now start at {k}k tokens` | those sessions · earliest `first` · `null` |
| A11 | watch | A `gate-runner` or `web-fetch` subagent started in the current window ran on a family other than Haiku | `{agent} ran on {model} {n} times this week` or `{agent} ran on {model} once this week` | `n` · start of the day of the earliest start · `agent` |
| A12 | watch | ≥ 5 `api_error` lines in one local clock hour, among the 24 hours ending with the current one | `{n} API errors between {from} and {to}` | `n` · first error of the hour · `hour` |
| A13 | watch | `done` events without a `gate` in the current window | `{n} tasks were closed without a gate result` or `1 task was closed without a gate result` | `n` · earliest · `null` |

Details:

- **A1**: for every `hooks.<Event>[].hooks[]` entry with `type: "command"`, split `command` on
  whitespace. If the first token contains `/`, it must exist and be executable (`fs.access X_OK`). If
  the first token is a bare program (`bash`, `node`, …) and the second contains `/`, the second must
  exist (`R_OK`). Otherwise nothing is checked. Leading `~/`, `$HOME/` and `${HOME}/` expand to the home
  directory; quotes around a token are removed. `{path}` is the token as written in the settings.
  `settings.json` is read at most once per 5 minutes (`SCAN.settingsMs`).
- **A2**: an account's keys are `env <NAME>` for every key of `env`, and `hook <Event> <basename>` for
  every hook command, `<basename>` being the basename of the checked path from A1, or the first
  token when nothing is checked. A key is reported for an account when every other configured
  account has it. Needs at least two accounts.
- **A3**: `{n}` and `{prev}` are the guard's blocks in the current and previous window (from
  `days`), the 24 h checks use `recentBlocks`.
- **A4**: runs are `<specialists.root()>/<bot>/.bd/runs/*.json`, ordered by `startedAt`, newest first.
  Bot folders without runs are skipped.
- **A5**: `state/problems.json`. `{kind}` is the problem kind with its first letter upper-cased
  (`Login`, `Missing-file`); `{who}` is the bot, site or chat name.
- **A6**: `state/limits.json`, the `weekly` window only, the formula of `public/f-pace.js`:
  `start = resetsAt − 7 d`, `at = min(fetchedAt, now)`, `gone = at − start`; no outlook when
  `pct ≤ 0`, `pct ≥ 100`, `gone < 5%` of 7 d or `at ≥ resetsAt`; `rate = pct / gone`,
  `emptyAt = at + (100 − pct) / rate`. Alarm when `emptyAt < resetsAt` and `resetsAt − now > 24 h`;
  `{duration}` is `resetsAt − emptyAt`.
- **A7**: only configured accounts. `{error}` is `limits.json`'s `error` text, `{duration}` the age of
  `fetchedAt`. An account with no record or no `fetchedAt` and no error uses the `error` form with
  `{error}` = `no data`, and `since` is `null`.
- **A8**, **A9**: live chats are `state/claude-sessions.json` records with `gone` empty and a state
  other than `ended`; `{session}` is the tmux name. A8 joins `sessionId` to `sessions[…].autoCompacts`.
  A9 measures `error` from `since`, `working` from the later of `lastEventAt` and `toolAt`.
- **A10**: needs at least 3 sessions in the current window; the "was" form and the 25% rule need at
  least 3 in the previous window too. `{k}` = `Math.round(median / 1000)`.
- **A11**: `{model}` is the family with a capital letter (`Sonnet`, `Opus`). One alarm per agent
  type and family. `since` is the start of the (local) day of the earliest start.
- **A12**: `ref.id` is the local hour `YYYY-MM-DDTHH`; `{from}`/`{to}` are `HH:00` of that hour and the next.

## 9. `GET /api/analytics`

Behind the same guards as every `/api` route (Host allow-list, same-origin, `Sec-Fetch-Site`).

```json
{
  "ready": true,
  "generatedAt": 1797422400000,
  "since": "2026-12-04",
  "window": { "days": 7, "from": "2026-12-10", "to": "2026-12-16" },
  "kpis": [
    {
      "id": "K4", "label": "Guard blocks", "unit": "per1000", "decimals": 1,
      "value": 11.4, "prev": 5, "baseline": null, "status": "bad",
      "series": [null, null, null, null, null, null, 5, 11.4],
      "parts": { "toolUses": 351, "blocks": 4, "guards": { "write-guard": 3, "push-guard": 1 } },
      "byAccount": { "main": 10.3, "work": 16.7 }
    }
  ],
  "alarms": [
    { "id": "A3", "level": "watch", "text": "write-guard blocked 3 calls this week (1 last week)", "count": 3, "since": 1797411660000, "ref": { "kind": "guard", "id": "write-guard" } }
  ]
}
```

| Key | Type | |
|---|---|---|
| `ready` | boolean | `false` until the first backfill is done |
| `generatedAt` | ms | when this answer was computed |
| `since` | day or `null` | the oldest day in `days` |
| `window` | `{ days, from, to }` | the current window |
| `kpis` | array | always all 8, in K1…K8 order, fields as above (section 6, 7) |
| `alarms` | array | sorted as in section 8; `ref` is `{ kind, id }` with `kind` in `REF_KINDS`, or `null` |

While `ready` is `false` the answer is
`{ ready: false, generatedAt, since: null, window, kpis: [], alarms: [], progress: { done, total } }`,
`done`/`total` counting files of the backfill. The answer is computed at most once per refresh
(5 minutes) and served from memory in between.

## 10. `GET /api/analytics/kpi/<id>?days=28`

Daily values and the top contributors of one KPI, for the drill-down.

```json
{
  "id": "K4",
  "ready": true,
  "days": 28,
  "daily": [
    { "day": "2026-12-16", "value": 33.3, "byAccount": { "main": 33.3, "work": null } }
  ],
  "top": [
    { "kind": "guard", "id": "write-guard", "label": "write-guard", "value": 4, "account": null },
    { "kind": "session", "id": "a1000001-0000-4000-8000-000000000001", "label": "claude-demo", "value": 3, "account": "main" }
  ]
}
```

- `days`: whole number 1…84 (`DRILL.maxDays`); missing or not a number → 28; out of range → clamped.
- `daily`: one entry per day, oldest first, the KPI's formula on that single day (`null` when the
  denominator is 0). K1's daily value uses that day's spend and tasks.
- `top`: at most 10 rows, sorted by `value` descending, then `id`. `kind` is one of `TOP_KINDS`:

| KPI | Rows | `value` |
|---|---|---|
| K1 | `plan` (`id` = `<repo>/<topic>`, `label` = topic) | tasks finished in the range |
| K2 | `plan` | `undone + failed` in the range |
| K3 | `session` | `interrupts + rejections` |
| K4 | `guard` rows first, then `session` rows | blocks |
| K5 | `session` | auto compacts |
| K6 | `session` | `coldCw` |
| K7 | `agent` (`id` = `label` = agent type), Opus only, no `reviewer`, from `usage.models(min(days, 30))` | USD |
| K8 | `stall` (`id` = `<tmux>@<at>`, `label` = tmux) | hours |

Session rows take the sessions whose `last` is inside the range, with their lifetime counters;
`label` is the chat's tmux name (from `claude-sessions.json` or `session-log.jsonl` by `sessionId`),
else the basename of `cwd`. `account` is the row's account or `null`.

- Unknown id: `404 { "error": "unknown kpi" }`.
- Not ready: `200 { "id", "ready": false, "days", "daily": [], "top": [] }`.

## 11. Test data

[`test/fixtures/analytics/`](../../test/fixtures/analytics/) is invented data for two accounts,
`main` and `work`, and [`expected.json`](../../test/fixtures/analytics/expected.json) is the frozen
answer at `2026-12-16T12:00:00Z` with `TZ=UTC`.

| Path | Holds |
|---|---|
| `home/claude-main`, `home/claude-work` | the two config dirs: `settings.json` and `projects/*/<session>.jsonl` |
| `home/claude-main/projects/*/<session>/subagents/` | subagent transcripts (must not be counted) and `agent-*.meta.json` (A11) |
| `home/hooks/` | hook scripts the settings point at (`~/` = `home/`); one is not executable and is run through `bash` |
| `home/beast/plans/` | plan events, one plan under `_archive` |
| `home/beast/specialists/` | bot run records |
| `store/` | the `state/` files: `usage-history.json`, `analytics.json` (only `subs` filled), `limits.json`, `limits-log.jsonl`, `session-log.jsonl`, `claude-sessions.json`, `problems.json` |

The fixture folder is `store/` and not `state/`, because the repo ignores every `state/` folder.
