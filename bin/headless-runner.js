#!/usr/bin/env node
'use strict';
const net = require('net');
const fs = require('fs');
const path = require('path');
try { fs.writeFileSync('/proc/self/comm', 'beast-chat'); } catch {}
const { spawn } = require('child_process');
const { randomUUID } = require('crypto');
const { describeTool } = require('../lib/tooldesc');
const { fromToolUse } = require('../lib/awaited');
const { chatPrompt } = require('../lib/chatprompt');
const { createShells, clean, short, executable } = require('../lib/shells');
const taken = require('../lib/msgid').createTaken();

const arg = name => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : undefined; };
const SOCK = arg('sock'), CWD = arg('cwd') || process.cwd(), SID = arg('session-id'), ACCOUNT = arg('account') || 'personal';
let CLAUDE = arg('claude') || 'claude';
const NAME = arg('name') || '';
const FORK = arg('start') === 'fork' ? arg('fork-from') : null;
const PERMISSION_MODES = ['bypassPermissions', 'acceptEdits', 'auto', 'manual', 'dontAsk', 'plan'];
const PERMISSION = arg('permission-mode') || 'bypassPermissions';
const ADD_DIRS = process.argv.flatMap((a, i) => a === '--add-dir' && process.argv[i + 1] ? [process.argv[i + 1]] : []);
const EXIT_AFTER_RESULT = process.argv.includes('--exit-after-result');
const START_MODEL = arg('model') || null, START_EFFORT = arg('effort') || null;
const SETTINGS = arg('settings') || null, ACCESSES = arg('accesses') || null, PLAN_ASK = arg('plan-ask') === 'on', MAC = arg('mac') === 'on', AGENT = arg('agent') || null, SIDE = process.argv.includes('--side');
const SUGGEST_FROM = arg('suggest-from') || null, SUGGEST_SINCE = '2.1.356', SUGGEST_MAX = 500;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}(\[1m\])?$/;
if (!PERMISSION_MODES.includes(PERMISSION) || ADD_DIRS.some(d => !path.isAbsolute(d)) || (START_MODEL && !MODEL_ID.test(START_MODEL)) || (START_EFFORT && !['low', 'medium', 'high', 'xhigh', 'max'].includes(START_EFFORT))) {
  process.stderr.write('headless-runner.js: bad --permission-mode, --add-dir, --model or --effort\n');
  process.exit(2);
}
if ((SETTINGS && !path.isAbsolute(SETTINGS)) || (ACCESSES && !path.isAbsolute(ACCESSES)) || (SUGGEST_FROM && !path.isAbsolute(SUGGEST_FROM))) {
  process.stderr.write('headless-runner.js: --settings and --suggest-from need an absolute file and --accesses an absolute profile folder\n');
  process.exit(2);
}
if (AGENT && !/^[a-z0-9][a-z0-9-]{0,31}$/.test(AGENT)) {
  process.stderr.write('headless-runner.js: bad --agent\n');
  process.exit(2);
}
if (!SOCK || !/^[0-9a-f-]{36}$/.test(SID || '') || !['new', 'resume', 'fork'].includes(arg('start')) || (arg('start') === 'fork' && !/^[0-9a-f-]{36}$/.test(FORK || ''))) {
  process.stderr.write('usage: headless-runner.js --sock <path> --cwd <dir> --session-id <uuid> --start new|resume|fork [--fork-from <uuid>] [--account personal|company|<id>] [--claude <bin>] [--name <tmux name>] [--permission-mode <mode>] [--add-dir <dir>]... [--model <model>] [--effort <level>] [--exit-after-result] [--settings <file>] [--accesses <profile>] [--agent <name>] [--plan-ask on] [--suggest-from <settings.json>] [--side]\n');
  process.exit(2);
}

const MAX_LINE = 4 * 1024 * 1024, MAX_TEXT = 200 * 1024, MAX_SEND = 100000;
const CLOCK = path.join(path.dirname(SOCK), path.basename(SOCK, '.sock') + '.clock'), LOST = CLOCK.replace(/clock$/, 'lost'), CLOCK_HOOK = path.join(__dirname, 'run-clock.sh'), SIDE_HOOK = path.join(__dirname, 'side-note.sh');
const INHERITED = ['CLAUDECODE', 'CLAUDE_EFFORT', 'CLAUDE_PID'];
const KEEP = ['CLAUDE_CODE_AUTO_COMPACT_WINDOW'];

const S = { state: 'starting', since: Date.now(), turn: null, suggestion: null, rate: null, ctx: null, model: START_MODEL, effort: START_EFFORT, version: null, caps: [], error: null, wake: null, lastResult: null };
const pending = new Map();
const clients = new Set();
let child = null, hasConversation = arg('start') === 'resume', stopping = false, seq = 0, stderrTail = '';
let restarting = false, heard = false, unheard = [], sentWhileWorking = false;
const queued = [], inbox = [], tookIn = new Set(), mine = new Set();
let msgSeq = 0, dying = null, lastOut = 0, endAt = 0, sweepTimer = null, dropped = [], unsentBlocks = [];
const SWEEP_MS = +process.env.BD_HL_SWEEP_MS || 4000, SEEN_MS = +process.env.BD_HL_SEEN_MS || 10000;
const EXITED = 'claude exited', NO_ECHO = 'no echo from claude', RESTARTED = 'the chat restarted';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
let current = SID, childAt = 0;
const MODELS = ['default', 'opus', 'sonnet', 'haiku', 'fable'], EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
let chosenModel = START_MODEL, chosenEffort = START_EFFORT;
const ctlWait = new Map();

const dim = s => `\x1b[2m${s}\x1b[0m`;
const out = s => { try { process.stdout.write(s); } catch {} };
let midLine = false;
const line = s => { out((midLine ? '\n' : '') + s + '\n'); midLine = false; };
const clock = () => new Date().toTimeString().slice(0, 8);

function snapshot() {
  return { ev: 'snapshot', v: 4, sessionId: current, state: S.state, since: S.since, turn: S.turn, pending: [...pending.values()].map(p => p.req), inbox: inboxList(), dropped: droppedList(),
    rate: S.rate, ctx: S.ctx, model: S.model, effort: S.effort, version: S.version, claude: CLAUDE, childAt, caps: S.caps, error: S.error, shells: shells.list(), addDirs: [...ADD_DIRS],
    tasks: taskList(), wake: S.wake, lastResult: S.lastResult, suggestion: S.suggestion, stopTask: true, msgIds: true };
}
function inboxList() { return inbox.map(m => ({ id: m.id, text: m.text, at: m.at })); }
function droppedList() { return dropped.map(d => ({ id: d.id, msgId: d.msgId, text: d.text, at: d.at, why: d.why })); }
function emitInbox() { emit({ ev: 'inbox', inbox: inboxList(), dropped: droppedList() }); saveLost(); }
function emit(o) { const l = JSON.stringify(o) + '\n'; for (const c of clients) c.write(l); }
function setState(state) { if (S.state === state) return; S.state = state; S.since = Date.now(); emit({ ev: 'state', state, since: S.since }); }

function childEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (INHERITED.includes(k) || (k.startsWith('CLAUDE_CODE_') && !KEEP.includes(k))) delete env[k];
  if (ACCOUNT !== 'personal') env.CLAUDE_CONFIG_DIR = configDir(); else delete env.CLAUDE_CONFIG_DIR;
  env.CLAUDE_CODE_RESTORE_CONFIG_FROM_BACKUP = '1';
  return env;
}

const configDir = () => ACCOUNT === 'personal' ? path.join(process.env.HOME || '', '.claude') : arg('config-dir') || require('../lib/accounts').configDir(ACCOUNT);
const REAL_CWD = (() => { try { return fs.realpathSync(CWD); } catch { return CWD; } })();
const transcriptOf = id => path.join(configDir(), 'projects', REAL_CWD.replace(/[^A-Za-z0-9]/g, '-'), id + '.jsonl');
const forked = () => fs.existsSync(transcriptOf(SID));

function binVersion(bin) {
  let p = path.isAbsolute(bin) ? bin : (process.env.PATH || '').split(':').filter(Boolean).map(d => path.join(d, bin)).find(executable);
  if (!p) return null;
  try { p = fs.realpathSync(p); } catch { return null; }
  const m = path.basename(p).match(/^(\d+\.\d+\.\d+)$/);
  return m ? m[1] : null;
}

function follow(id) {
  if (!UUID.test(id || '') || id === current || id === FORK) return;
  line(dim(`[${clock()}] conversation is now ${id} (was ${current})`));
  current = id; hasConversation = true; S.suggestion = null; saveLost();
  emit(snapshot());
}

function accessesForRun() {
  if (!ACCESSES) return { env: {}, prompt: null, error: null };
  try { return { ...require('../lib/accesses').forRun(ACCESSES), error: null }; } catch (e) { return { env: {}, prompt: null, error: `accesses were not loaded: ${e.message}` }; }
}

const quoted = p => `'${p.replace(/'/g, `'\\''`)}'`;
function runSettings() {
  const base = SETTINGS ? (() => { try { return JSON.parse(fs.readFileSync(SETTINGS, 'utf8')); } catch { return null; } })() : {};
  if (!base) return SETTINGS;
  const hooks = base.hooks || {};
  const sideNote = SIDE ? { UserPromptSubmit: [...(hooks.UserPromptSubmit || []), { hooks: [{ type: 'command', command: quoted(SIDE_HOOK), timeout: 5 }] }] } : {};
  return JSON.stringify({ ...base, hooks: { ...hooks, ...sideNote, PostToolUse: [...(hooks.PostToolUse || []), { hooks: [{ type: 'command', command: `${quoted(CLOCK_HOOK)} ${quoted(CLOCK)}`, timeout: 5 }] }] } });
}
function clockOn(deadline) { try { fs.writeFileSync(CLOCK, `${Math.floor(Date.now() / 1000)} ${Math.floor(deadline / 1000)}\n`, { mode: 0o600 }); } catch {} }
function clockOff() { try { fs.unlinkSync(CLOCK); } catch {} }

function permissionArgs() {
  return ['--permission-prompt-tool', 'stdio', ...(PERMISSION === 'bypassPermissions' ? ['--dangerously-skip-permissions'] : ['--permission-mode', PERMISSION]), '--settings', runSettings()];
}

function suggestArgs() {
  const version = SUGGEST_FROM && binVersion(CLAUDE);
  if (!version || version.localeCompare(SUGGEST_SINCE, 'en', { numeric: true }) < 0) return [];
  try { return JSON.parse(fs.readFileSync(SUGGEST_FROM, 'utf8')).promptSuggestions === true ? ['--prompt-suggestions', 'true'] : []; } catch { return []; }
}

function startChild() {
  const fork = FORK && current === SID && !forked();
  if (FORK && !fork) hasConversation = true;
  const acc = accessesForRun();
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--replay-user-messages',
    ...permissionArgs(), ...ADD_DIRS.flatMap(d => ['--add-dir', d]), ...(fork ? ['--resume', FORK, '--fork-session', '--session-id', SID] : [hasConversation ? '--resume' : '--session-id', current]),
    ...(AGENT ? ['--agent', AGENT] : []), ...(chosenModel ? ['--model', chosenModel] : []), ...(chosenEffort ? ['--effort', chosenEffort] : []), ...suggestArgs(), '--append-system-prompt', chatPrompt(acc.prompt, PLAN_ASK, false, MAC)];
  line(dim(`[${clock()}] claude ${fork ? 'fork of ' + FORK + ' as' : hasConversation ? 'resume' : 'new session'} ${fork ? SID : current}  (${ACCOUNT}, ${CWD})`));
  if (acc.error) line(dim(`[${clock()}] ${acc.error}`));
  stderrTail = ''; heard = false; unheard = []; S.version = binVersion(CLAUDE); S.error = acc.error; childAt = Date.now(); sentWhileWorking = false; streaming = moving = false;
  const resumed = hasConversation;
  const p = spawn(CLAUDE, args, { cwd: CWD, env: { ...childEnv(), ...acc.env }, stdio: ['pipe', 'pipe', 'pipe'] });
  child = p;
  let buf = '';
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', d => {
    const old = child !== p;
    if (old && dying !== p) return;
    if (!old) { heard = true; unheard = []; }
    lastOut = Date.now();
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) guardLine(l, old); }
    if (buf.length > MAX_LINE * 4) buf = '';
  });
  p.stderr.setEncoding('utf8');
  p.stderr.on('data', d => { stderrTail = (stderrTail + d).slice(-2000); });
  p.stdin.on('error', () => {});
  p.on('error', e => {
    if (child !== p) return;
    if (e.code === 'ENOENT' && CLAUDE !== 'claude') {
      const lost = unheard;
      line(dim(`[${clock()}] ${CLAUDE} is gone, using claude from PATH`));
      CLAUDE = 'claude'; child = null;
      startChild();
      for (const m of lost) deliver(m, true);
      return;
    }
    S.error = `cannot start ${CLAUDE}: ${e.message}`; ended(p, 'error');
  });
  p.on('exit', (code, sig) => {
    if (child !== p) return;
    if (code && stderrTail.trim()) S.error = clean(stderrTail.trim().split('\n').slice(-3).join(' ')).slice(0, 500);
    if (code && fork && !heard && /no conversation found/i.test(stderrTail)) { S.error = `cannot fork: conversation ${FORK} not found`; ended(p, String(code)); return; }
    if (code && resumed && !heard && /no conversation found/i.test(stderrTail)) {
      const lost = unheard;
      child = null; hasConversation = false;
      line(dim(`[${clock()}] no saved conversation ${current}, starting it new`));
      startChild();
      for (const m of lost) deliver(m, true);
      return;
    }
    ended(p, sig || String(code));
  });
  setState(S.turn ? 'working' : 'idle');
  emit(snapshot());
}

function ended(p, reason) {
  child = null;
  for (const [id, w] of ctlWait) { ctlWait.delete(id); w({ subtype: 'error', error: 'claude exited' }); }
  line(dim(`[${clock()}] claude exited (${reason})`) + (S.error ? '  ' + S.error : ''));
  dropUntaken(EXITED);
  endTurn('exited', reason);
  clearRoster();
  setState('exited');
  if (stopping) finish();
  else if (EXIT_AFTER_RESULT) exitWhenQuiet();
}

function endTurn(subtype, reason, extra) {
  if (S.turn) emitResult({ ev: 'result', subtype, reason, ms: Date.now() - S.turn.startedAt, end: 'turn', interrupted: bg.interrupted, wake: null, ...extra });
  S.turn = null; bg.interrupted = false; bg.wakeSince = null; clockOff();
  for (const rid of pending.keys()) emit({ ev: 'resolved', rid });
  pending.clear();
}

function setCtx(c) {
  const next = { used: null, window: null, ...S.ctx, ...c };
  if (S.ctx && S.ctx.used === next.used && S.ctx.window === next.window) return;
  S.ctx = next;
  emit({ ev: 'ctx', ctx: S.ctx });
}

function write(o) { if (child) child.stdin.write(JSON.stringify(o) + '\n'); }

function beginTurn() {
  if (S.turn) return;
  S.turn = { startedAt: Date.now(), text: '', tools: [] };
  S.suggestion = null;
  setState('working');
}

function appendText(t) {
  if (!t) return;
  beginTurn();
  if (S.turn.text.length < MAX_TEXT) S.turn.text += t.slice(0, MAX_TEXT - S.turn.text.length);
  emit({ ev: 'delta', text: t });
  const c = clean(t);
  out(!midLine && /^\s*[>❯]/.test(c) ? ' ' + c : c); midLine = !t.endsWith('\n');
}

const isEcho = o => o.type === 'user' && o.isReplay === true && !o.parent_tool_use_id && !(Array.isArray(o.message && o.message.content) && o.message.content.some(b => b && b.type === 'tool_result'));
function guardLine(l, old) {
  try { onChildLine(l, old); } catch (e) {
    line(dim(`[${clock()}] skipped a stream line: ${e && e.message}`));
    let o; try { o = JSON.parse(l); } catch {}
    if (old || !o || o.type !== 'result') return;
    const text = typeof o.result === 'string' ? o.result : null;
    try { endTurn(typeof o.subtype === 'string' ? o.subtype : 'error', 'result line failed', { text: text && text.slice(0, MAX_TEXT), truncated: !!text && text.length > MAX_TEXT, isError: !!o.is_error }); } catch {}
    resultDone();
  }
}
function resultDone() {
  setState('idle');
  endAt = Date.now(); clearTimeout(sweepTimer); sweepTimer = setTimeout(sweep, SWEEP_MS);
  sentWhileWorking = false;
  if (EXIT_AFTER_RESULT) exitWhenQuiet();
}
function onChildLine(l, old) {
  let o; try { o = JSON.parse(l); } catch { return; }
  if (isEcho(o)) return takeIn(o);
  if (old) return;
  if (o.type === 'stream_event') return onStream(o);
  if (o.type === 'assistant' && !o.parent_tool_use_id) {
    const u = o.message && o.message.usage;
    const used = u ? (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0) : 0;
    if (used) setCtx({ used });
    for (const b of (o.message && o.message.content) || []) if (b && b.type === 'tool_use' && typeof b.id === 'string') keep(toolNames, b.id, b.name);
    if (Array.isArray(o.message && o.message.content)) markAwaited(o.message.content.flatMap(fromToolUse));
    for (const b of (o.message && o.message.content) || []) {
      if (b.type !== 'tool_use' || !S.turn || S.turn.tools.some(t => t.id === b.id)) continue;
      const t = { id: b.id, name: b.name, what: describeTool(b.name, b.input), background: !!(b.input && b.input.run_in_background === true), done: false, at: Date.now() };
      S.turn.tools.push(t);
      emit({ ev: 'tool', id: t.id, name: t.name, what: t.what, at: t.at });
      line(dim(`  · ${clean(t.what)}`));
    }
    return;
  }
  if (o.type === 'user' && !o.parent_tool_use_id && Array.isArray(o.message && o.message.content)) {
    for (const b of o.message.content) {
      if (b.type !== 'tool_result') continue;
      const t = S.turn && S.turn.tools.find(x => x.id === b.tool_use_id);
      if (t) t.done = true;
      emit({ ev: 'tool-done', id: b.tool_use_id, error: !!b.is_error });
    }
    return;
  }
  if (o.type === 'control_request') return onControl(o);
  if (o.type === 'prompt_suggestion') return onSuggestion(o);
  if (o.type === 'control_response' && o.response) {
    const w = ctlWait.get(o.response.request_id);
    if (w) { ctlWait.delete(o.response.request_id); w(o.response); }
    return;
  }
  if (o.type === 'control_cancel_request') {
    if (pending.delete(o.request_id)) emit({ ev: 'resolved', rid: o.request_id });
    return;
  }
  if (o.type === 'result') {
    const wakeEnd = !!(o.origin && o.origin.kind === 'task-notification');
    const text = typeof o.result === 'string' ? o.result : null;
    if (wakeEnd && o.num_turns === 0 && !(text && text.trim())) return;
    follow(o.session_id); clockOff();
    const mu = o.modelUsage || {}; const m = mu[S.model] || Object.values(mu).sort((a, b) => (b.contextWindow || 0) - (a.contextWindow || 0))[0];
    if (m && m.contextWindow) setCtx({ window: m.contextWindow });
    const ms = S.turn ? Date.now() - S.turn.startedAt : o.duration_ms || 0;
    const tools = S.turn ? S.turn.tools.length : 0;
    S.turn = null;
    for (const [rid, p] of pending) if (!p.agent) { pending.delete(rid); emit({ ev: 'resolved', rid }); }
    line(dim(`[${clock()}] done (${o.subtype}${o.terminal_reason && o.terminal_reason !== 'completed' ? ', ' + o.terminal_reason : ''}, ${Math.round(ms / 100) / 10}s)`));
    if (wakeEnd && !bg.wakeSince) wake({ at: Date.now(), taskId: null, kind: null, outcome: 'updated', summary: cap(text, 300) });
    const interrupted = /^aborted/.test(o.terminal_reason || '') || bg.interrupted;
    const w = wakeEnd ? bg.wakeSince : null;
    bg.interrupted = false; bg.wakeSince = null;
    emitResult({ ev: 'result', subtype: o.subtype, reason: o.terminal_reason || null, ms, tools, text: text === null ? null : text.slice(0, MAX_TEXT), truncated: !!text && text.length > MAX_TEXT, isError: !!o.is_error, end: wakeEnd ? 'wake' : 'turn', interrupted, wake: w });
    resultDone();
    return;
  }
  if (o.type === 'rate_limit_event' && o.rate_limit_info) {
    const r = o.rate_limit_info, w = r.unifiedWindows || {};
    S.rate = { status: r.status || null, fiveHour: w.five_hour ? w.five_hour.utilization : null, sevenDay: w.seven_day ? w.seven_day.utilization : null,
      fiveHourResetsAt: w.five_hour?.resetsAt ?? null, sevenDayResetsAt: w.seven_day?.resetsAt ?? null, resetsAt: r.resetsAt || null };
    emit({ ev: 'rate', rate: S.rate });
    return;
  }
  if (o.type === 'system' && o.subtype === 'background_tasks_changed') return onLevel(o.tasks);
  if (o.type === 'system' && o.subtype === 'task_started') return onTaskStarted(o);
  if (o.type === 'system' && o.subtype === 'task_notification') return onTaskNotification(o);
  if (o.type === 'system' && o.subtype === 'task_progress') return onTaskProgress(o);
  if (o.type === 'system' && o.subtype === 'compact_boundary') {
    const n = o.compact_metadata && o.compact_metadata.post_tokens;
    if (Number.isFinite(n)) setCtx({ used: n });
    return;
  }
  if (o.type === 'system' && o.subtype === 'init') {
    follow(o.session_id);
    S.model = o.model || null; S.version = o.claude_code_version || null; S.caps = Array.isArray(o.capabilities) ? o.capabilities : [];
    S.error = S.caps.includes('interrupt_receipt_v1') ? null : `claude ${S.version || '?'} may not support the headless control protocol (no interrupt_receipt_v1)`;
    emit(snapshot());
    readApplied();
  }
}

function onSuggestion(o) {
  const text = typeof o.suggestion === 'string' ? flat(o.suggestion).slice(0, SUGGEST_MAX) : '';
  if (!text || S.state !== 'idle' || S.turn || restarting || pending.size || inbox.length || (o.session_id && o.session_id !== current)) return;
  S.suggestion = { id: randomUUID(), text };
  emit({ ev: 'suggestion', suggestion: S.suggestion });
}

const OWED_MS = +process.env.BD_HL_OWED_MS || 10000, ID_KEEP = 64;
const OUTCOMES = new Map([['completed', 'completed'], ['failed', 'failed'], ['error', 'failed'], ['stopped', 'cancelled'], ['killed', 'cancelled'], ['cancelled', 'cancelled']]);
const roster = new Map(), toolNames = new Map(), taskTools = new Map(), expired = new Map(), marked = new Map();
const bg = { interrupted: false, wakeSince: null, sent: '[]' };
const cap = (s, n) => typeof s === 'string' ? s.trim().slice(0, n) : '';
const keep = (m, k, v) => { m.delete(k); m.set(k, v); if (m.size > ID_KEEP) m.delete(m.keys().next().value); };
const pubTask = t => ({ id: t.id, kind: t.kind, description: t.description, startedAt: t.startedAt, toolUseId: t.toolUseId, awaited: t.awaited, moved: t.moved, progress: t.progress, owed: t.owed });
function taskList() { return [...roster.values()].map(pubTask); }
function emitTasks() {
  const tasks = taskList(), j = JSON.stringify(tasks);
  if (j === bg.sent) return;
  bg.sent = j;
  emit({ ev: 'tasks', tasks });
}
function emitResult(e) {
  emit(e);
  S.lastResult = { at: Date.now(), end: e.end, interrupted: e.interrupted, isError: !!e.isError, subtype: e.subtype, reason: e.reason, wakeOutcome: e.wake ? e.wake.outcome : null };
}
function wake(w) { S.wake = w; bg.wakeSince = w; emit({ ev: 'wake', wake: w }); }
function settle(t) {
  if (t.kind === 'monitor') return;
  t.kind = t.type === 'local_agent' || t.type === 'remote_agent' ? 'agent' : t.type === 'local_bash' ? toolNames.get(t.toolUseId) === 'Monitor' ? 'monitor' : 'shell' : 'task';
}
function addTask(id) {
  const t = { id, type: null, kind: 'task', description: '', startedAt: Date.now(), toolUseId: taskTools.get(id) || null, awaited: marked.has(id), moved: marked.get(id) === 'moved', progress: null, owed: false, timer: null };
  roster.set(id, t);
  expired.delete(id);
  return t;
}
function dropTask(t) { clearTimeout(t.timer); roster.delete(t.id); }
function owe(t) {
  t.owed = true;
  t.timer = setTimeout(() => { if (roster.get(t.id) === t && t.owed) { roster.delete(t.id); keep(expired, t.id, t.kind); emitTasks(); } }, OWED_MS);
  t.timer.unref();
}
function clearRoster() {
  for (const t of roster.values()) clearTimeout(t.timer);
  roster.clear(); taskTools.clear(); expired.clear(); marked.clear(); bg.wakeSince = null;
  emitTasks();
}
function markAwaited(ids, by = 'named') {
  if (!ids.length) return;
  for (const id of ids) {
    const how = marked.get(id) === 'named' ? 'named' : by;
    keep(marked, id, how);
    const t = roster.get(id);
    if (t) { t.awaited = true; t.moved = how === 'moved'; }
  }
  emitTasks();
}
const taskStops = new Set();
async function stopTask(id) {
  taskStops.add(id);
  line(dim(`[${clock()}] stop task ${id}`));
  const r = await ctl({ subtype: 'stop_task', task_id: id });
  taskStops.delete(id);
  const ok = r.subtype === 'success', error = ok ? null : cap(r.error || 'stop_task failed', 300);
  emit({ ev: 'stop-task', id, ok, error });
  return error;
}
function onLevel(list) {
  const ids = new Set();
  for (const x of Array.isArray(list) ? list : []) {
    if (!x || typeof x.task_id !== 'string' || !x.task_id) continue;
    ids.add(x.task_id);
    const t = roster.get(x.task_id) || addTask(x.task_id);
    if (typeof x.task_type === 'string') t.type = x.task_type;
    if (typeof x.description === 'string' && x.description) t.description = cap(x.description, 500);
    if (t.owed) { clearTimeout(t.timer); t.timer = null; t.owed = false; }
    settle(t);
  }
  for (const t of roster.values()) if (!ids.has(t.id) && !t.owed) owe(t);
  emitTasks();
}
function onTaskStarted(o) {
  if (typeof o.task_id !== 'string' || !o.task_id) return;
  if (typeof o.tool_use_id === 'string' && o.tool_use_id) keep(taskTools, o.task_id, o.tool_use_id);
  if (o.is_backgrounded !== true || o.parent_task_id || o.owned_by_subagent) return;
  const t = roster.get(o.task_id) || addTask(o.task_id);
  if (!t.toolUseId && typeof o.tool_use_id === 'string' && o.tool_use_id) t.toolUseId = o.tool_use_id;
  if (!t.type && typeof o.task_type === 'string') t.type = o.task_type;
  if (!t.description && typeof o.description === 'string') t.description = cap(o.description, 500);
  settle(t);
  emitTasks();
}
function onTaskNotification(o) {
  const id = typeof o.task_id === 'string' ? o.task_id : null;
  const t = id && roster.get(id);
  const late = !t && id && expired.has(id) ? { id, kind: expired.get(id) } : null;
  if (!t && !late) return;
  if (t) dropTask(t); else expired.delete(id);
  const w = t || late;
  wake({ at: Date.now(), taskId: w.id, kind: w.kind, outcome: OUTCOMES.get(o.status) || 'unknown', summary: cap(o.summary, 300) });
  emitTasks();
}
function onTaskProgress(o) {
  const t = typeof o.task_id === 'string' && roster.get(o.task_id);
  if (!t) return;
  const p = cap(o.description, 200) || null;
  if (p === t.progress) return;
  t.progress = p;
  emitTasks();
}

function onStream(o) {
  if (o.parent_tool_use_id) return;
  const e = o.event || {};
  if (e.type === 'message_start') { streaming = true; return beginTurn(); }
  if (e.type === 'message_stop') { streaming = false; return; }
  if (e.type === 'content_block_start' && e.content_block && e.content_block.type === 'text') {
    beginTurn();
    if (S.turn.text) { S.turn.text += '\n\n'; emit({ ev: 'block' }); line(''); }
    return;
  }
  if (e.type === 'content_block_delta' && e.delta && e.delta.type === 'text_delta') appendText(e.delta.text);
}

const ruleText = v => typeof v === 'string' && v !== '' && v.length <= 2000;
const listOf = (v, ok) => Array.isArray(v) && v.length > 0 && v.length <= 50 && v.every(ok);
function sessionGrant(list) {
  if (!listOf(list, u => u && typeof u === 'object')) return undefined;
  const out = list.filter(u => u.type !== 'setMode' || PERMISSION !== 'bypassPermissions').map(u => {
    if (u.type === 'addRules' && u.behavior === 'allow' && listOf(u.rules, x => x && ruleText(x.toolName) && (x.ruleContent === undefined || ruleText(x.ruleContent))))
      return { type: 'addRules', rules: u.rules.map(x => ({ toolName: x.toolName, ruleContent: x.ruleContent })), behavior: 'allow', destination: 'session' };
    if (u.type === 'addDirectories' && listOf(u.directories, ruleText)) return { type: 'addDirectories', directories: u.directories, destination: 'session' };
    if (u.type === 'setMode' && u.mode === 'acceptEdits') return { type: 'setMode', mode: 'acceptEdits', destination: 'session' };
    return null;
  });
  return !out.length || out.includes(null) ? undefined : out;
}

function onControl(o) {
  const r = o.request || {};
  if (r.subtype !== 'can_use_tool') {
    write({ type: 'control_response', response: { subtype: 'error', request_id: o.request_id, error: `beast-dash runner does not handle ${r.subtype}` } });
    return;
  }
  beginTurn();
  const input = r.input || {};
  const question = r.tool_name === 'AskUserQuestion' || r.requires_user_interaction === true;
  const req = { rid: o.request_id, kind: question ? 'question' : 'permission', tool: r.tool_name, what: describeTool(r.tool_name, input), input,
    questions: question && Array.isArray(input.questions) ? input.questions : undefined,
    grant: question ? undefined : sessionGrant(r.permission_suggestions), at: Date.now() };
  pending.set(o.request_id, { req, input, agent: r.agent_id });
  emit({ ev: 'pending', req });
  if (question) for (const q of req.questions || []) line(clean(`? ${q.question}  [${(q.options || []).map(x => x.label).join(' | ')}]`));
  else line(clean(`? allow ${req.what}`));
}

function respond(rid, response) {
  write({ type: 'control_response', response: { subtype: 'success', request_id: rid, response } });
  pending.delete(rid);
  emit({ ev: 'resolved', rid });
}

function ctl(request, ms = 4000) {
  if (!child) return Promise.resolve({ subtype: 'error', error: 'claude is not running' });
  const id = `bd-${++seq}`;
  return new Promise(resolve => {
    ctlWait.set(id, resolve);
    setTimeout(() => { if (ctlWait.delete(id)) resolve({ subtype: 'error', error: `no answer to ${request.subtype}` }); }, ms).unref();
    write({ type: 'control_request', request_id: id, request });
  });
}

const MOVE_MS = +process.env.BD_HL_MOVE_MS || 1000, MOVE_ANSWER_MS = 60000, MOVABLE = ['Bash', 'Agent'];
let streaming = false, moving = false, moveTimer = null;
function toolToMove() {
  if (streaming || pending.size) return null;
  const last = S.turn.tools.filter(t => !t.done).at(-1);
  return last && !last.background && MOVABLE.includes(last.name) ? last : null;
}
async function moveTool() {
  clearTimeout(moveTimer);
  if (moving || !S.turn || bg.interrupted || !inbox.some(m => m.steer)) return;
  const t = toolToMove();
  if (t) {
    moving = true;
    const r = await ctl({ subtype: 'background_tasks', tool_use_id: t.id }, MOVE_ANSWER_MS);
    moving = false;
    if (r.subtype !== 'success') { for (const m of inbox) m.steer = false; return; }
    if (r.response && r.response.backgrounded === true) {
      t.background = true;
      markAwaited([...roster.values()].filter(x => x.toolUseId === t.id).map(x => x.id), 'moved');
      line(dim(`  ↓ moved to the background: ${clean(t.what)}`));
    }
  }
  moveTimer = setTimeout(moveTool, MOVE_MS);
}

async function readApplied() {
  const r = await ctl({ subtype: 'get_settings' });
  const a = r.subtype === 'success' && r.response && r.response.applied;
  if (!a) return;
  if (a.model) S.model = a.model;
  S.effort = a.effort || null;
  emit(snapshot());
}

async function setModel(model) {
  chosenModel = model === 'default' ? null : model;
  if (!child) return null;
  const r = await ctl({ subtype: 'set_model', model });
  if (r.subtype !== 'success') return r.error || 'set_model failed';
  line(dim(`[${clock()}] model ${model}`));
  await readApplied();
  return null;
}

async function setEffort(level) {
  chosenEffort = level;
  if (!child) return null;
  const r = await ctl({ subtype: 'apply_flag_settings', settings: { effortLevel: level } });
  if (r.subtype !== 'success') return r.error || 'effort change failed';
  line(dim(`[${clock()}] effort ${level}`));
  await readApplied();
  return null;
}

function interrupt() {
  if (!child || S.state !== 'working') return;
  for (const rid of [...pending.keys()]) respond(rid, { behavior: 'deny', message: 'Interrupted by user' });
  write({ type: 'control_request', request_id: `int-${++seq}`, request: { subtype: 'interrupt' } });
  bg.interrupted = true;
  if (!stopping) { for (const m of inbox) if (!tookIn.has(m.id)) m.stopped = true; saveLost(); }
  line(dim(`[${clock()}] interrupt`));
}

const flat = s => String(s).replace(/\s+/g, ' ').trim();
const bashBlock = b => /^<bash-(input|stdout)>/.test(b.text);
function replayText(c) { return typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b && b.type === 'text' && typeof b.text === 'string' && !bashBlock(b)).map(b => b.text).join('\n') : ''; }
function endingIn(open, e, t) {
  const cut = (r, x) => r === x ? '' : x && r.endsWith(' ' + x) ? r.slice(0, -x.length - 1) : null;
  const run = [open[e]];
  let rest = cut(t, flat(open[e].text));
  for (let i = e - 1; rest && i >= 0; i--) { const n = cut(rest, flat(open[i].text)); if (n !== null) { run.unshift(open[i]); rest = n; } }
  return rest === '' ? run : null;
}
const lostOf = (m, why) => ({ id: m.id, msgId: m.msgId || m.uuid, text: m.text, at: m.at, why, uuid: m.uuid, file: transcriptOf(current), lostAt: Date.now() });
const inTranscript = d => { try { return fs.readFileSync(d.file).includes(d.uuid); } catch { return false; } };
function saveLost() {
  if (stopping || EXIT_AFTER_RESULT) return;
  const list = [...dropped, ...inbox.filter(m => !m.stopped).map(m => lostOf(m, RESTARTED))];
  try { if (list.length) fs.writeFileSync(LOST, JSON.stringify({ sessionId: current, list }), { mode: 0o600 }); else fs.rmSync(LOST, { force: true }); } catch {}
}
function loadLost() {
  let kept; try { kept = JSON.parse(fs.readFileSync(LOST, 'utf8')); } catch { return; }
  if (kept.sessionId !== SID) return fs.rmSync(LOST, { force: true });
  for (const d of kept.list) { if (inTranscript(d)) taken.add(d.msgId, d.id); else dropped.push({ ...d, lostAt: Date.now() }); }
  msgSeq = Math.max(...kept.list.map(d => +d.id.slice(2)));
}
function foundLate(d) {
  dropped = dropped.filter(x => x !== d);
  taken.add(d.msgId, d.id);
  line(dim(`  ↳ claude took in after all: ${clean(short(flat(d.text), 120))}`));
  emitInbox();
}
function takeIn(o) {
  const late = o.uuid && dropped.find(d => d.uuid === o.uuid);
  if (late) foundLate(late);
  const t = flat(replayText(o.message && o.message.content)), open = inbox.filter(m => !queued.includes(m));
  if (!open.length) return;
  const own = o.uuid ? open.find(m => m.uuid === o.uuid) : null;
  if (!own && o.uuid && mine.has(o.uuid)) return;
  let run = own ? endingIn(open, open.indexOf(own), t) || [own] : null;
  for (let e = 0; !run && t && e < open.length; e++) run = endingIn(open, e, t);
  if (!run) return;
  dropped = dropped.filter(d => !run.some(m => m.typed && m.at > d.lostAt + SEEN_MS));
  for (const m of run) { inbox.splice(inbox.indexOf(m), 1); if (tookIn.delete(m.id)) line(dim(`  ↳ claude took in: ${clean(short(flat(m.text), 120))}`)); }
  emitInbox();
}
function dropUntaken(why, which = () => true) {
  const lost = inbox.filter(m => !queued.includes(m) && which(m));
  if (!lost.length) return;
  for (const m of lost) {
    inbox.splice(inbox.indexOf(m), 1); tookIn.delete(m.id);
    const d = lostOf(m, why);
    if (inTranscript(d)) continue;
    taken.drop(m.msgId); line(dim(`  ✗ not taken in (${why}): ${clean(short(flat(m.text), 120))}`));
    if (m.blocks.length) unsentBlocks.push({ d, blocks: m.blocks });
    if (m.stopped || EXIT_AFTER_RESULT || (why === NO_ECHO && m.text.startsWith('/'))) continue;
    dropped.push(d);
  }
  unheard = unheard.filter(m => inbox.includes(m));
  emitInbox();
}
const stale = m => m.at < endAt;
function sweep() {
  sweepTimer = null;
  if (!child || restarting || S.turn || S.state !== 'idle') return;
  const wait = lastOut + SWEEP_MS - Date.now();
  if (wait > 0) { sweepTimer = setTimeout(sweep, wait); return; }
  dropUntaken(NO_ECHO, stale);
}

function send(text, deadline, steer, msgId) {
  const again = dropped.find(d => d.msgId === msgId);
  dropped = dropped.filter(d => again ? d !== again : flat(d.text) !== flat(text));
  const m = { id: `m-${++msgSeq}`, uuid: randomUUID(), text, at: Date.now(), blocks: text.startsWith('/') ? [] : [...unsentBlocks.splice(0).filter(u => !inTranscript(u.d)).flatMap(u => u.blocks), ...shells.take()], ...(steer === false ? { steer } : {}), msgId, typed: !!msgId && steer !== false && !again };
  mine.add(m.uuid);
  taken.add(msgId, m.id);
  inbox.push(m); emitInbox();
  if (deadline) clockOn(deadline);
  deliver(m, false);
  return m.id;
}
function deliver(m, again) {
  if (restarting) { if (!queued.includes(m)) queued.push(m); beginTurn(); return; }
  if (!child) startChild();
  const injected = S.state === 'working' && !again;
  if (injected) { sentWhileWorking = true; tookIn.add(m.id); }
  write({ type: 'user', uuid: m.uuid, message: { role: 'user', content: m.blocks.length ? [...m.blocks, { type: 'text', text: m.text }] : m.text } });
  if (!heard) unheard.push(m);
  hasConversation = true;
  if (injected && m.steer !== false && !EXIT_AFTER_RESULT && !m.text.startsWith('/')) { m.steer = true; moveTool(); }
  if (!again) { line(clean(`${injected ? 'you (while working)' : 'you'}: ${short(m.text, 400)}`)); beginTurn(); }
}

function restart() {
  if (restarting) return;
  if (!child) { startChild(); return; }
  const old = child;
  dropUntaken(NO_ECHO, stale);
  dying = old; child = null; restarting = true;
  endTurn('restarted', 'restart');
  clearRoster();
  let done = false;
  const respawn = () => {
    if (done) return;
    done = true; restarting = false; dying = null;
    if (stopping) return finish();
    startChild();
    const again = inbox.filter(m => !queued.includes(m));
    if (again.length) line(dim(`[${clock()}] sending again ${again.length} message${again.length > 1 ? 's' : ''} claude had not taken in yet`));
    for (const m of again) deliver(m, true);
    for (const m of queued.splice(0)) deliver(m, false);
  };
  old.on('close', respawn);
  old.on('exit', () => setTimeout(respawn, 1000));
  old.on('error', respawn);
  try { old.stdin.end(); } catch {}
  old.kill('SIGTERM');
  setTimeout(() => { try { old.kill('SIGKILL'); } catch {} }, 3000).unref();
}

const EXIT_MS = +process.env.BD_HL_EXIT_MS || 2000;
let exitTimer = null;
function exitWhenQuiet() {
  clearTimeout(exitTimer);
  exitTimer = setTimeout(() => {
    exitTimer = null;
    if (stopping) return;
    const busy = restarting || S.turn || pending.size || inbox.length || queued.length || sentWhileWorking || shells.running() || (child && S.state !== 'idle') || Date.now() - lastOut < EXIT_MS;
    if (busy) return exitWhenQuiet();
    line(dim(`[${clock()}] the run is done, ending this session`));
    shutdown();
  }, EXIT_MS);
}
function quiet() { return child && !restarting && S.state === 'idle' && !S.turn && !pending.size; }
function upgrade(bin) {
  if (child && !restarting && !EXIT_AFTER_RESULT && !quiet()) return 'busy';
  CLAUDE = bin;
  emit(snapshot());
  if (restarting) return 'now';
  if (!child || EXIT_AFTER_RESULT) return 'next-start';
  line(dim(`[${clock()}] restarting on ${CLAUDE}`));
  restart();
  return 'now';
}
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const shells = createShells({ cwd: CWD, env: childEnv, emit, line });

function onClientOp(c, m) {
  const ack = () => c.write(JSON.stringify({ ev: 'ack', cid: m.cid }) + '\n');
  const fail = error => c.write(JSON.stringify({ ev: 'error', cid: m.cid, error }) + '\n');
  switch (m.op) {
    case 'hello': c.write(JSON.stringify(snapshot()) + '\n'); return;
    case 'send': {
      const had = taken.of(m.msgId); if (had) return c.write(JSON.stringify({ ev: 'ack', cid: m.cid, id: had, repeat: true }) + '\n');
      const late = dropped.find(d => d.msgId === m.msgId && inTranscript(d));
      if (late) { foundLate(late); return c.write(JSON.stringify({ ev: 'ack', cid: m.cid, id: late.id, repeat: true }) + '\n'); }
      if (stopping) return fail('runner is stopping');
      const text = typeof m.text === 'string' ? m.text : '';
      if (!text.trim() || text.length > MAX_SEND) return fail(`text must be 1..${MAX_SEND} chars`);
      if (m.deadline !== undefined && !(Number.isFinite(m.deadline) && m.deadline > Date.now())) return fail('deadline must be a future time in ms');
      return c.write(JSON.stringify({ ev: 'ack', cid: m.cid, id: send(text, m.deadline, m.steer, m.msgId) }) + '\n');
    }
    case 'interrupt': interrupt(); return ack();
    case 'shell': case 'shell-stop': case 'shell-input': case 'shell-drop': {
      if (stopping && m.op === 'shell') return fail('runner is stopping');
      const r = shells.op(m);
      return r.error ? fail(r.error) : c.write(JSON.stringify({ ev: 'ack', cid: m.cid, ...r }) + '\n');
    }
    case 'stop-task': {
      const t = typeof m.id === 'string' ? roster.get(m.id) : null;
      if (!t || t.owed) return fail('no such background task');
      if (taskStops.has(t.id)) return fail('that task is already being stopped');
      if (!child) return fail('claude is not running');
      return stopTask(t.id).then(error => error ? fail(error) : ack());
    }
    case 'answer': {
      const p = pending.get(m.rid);
      if (!p) return fail('no such request');
      if (m.decision === 'deny') respond(m.rid, { behavior: 'deny', message: typeof m.message === 'string' && m.message ? m.message.slice(0, 2000) : 'The user declined this.' });
      else if (m.decision !== 'allow') return fail('decision must be allow or deny');
      else if (p.req.kind === 'question') {
        const answers = {};
        for (const [k, v] of Object.entries(m.answers && typeof m.answers === 'object' ? m.answers : {})) answers[String(k)] = String(v).slice(0, 2000);
        respond(m.rid, { behavior: 'allow', updatedInput: { ...p.input, answers } });
        line(dim(`  → ${Object.values(answers).join(', ')}`));
      } else if (m.scope === 'session') {
        if (!p.req.grant) return fail('this request cannot be allowed for the whole chat');
        respond(m.rid, { behavior: 'allow', updatedInput: p.input, updatedPermissions: p.req.grant });
        line(dim('  → allowed for this chat'));
      } else respond(m.rid, { behavior: 'allow', updatedInput: p.input });
      return ack();
    }
    case 'restart': {
      if (m.claude !== undefined) {
        if (typeof m.claude !== 'string' || !path.isAbsolute(m.claude) || !executable(m.claude)) return fail('claude must be an absolute path to an executable file');
        CLAUDE = m.claude;
      }
      if (m.addDirs !== undefined) {
        if (!Array.isArray(m.addDirs) || m.addDirs.length > 40 || m.addDirs.some(d => typeof d !== 'string' || !path.isAbsolute(d) || !isDir(d))) return fail('addDirs must be a list of at most 40 existing absolute folders');
        ADD_DIRS.splice(0, ADD_DIRS.length, ...new Set(m.addDirs));
      }
      restart(); if (EXIT_AFTER_RESULT) exitWhenQuiet(); return ack();
    }
    case 'model': {
      if (!MODELS.includes(m.model)) return fail('model must be one of ' + MODELS.join(', '));
      setModel(m.model).then(e => e ? fail(e) : ack());
      return;
    }
    case 'effort': {
      if (!EFFORTS.includes(m.effort)) return fail('effort must be one of ' + EFFORTS.join(', '));
      setEffort(m.effort).then(e => e ? fail(e) : ack());
      return;
    }
    case 'upgrade': {
      if (typeof m.claude !== 'string' || !path.isAbsolute(m.claude) || !executable(m.claude)) return fail('claude must be an absolute path to an executable file');
      return c.write(JSON.stringify({ ev: 'ack', cid: m.cid, when: upgrade(m.claude) }) + '\n');
    }
    default: return fail('unknown op');
  }
}

let sockIno = 0;
function serve() {
  fs.mkdirSync(path.dirname(SOCK), { recursive: true, mode: 0o700 });
  try { fs.unlinkSync(SOCK); } catch {}
  const server = net.createServer(c => {
    clients.add(c);
    c.setEncoding('utf8');
    let buf = '';
    c.on('data', d => {
      buf += d;
      if (buf.length > MAX_LINE) { c.destroy(); return; }
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!l.trim()) continue;
        let m; try { m = JSON.parse(l); } catch { c.write(JSON.stringify({ ev: 'error', error: 'bad json' }) + '\n'); continue; }
        if (m && typeof m === 'object') onClientOp(c, m);
      }
    });
    c.on('error', () => {});
    c.on('close', () => clients.delete(c));
  });
  const mask = process.umask(0o077);
  try { server.listen(SOCK, () => { try { fs.chmodSync(SOCK, 0o600); sockIno = fs.statSync(SOCK).ino; } catch {} }); } finally { process.umask(mask); }
  server.on('error', e => { line(`socket ${SOCK}: ${e.message}`); process.exit(1); });
}
function keepSocket() {
  if (stopping || !sockIno || fs.existsSync(SOCK)) return;
  line(dim(`[${clock()}] socket was removed — listening again`));
  sockIno = 0; try { serve(); } catch (e) { line(`socket ${SOCK}: ${e.message}`); }
}
setInterval(keepSocket, 1000);

function finish() { clockOff(); try { if (fs.statSync(SOCK).ino === sockIno) fs.unlinkSync(SOCK); } catch {} process.exit(0); }
function shutdown() {
  if (stopping) return;
  stopping = true;
  shells.stopAll();
  if (!child) return restarting ? undefined : finish();
  interrupt();
  try { child.stdin.end(); } catch {}
  const c = child;
  setTimeout(() => { try { c.kill('SIGTERM'); } catch {} }, 3000).unref();
  setTimeout(() => { try { c.kill('SIGKILL'); } catch {} finish(); }, 6000).unref();
}
for (const sig of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(sig, shutdown);

function readOnlyPane() {
  if (!process.stdin.isTTY) return;
  let hinted = 0;
  try { process.stdin.setRawMode(true); } catch { return; }
  process.stdin.on('data', () => { const now = Date.now(); if (now - hinted > 10000) { hinted = now; line(dim('(this pane is only a log — type in the dashboard chat)')); } });
  process.stdin.on('error', () => {});
  process.stdin.resume();
}

line(dim(`beast-dash chat session ${NAME}  — type in the dashboard chat, this pane only shows a log`));
readOnlyPane();
clockOff();
loadLost();
serve();
startChild();
const STREAM_ERRORS = ['EPIPE', 'EIO', 'ERR_STREAM_DESTROYED', 'ERR_STREAM_WRITE_AFTER_END'];
process.on('uncaughtException', e => {
  if (e && STREAM_ERRORS.includes(e.code)) return;
  line(`[${clock()}] uncaught: ${e && e.stack || e}`);
  if (child || restarting || S.state === 'exited') return;
  S.error = `cannot start ${CLAUDE}: ${e && e.message}`; ended(null, 'error');
});
