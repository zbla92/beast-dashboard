#!/usr/bin/env node
'use strict';
const net = require('net');
const fs = require('fs');
const path = require('path');
try { fs.writeFileSync('/proc/self/comm', 'beast-chat'); } catch {}
const { spawn } = require('child_process');
const { randomUUID } = require('crypto');
const { describeTool } = require('../lib/tooldesc');
const providers = require('../lib/providers');
const { chatPrompt } = require('../lib/chatprompt');
const guards = require('../lib/guards');
const { createShells } = require('../lib/shells');
const taken = require('../lib/msgid').createTaken();
const pkg = require('../package.json');

const arg = name => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : undefined; };
const SOCK = arg('sock'), CWD = path.resolve(arg('cwd') || process.cwd()), SID = arg('session-id'), START = arg('start');
const ACCOUNT = arg('account') || '', CODEX_HOME = arg('codex-home'), CODEX = arg('codex') || 'codex', NAME = arg('name') || '';
const PERMISSION = arg('permission-mode') || 'bypassPermissions';
const ADD_DIRS = process.argv.flatMap((a, i) => a === '--add-dir' && process.argv[i + 1] ? [process.argv[i + 1]] : []);
const START_MODEL = arg('model') || null, START_EFFORT = arg('effort') || null;
const ACCESSES = arg('accesses') || null, PLAN_ASK = arg('plan-ask') === 'on', MAC = arg('mac') === 'on';
const EXIT_AFTER_RESULT = process.argv.includes('--exit-after-result');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const MODES = {
  bypassPermissions: { sandbox: 'danger-full-access', command: 'accept', file: 'accept' },
  auto: { sandbox: 'workspace-write', command: 'accept', file: 'accept' },
  acceptEdits: { sandbox: 'workspace-write', command: 'ask', file: 'accept' },
  manual: { sandbox: 'workspace-write', command: 'ask', file: 'ask' },
  dontAsk: { sandbox: 'read-only', command: 'reads', file: 'decline' },
  plan: { sandbox: 'read-only', command: 'reads', file: 'decline' },
};
if (!SOCK || !UUID.test(SID || '') || !['new', 'resume'].includes(START) || !path.isAbsolute(CODEX_HOME || '') || !Object.hasOwn(MODES, PERMISSION) || ADD_DIRS.some(d => !path.isAbsolute(d)) || (START_MODEL && !MODEL_ID.test(START_MODEL)) || (START_EFFORT && !EFFORTS.includes(START_EFFORT)) || (ACCESSES && !path.isAbsolute(ACCESSES))) {
  process.stderr.write('usage: codex-runner.js --sock <path> --cwd <dir> --session-id <uuid> --start new|resume --account <id> --codex-home <dir> [--codex <bin>] [--name <tmux name>] [--permission-mode <mode>] [--add-dir <dir>]... [--model <id>] [--effort <level>] [--accesses <profile>] [--plan-ask on] [--exit-after-result]\n');
  process.exit(2);
}

const MAX_LINE = 4 * 1024 * 1024, MAX_TEXT = 200 * 1024, MAX_SEND = 100000, MAX_OUTPUT = 30000;
const EXIT_MS = +process.env.BD_HL_EXIT_MS || 2000, SEEN_MS = +process.env.BD_HL_SEEN_MS || 10000;
const MIN_VERSION = [0, 164, 0], NEXT_VERSION = [0, 165, 0];
const INTERRUPTED = '[Request interrupted by user]';
const READ_ONLY_ACTIONS = ['read', 'listFiles', 'search'];
const MODE = MODES[PERMISSION];

const S = { state: 'starting', since: Date.now(), turn: null, rate: null, ctx: null, model: START_MODEL, effort: START_EFFORT, version: null, error: null, lastResult: null };
const clients = new Set();
const calls = new Map();
const pending = new Map();
const inbox = [], dropped = [];
const run = { child: null, acc: { env: {}, prompt: null, error: null }, files: new Map(), checking: new Set(), blocked: new Map(), subagents: new Map(), threadId: null, turnId: null, stoppedTurn: null, itemId: null, sid: SID, last: null, seq: 0, rpc: 0, childAt: 0, tail: '', restarting: false, stopAsked: false, stopping: false, exitTimer: null, sockIno: 0 };

const dim = s => `\x1b[2m${s}\x1b[0m`;
const line = s => { try { process.stdout.write(s + '\n'); } catch {} };
const clock = () => new Date().toTimeString().slice(0, 8);
const brief = s => String(s).replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 200);
const lstat = p => { try { return fs.lstatSync(p); } catch { return null; } };
const transcriptFile = () => providers.transcriptFile(CWD, run.sid);
const SHELL_WRAP = /^(\S*\/)?(bash|sh|zsh|dash|ksh) -l?c ([\s\S]+)$/;
const ANY_WRAP = /^\S+ (-\S+ )*-\w*c\s/;
function unquote(s) {
  let out = '', i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "'") {
      const end = s.indexOf("'", i + 1);
      if (end < 0) return null;
      out += s.slice(i + 1, end); i = end + 1;
    } else if (c === '"') {
      let j = i + 1;
      while (j < s.length && s[j] !== '"') {
        if (s[j] === '$' || s[j] === '`') return null;
        if (s[j] === '\\' && '"\\$`'.includes(s[j + 1])) j++;
        out += s[j++];
      }
      if (j >= s.length) return null;
      i = j + 1;
    } else if (c === '\\') {
      if (i + 1 >= s.length) return null;
      out += s[i + 1]; i += 2;
    } else if (/[\s$`;&|<>(){}*?~!#]/.test(c)) return null;
    else out += s[i++];
  }
  return out;
}
const unwrap = command => { const m = SHELL_WRAP.exec(command); return (m && unquote(m[3])) ?? command; };
const readable = command => !!command && (!ANY_WRAP.test(command) || unwrap(command) !== command);
const versionOf = userAgent => (/\/(\d+)\.(\d+)\.(\d+)/.exec(userAgent || '') || []).slice(1).map(Number);
const older = (a, b) => { const i = b.findIndex((n, k) => a[k] !== n); return i >= 0 && a[i] < b[i]; };

function snapshot() {
  return { ev: 'snapshot', v: 4, sessionId: run.sid, state: S.state, since: S.since, turn: S.turn, pending: [...pending.values()].map(p => p.req), inbox: inboxList(), dropped: droppedList(),
    rate: S.rate, ctx: S.ctx, model: S.model, effort: S.effort, version: S.version, claude: null, provider: 'codex', app: pkg.version, childAt: run.childAt, caps: [], error: S.error, shells: shells.list(), addDirs: [...ADD_DIRS],
    tasks: [], wake: null, lastResult: S.lastResult, stopTask: false, msgIds: true };
}
const inboxList = () => inbox.map(m => ({ id: m.id, text: m.text, at: m.at }));
const droppedList = () => dropped.map(d => ({ id: d.id, msgId: d.msgId, text: d.text, at: d.at, why: d.why }));
const emitInbox = () => emit({ ev: 'inbox', inbox: inboxList(), dropped: droppedList() });
function emit(o) { const l = JSON.stringify(o) + '\n'; for (const c of clients) c.write(l); }
function setState(state) { if (S.state === state) return; S.state = state; S.since = Date.now(); emit({ ev: 'state', state, since: S.since }); }
function setCtx(ctx) {
  if (S.ctx && S.ctx.used === ctx.used && S.ctx.window === ctx.window) return;
  S.ctx = ctx;
  emit({ ev: 'ctx', ctx });
}

function readEntries() {
  const st = lstat(transcriptFile());
  if (!st || !st.isFile()) return [];
  try {
    const fd = fs.openSync(transcriptFile(), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try { return fs.readFileSync(fd, 'utf8').split('\n').map(l => { try { return l.trim() ? JSON.parse(l) : null; } catch { return null; } }).filter(e => e && typeof e === 'object'); } finally { fs.closeSync(fd); }
  } catch { return []; }
}

function append(entry) {
  providers.projectConversations(CWD);
  const full = { ...entry, uuid: randomUUID(), parentUuid: run.last, sessionId: run.sid, cwd: CWD, timestamp: new Date().toISOString() };
  const fd = fs.openSync(transcriptFile(), fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600);
  try { fs.writeSync(fd, JSON.stringify(full) + '\n'); } finally { fs.closeSync(fd); }
  run.last = full.uuid;
}
function record(entry) { try { append(entry); } catch (e) { S.error = e.message; } }
const recordAssistant = content => record({ type: 'assistant', message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: S.model, content } });

function write(o) { if (run.child) run.child.stdin.write(JSON.stringify(o) + '\n'); }
function request(method, params) {
  if (!run.child) return Promise.reject(new Error('codex is not running'));
  const id = ++run.rpc;
  return new Promise((resolve, reject) => { calls.set(id, { resolve, reject }); write({ id, method, params }); });
}

function sandboxPolicy() {
  if (MODE.sandbox === 'danger-full-access') return { type: 'dangerFullAccess' };
  if (MODE.sandbox === 'workspace-write') return { type: 'workspaceWrite', writableRoots: [CWD, ...ADD_DIRS], networkAccess: true };
  return { type: 'readOnly' };
}
function refuseRules() {
  const dir = path.join(CODEX_HOME, 'rules');
  let files;
  try { files = fs.readdirSync(dir).filter(f => f.endsWith('.rules')); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  if (files.length) throw new Error(`${path.join(dir, files[0])} lets commands run without the guards: move it out of that folder to use this login in a chat`);
}
async function distrusted() {
  const { config } = await request('config/read', {});
  const trusted = Object.entries(config.projects || {}).filter(([, p]) => p.trust_level === 'trusted');
  return Object.fromEntries(trusted.map(([dir]) => [dir, { trust_level: 'untrusted' }]));
}
async function threadParams() {
  refuseRules();
  return { cwd: CWD, model: S.model || undefined, config: { model_reasoning_effort: S.effort || undefined, projects: await distrusted(), 'features.unified_exec_tty': false, 'features.default_mode_request_user_input': true }, approvalPolicy: 'untrusted', sandbox: 'read-only', developerInstructions: chatPrompt(run.acc.prompt, PLAN_ASK, true, MAC) };
}

function adopt(r) {
  run.threadId = r.thread.id;
  if (r.model) S.model = r.model;
  if (r.reasoningEffort) S.effort = r.reasoningEffort;
}

async function startThread(sid = run.sid) {
  const r = await request('thread/start', await threadParams());
  run.sid = sid; run.last = null;
  adopt(r);
  record({ type: 'system', subtype: 'codex_thread', threadId: run.threadId, version: S.version });
}

const recordedThread = () => readEntries().reverse().find(e => e.type === 'system' && e.subtype === 'codex_thread' && typeof e.threadId === 'string');

async function resumeThread() {
  const entry = recordedThread();
  if (!entry) throw new Error(`no Codex conversation to resume in ${path.relative(CWD, transcriptFile())}`);
  adopt(await request('thread/resume', { threadId: entry.threadId, ...await threadParams(), excludeTurns: true }));
}

function accessesForRun() {
  if (!ACCESSES) return { env: {}, prompt: null, error: null };
  try { return { ...require('../lib/accesses').forRun(ACCESSES), error: null }; } catch (e) { return { env: {}, prompt: null, error: `accesses were not loaded: ${e.message}` }; }
}

function childEnv() {
  const env = { ...process.env, CODEX_HOME };
  for (const k of Object.keys(env)) if (k.startsWith('CLAUDE')) delete env[k];
  return env;
}
const shells = createShells({ cwd: CWD, env: childEnv, emit, line });

function startChild() {
  run.acc = accessesForRun();
  if (run.acc.error) line(dim(`[${clock()}] ${run.acc.error}`));
  const p = spawn(CODEX, ['app-server'], { cwd: CWD, env: { ...childEnv(), ...run.acc.env }, stdio: ['pipe', 'pipe', 'pipe'] });
  run.child = p; run.childAt = Date.now(); run.tail = ''; run.checking.clear(); run.blocked.clear(); run.subagents.clear();
  let buf = '';
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', d => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) onChildLine(l); }
    if (buf.length > MAX_LINE) buf = '';
  });
  p.stderr.setEncoding('utf8');
  p.stderr.on('data', d => { run.tail = (run.tail + d).slice(-2000); });
  p.stdin.on('error', () => {});
  p.on('error', e => { if (run.child === p) { S.error = `cannot start ${CODEX}: ${e.message}`; ended('error'); } });
  p.on('exit', (code, sig) => {
    if (run.child !== p) return;
    if (code && run.tail.trim()) S.error = brief(run.tail.trim().split('\n').slice(-3).join(' '));
    ended(sig || String(code));
  });
}

function stopChild(p) {
  try { p.stdin.end(); } catch {}
  p.kill('SIGTERM');
  setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, 3000).unref();
}

function ended(reason) {
  run.child = null; run.threadId = null; run.turnId = null;
  for (const [id, c] of calls) { calls.delete(id); c.reject(new Error('codex exited')); }
  line(dim(`[${clock()}] codex exited (${reason})`) + (S.error ? '  ' + S.error : ''));
  dropRequests(() => true);
  endTurn('exited', reason, true);
  if (!run.stopping && !EXIT_AFTER_RESULT) dropQueued(S.error || 'codex exited');
  setState('exited');
  emit(snapshot());
  if (run.stopping) finish();
  else if (EXIT_AFTER_RESULT) exitWhenQuiet();
}

function giveUp(message) {
  S.error = message;
  line(dim(`[${clock()}] ${message}`));
  if (run.child) { const p = run.child; run.child = null; stopChild(p); }
  ended('error');
}

async function connect(resume) {
  startChild();
  try {
    const init = await request('initialize', { clientInfo: { name: 'beast-dash', title: 'beast-dash', version: pkg.version }, capabilities: { experimentalApi: true } });
    write({ method: 'initialized' });
    const version = versionOf(init.userAgent);
    S.version = version.join('.');
    if (older(version, MIN_VERSION)) return giveUp(`Codex ${S.version} is too old: beast-dash needs 0.164 or newer`);
    if (!older(version, NEXT_VERSION)) line(dim(`[${clock()}] Codex ${S.version} is newer than the tested 0.164`));
    line(dim(`[${clock()}] codex ${resume ? 'resume' : 'new thread'} ${run.sid}  (${ACCOUNT}, ${CWD})`));
    await (resume ? resumeThread() : startThread());
  } catch (e) {
    if (run.child) giveUp(e.message);
    return;
  }
  S.error = null;
  setState(S.turn ? 'working' : 'idle');
  emit(snapshot());
  drain();
}

function beginTurn() {
  if (S.turn) return;
  S.turn = { startedAt: Date.now(), text: '', tools: [] };
  setState('working');
}

function appendText(text) {
  beginTurn();
  if (S.turn.text.length < MAX_TEXT) S.turn.text += text.slice(0, MAX_TEXT - S.turn.text.length);
  emit({ ev: 'delta', text });
}

function startTool(call) {
  if (!S.turn || S.turn.tools.some(t => t.id === call.id)) return;
  const tool = { id: call.id, name: call.name, what: describeTool(call.name, call.input), done: false, at: Date.now() };
  S.turn.tools.push(tool);
  emit({ ev: 'tool', id: tool.id, name: tool.name, what: tool.what, at: tool.at });
  line(dim(`  · ${brief(tool.what)}`));
  recordAssistant([{ type: 'tool_use', id: call.id, name: call.name, input: call.input }]);
}

function finishTool(id, error, content, extra = {}) {
  const tool = S.turn && S.turn.tools.find(t => t.id === id);
  if (!tool || tool.done) return;
  tool.done = true;
  emit({ ev: 'tool-done', id, error });
  record({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: error }] }, ...extra });
}

function callsOf(item) {
  switch (item.type) {
    case 'commandExecution': return [{ id: item.id, name: 'Bash', input: { command: unwrap(item.command) } }];
    case 'fileChange': return item.changes.map((c, n) => ({ id: `${item.id}:${n}`, name: 'Edit', input: { file_path: c.path } }));
    case 'mcpToolCall': return [{ id: item.id, name: `mcp__${item.server}__${item.tool}`, input: item.arguments ?? {} }];
    case 'webSearch': return [{ id: item.id, name: 'WebSearch', input: { query: item.query } }];
    default: return [];
  }
}

function outputOf(item) {
  if (item.aggregatedOutput !== undefined) return String(item.aggregatedOutput || '').slice(0, MAX_OUTPUT);
  const body = item.result || item.error || item.results;
  return body ? JSON.stringify(body).slice(0, MAX_OUTPUT) : '';
}

function patchOf(change) {
  const lines = String(change.diff || '').split('\n');
  const count = mark => lines.filter(l => l.startsWith(mark) && !l.startsWith(mark.repeat(3))).length;
  return { patched: true, add: count('+'), del: count('-'), ...(change.kind && change.kind.type === 'add' ? { type: 'create' } : {}) };
}

function onItemCompleted(item) {
  if (item.type === 'agentMessage') {
    recordAssistant([{ type: 'text', text: item.text }]);
    if (item.delivery === 'async' && item.questions?.length) {
      const questions = item.questions.map(q => ({ question: q.title, options: (q.options || []).map(label => ({ label })), multiSelect: false }));
      askQuestion({ id: 'async-' + item.id, params: { threadId: run.threadId } }, questions, { asyncQuestion: true });
    }
    return;
  }
  if (item.type === 'contextCompaction') return record({ type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'auto' } });
  run.files.delete(item.id);
  const error = (item.status ?? 'completed') !== 'completed' || (item.exitCode ?? 0) !== 0;
  callsOf(item).forEach((call, n) => finishTool(call.id, error, run.blocked.get(item.id) || outputOf(item), item.changes ? { toolUseResult: patchOf(item.changes[n]) } : {}));
}

function onItemStarted(item) {
  if (item.type === 'fileChange') run.files.set(item.id, item);
  for (const call of callsOf(item)) startTool(call);
}

function rateOf(limits) {
  const windows = [limits.primary, limits.secondary].filter(Boolean);
  const session = windows.find(w => w.windowDurationMins === 300);
  const weekly = windows.find(w => w.windowDurationMins === 10080);
  const used = w => Number.isFinite(w?.usedPercent) ? w.usedPercent / 100 : null;
  const resets = windows.map(w => w.resetsAt).filter(Number.isFinite);
  return {
    status: limits.rateLimitReachedType ? 'rejected' : 'allowed',
    fiveHour: used(session), sevenDay: used(weekly),
    fiveHourResetsAt: session?.resetsAt ?? null, sevenDayResetsAt: weekly?.resetsAt ?? null,
    resetsAt: resets.length ? Math.min(...resets) : null,
  };
}

function onError(e) {
  if (e.willRetry) return line(dim(`[${clock()}] ${brief(e.error.message)} (retrying)`));
  S.error = e.error.message;
  line(dim(`[${clock()}] ${brief(S.error)}`));
  if (/usageLimitExceeded/.test(JSON.stringify(e.error.codexErrorInfo))) { S.rate = { ...S.rate, status: 'rejected' }; emit({ ev: 'rate', rate: S.rate }); }
}

function dropRequests(over) {
  for (const [rid, p] of pending) if (over(p)) { pending.delete(rid); emit({ ev: 'resolved', rid }); }
}

function endTurn(subtype, reason, isError, interrupted = false) {
  const turn = S.turn;
  if (!turn) return;
  for (const t of turn.tools) finishTool(t.id, true, '');
  dropRequests(p => p.main && !p.asyncQuestion);
  S.turn = null; run.turnId = null; run.itemId = null; run.stopAsked = false;
  const ms = Date.now() - turn.startedAt;
  const result = { ev: 'result', subtype, reason, ms, tools: turn.tools.length, text: turn.text, truncated: turn.text.length >= MAX_TEXT, isError, end: 'turn', interrupted, wake: null };
  emit(result);
  S.lastResult = { at: Date.now(), end: 'turn', interrupted, isError, subtype, reason, wakeOutcome: null };
  line(dim(`[${clock()}] done (${isError ? brief(reason) : reason}, ${Math.round(ms / 100) / 10}s)`));
  if (subtype !== 'exited') setState('idle');
  if (EXIT_AFTER_RESULT) exitWhenQuiet();
  drain();
}

function onTurnCompleted(turn) {
  if (turn.status === 'interrupted') record({ type: 'user', message: { role: 'user', content: INTERRUPTED } });
  record({ type: 'system', subtype: 'turn_duration', durationMs: Number.isFinite(turn.durationMs) ? turn.durationMs : S.turn ? Date.now() - S.turn.startedAt : 0 });
  if (turn.status === 'completed') endTurn('success', 'completed', false);
  else if (turn.status === 'interrupted') endTurn('error_during_execution', 'interrupted', true, true);
  else endTurn('error_during_execution', (turn.error && turn.error.message) || String(turn.status), true);
}

function onSubagent(method, p) {
  if (method === 'turn/started') {
    const turn = { threadId: p.threadId, turnId: p.turn.id, open: new Set() };
    run.subagents.set(p.threadId, turn);
    if (p.turn.rootTurnId === run.stoppedTurn) stopTurn(turn);
    return;
  }
  if (method === 'item/started' && p.item.type === 'fileChange') run.files.set(p.item.id, p.item);
  if (method === 'item/completed') run.files.delete(p.item.id);
  const turn = run.subagents.get(p.threadId);
  if (!turn) return;
  if (method === 'turn/completed') run.subagents.delete(p.threadId);
  else if (method === 'item/started' && p.item.type === 'commandExecution') turn.open.add(p.item.id);
  else if (method === 'item/completed') turn.open.delete(p.item.id);
}

function onNotification(method, p) {
  if (p.threadId && p.threadId !== run.threadId && method !== 'serverRequest/resolved') return onSubagent(method, p);
  switch (method) {
    case 'turn/started': beginTurn(); return learnTurn(p.turn.id);
    case 'thread/status/changed': if (p.status.type === 'active') beginTurn(); return;
    case 'item/agentMessage/delta':
      beginTurn();
      if (run.itemId && run.itemId !== p.itemId && S.turn.text) { S.turn.text += '\n\n'; emit({ ev: 'block' }); }
      run.itemId = p.itemId;
      appendText(p.delta);
      return;
    case 'item/started': return onItemStarted(p.item);
    case 'item/completed': return onItemCompleted(p.item);
    case 'serverRequest/resolved': run.checking.delete(p.requestId); if (pending.delete(`codex-${p.requestId}`)) emit({ ev: 'resolved', rid: `codex-${p.requestId}` }); return;
    case 'thread/tokenUsage/updated': return setCtx({ used: p.tokenUsage.last.inputTokens + p.tokenUsage.last.outputTokens, window: p.tokenUsage.modelContextWindow });
    case 'account/rateLimits/updated':
      if (!p.rateLimits || (p.rateLimits.limitId && p.rateLimits.limitId !== 'codex')) return;
      S.rate = rateOf(p.rateLimits);
      emit({ ev: 'rate', rate: S.rate, subscription: true });
      return;
    case 'error': return onError(p);
    case 'turn/completed': return onTurnCompleted(p.turn);
  }
}

function ask(m, req, extra = {}) {
  const rid = `codex-${m.id}`, main = m.params.threadId === run.threadId;
  if (main) beginTurn();
  pending.set(rid, { id: m.id, main, req: { rid, ...req, at: Date.now() }, ...extra });
  emit({ ev: 'pending', req: pending.get(rid).req });
  line(`? ${brief(req.kind === 'question' ? req.questions.map(q => q.question).join(' ') : `allow ${req.what}`)}`);
}

function commandRule(actions) {
  if (MODE.command !== 'reads') return MODE.command;
  return actions.length && actions.every(a => READ_ONLY_ACTIONS.includes(a.type)) ? 'accept' : 'decline';
}

const decide = (id, decision) => write({ id, result: { decision } });

async function guardVerdict(p, command) {
  if (p.kind === 'writeStdin' || !readable(p.command)) return { decision: 'ask', reason: 'the guards cannot read this command exactly' };
  return guards.check({ session_id: run.sid, transcript_path: transcriptFile(), cwd: p.cwd || CWD, hook_event_name: 'PreToolUse', permission_mode: PERMISSION,
    tool_name: 'Bash', tool_input: { command }, tool_use_id: p.itemId, ...(p.threadId === run.threadId ? {} : { agent_id: p.threadId }) }, CWD);
}

function block(m, command, reason) {
  const main = m.params.threadId === run.threadId;
  if (main) run.blocked.set(m.params.itemId, reason);
  line(`✗ ${brief(command)}: ${brief(reason)}`);
  if (run.turnId) {
    const text = `The command \`${brief(command)}\`${main ? '' : ' of a subagent'} was blocked before it ran, by a guard and not by the user. ${reason}`;
    request('turn/steer', { threadId: run.threadId, expectedTurnId: run.turnId, input: [{ type: 'text', text }] }).catch(e => line(dim(`[${clock()}] ${brief(e.message)}`)));
  }
  decide(m.id, 'decline');
}

async function onCommandApproval(m) {
  const command = m.params.command && m.params.kind !== 'writeStdin' ? unwrap(m.params.command) : 'input for a running command';
  const rule = commandRule(m.params.commandActions || []);
  if (rule === 'decline' || m.params.turnId === run.stoppedTurn) return decide(m.id, 'decline');
  const network = m.params.networkApprovalContext;
  if (network && !m.params.command) return ask(m, { kind: 'permission', tool: 'Network', what: `Connect to ${network.host}`, ...(m.params.reason ? { reason: m.params.reason } : {}), input: { host: network.host, protocol: network.protocol } });
  const child = run.child;
  run.checking.add(m.id);
  const verdict = await guardVerdict(m.params, command).catch(e => ({ decision: 'ask', reason: e.message }));
  if (run.child !== child || !run.checking.delete(m.id)) return;
  if (verdict.decision === 'deny') return block(m, command, verdict.reason);
  if (rule === 'accept' && !verdict.decision) return decide(m.id, 'accept');
  ask(m, { kind: 'permission', tool: 'Bash', what: describeTool('Bash', { command }), ...(verdict.decision ? { reason: verdict.reason } : {}), input: { command } });
}

function onFileApproval(m) {
  if (m.params.turnId === run.stoppedTurn) return decide(m.id, 'decline');
  if (MODE.file !== 'ask') return write({ id: m.id, result: { decision: MODE.file === 'accept' ? 'accept' : 'decline' } });
  const item = run.files.get(m.params.itemId);
  const changes = item ? item.changes.map(({ path, kind, diff }) => ({ path, kind, diff })) : [];
  const input = { file_path: changes[0] ? changes[0].path : '', ...(changes.length ? { changes } : {}) };
  ask(m, { kind: 'permission', tool: 'Edit', what: describeTool('Edit', input), input });
}

function onQuestion(m) {
  const questions = m.params.questions.map(q => ({ question: q.question, header: q.header, options: q.options || [], multiSelect: false }));
  askQuestion(m, questions, { ids: Object.fromEntries(m.params.questions.map(q => [q.question, q.id])) });
}

function askQuestion(m, questions, extra) {
  ask(m, { kind: 'question', tool: 'AskUserQuestion', what: 'Question', input: { questions }, questions, ...(extra.asyncQuestion ? { async: true } : {}) }, extra);
}

function onChildLine(l) {
  let m; try { m = JSON.parse(l); } catch { return; }
  if (!m || typeof m !== 'object') return;
  try { onChildMessage(m); } catch (e) { line(dim(`[${clock()}] ${brief(e.message)}: ${brief(l)}`)); }
}

function onChildMessage(m) {
  if (m.method && m.id !== undefined) {
    switch (m.method) {
      case 'item/commandExecution/requestApproval': return onCommandApproval(m).catch(e => { line(dim(`[${clock()}] ${brief(e.message)}`)); decide(m.id, 'decline'); });
      case 'item/fileChange/requestApproval': return onFileApproval(m);
      case 'item/tool/requestUserInput': return onQuestion(m);
      default: return write({ id: m.id, error: { code: -32601, message: `beast-dash does not handle ${m.method}` } });
    }
  }
  if (m.method) return onNotification(m.method, m.params || {});
  const call = calls.get(m.id);
  if (!call) return;
  calls.delete(m.id);
  if (m.error) call.reject(new Error(m.error.message || 'codex failed'));
  else call.resolve(m.result || {});
}

function respond(rid, result) {
  const p = pending.get(rid);
  if (!p.asyncQuestion) write({ id: p.id, result });
  pending.delete(rid);
  emit({ ev: 'resolved', rid });
}
const declined = p => p.req.kind === 'question' ? { answers: {} } : { decision: 'decline' };

async function tell(text) {
  if (!S.turn || !run.turnId) return void send(text);
  const { threadId } = run;
  try {
    await request('turn/steer', { threadId, expectedTurnId: run.turnId, input: [{ type: 'text', text }] });
    record({ type: 'user', message: { role: 'user', content: text } });
    line(`> ${brief(text)}`);
  } catch (e) {
    if (run.threadId !== threadId || run.stopping || run.restarting) return e.message;
    send(text);
  }
}

const NO_NOTE = ['The user denied this.', 'The user wants to keep planning.', 'The user dismissed the question without answering.'];
function deny(p, message) {
  const note = typeof message === 'string' ? message.trim().slice(0, 2000) : '';
  respond(p.req.rid, declined(p));
  if (!note || NO_NOTE.includes(note) || p.asyncQuestion) return;
  tell(`Denied${p.main ? '' : ' for a subagent'}: ${brief(p.req.what)}\n\n${note}`).then(error => { if (error) line(dim(`[${clock()}] ${brief(error)}`)); });
}

async function answer(m) {
  const p = pending.get(m.rid);
  if (!p) return 'no such request';
  if (p.sending) return 'answer already in progress';
  if (m.decision === 'deny') deny(p, m.message);
  else if (m.decision !== 'allow') return 'decision must be allow or deny';
  else if (p.req.kind === 'question') {
    const given = m.answers && typeof m.answers === 'object' ? m.answers : {};
    // Async questions are messages, so replies are user input even after the turn ends.
    if (p.asyncQuestion) {
      const text = p.req.questions.map(({ question }) => question + '\n' + String(given[question] ?? '').slice(0, 2000)).join('\n\n');
      if (run.stopping || run.restarting || !run.threadId) return 'codex is not running';
      p.sending = true;
      const error = await tell(text);
      if (error) { p.sending = false; return error; }
      if (pending.has(m.rid)) respond(m.rid);
      return null;
    }
    respond(m.rid, { answers: Object.fromEntries(Object.entries(p.ids).map(([question, id]) => [id, { answers: [String(given[question] ?? '').slice(0, 2000)] }])) });
    line(dim(`  → ${Object.values(given).join(', ')}`));
  } else respond(m.rid, { decision: 'accept' });
  return null;
}

function learnTurn(id) {
  run.turnId = id;
  if (run.stopAsked) { run.stopAsked = false; interrupt(); }
}

async function startTurn({ text, blocks }) {
  const input = [...blocks, { type: 'text', text }];
  S.error = null; run.itemId = null; run.turnId = null; run.stopAsked = false;
  line(`> ${brief(text)}`);
  record({ type: 'user', message: { role: 'user', content: blocks.length ? input : text } });
  beginTurn();
  try {
    const r = await request('turn/start', { threadId: run.threadId, input, model: S.model || undefined, effort: S.effort || undefined,
      approvalPolicy: 'untrusted', approvalsReviewer: 'user', sandboxPolicy: sandboxPolicy(),
      ...(PERMISSION === 'plan' ? { collaborationMode: { mode: 'plan', settings: { model: S.model, reasoning_effort: S.effort } } } : {}) });
    if (!run.turnId) learnTurn(r.turn.id);
  } catch (e) {
    S.error = e.message;
    endTurn('error_during_execution', e.message, true);
  }
}

async function clearThread() {
  dropRequests(p => p.asyncQuestion);
  run.threadId = null;
  try {
    await startThread(randomUUID());
  } catch (e) {
    return giveUp(e.message);
  }
  record({ type: 'user', message: { role: 'user', content: '<command-name>/clear</command-name>' } });
  line(dim(`[${clock()}] new conversation ${run.sid}`));
  emit(snapshot());
  drain();
}

const ready = () => run.threadId && !S.turn && !run.restarting && !run.stopping;
const isClear = text => text.trim() === '/clear';
function begin(m) {
  if (m.typed && dropped.length) { forget(d => m.at > d.lostAt + SEEN_MS); emitInbox(); }
  if (isClear(m.text)) clearThread(); else startTurn(m);
}
function drain() {
  if (!ready() || !inbox.length) return;
  const m = inbox.shift();
  emitInbox();
  begin(m);
}
function forget(over) {
  const gone = dropped.filter(over);
  for (const d of gone) dropped.splice(dropped.indexOf(d), 1);
  return gone;
}
function dropQueued(why) {
  if (!inbox.length) return;
  for (const m of inbox.splice(0)) {
    taken.drop(m.msgId);
    dropped.push({ ...m, msgId: m.msgId || m.id, why, lostAt: Date.now() });
    line(dim(`[${clock()}] not sent (${brief(why)}): ${brief(m.text)}`));
  }
  emitInbox();
}
function send(text, steer, msgId) {
  const again = dropped.some(d => d.msgId === msgId);
  const gone = forget(d => again ? d.msgId === msgId : d.text === text);
  const m = { id: `m-${++run.seq}`, text, at: Date.now(), blocks: isClear(text) ? [] : [...gone.flatMap(d => d.blocks), ...shells.take()], msgId, typed: !!msgId && steer !== false && !again };
  if (ready()) { if (gone.length) emitInbox(); begin(m); }
  else { inbox.push(m); emitInbox(); }
  return m.id;
}

async function stopTurn({ threadId, turnId, open }) {
  try {
    await request('turn/interrupt', { threadId, turnId });
    const items = [...open];
    if (!items.length) return;
    const { data } = await request('thread/backgroundTerminals/list', { threadId });
    await Promise.all(data.filter(c => items.includes(c.itemId)).map(c => request('thread/backgroundTerminals/terminate', { threadId, processId: c.processId })));
  } catch (e) { line(dim(`[${clock()}] ${brief(e.message)}`)); }
}

function interrupt() {
  if (!S.turn) return;
  if (!run.turnId) { run.stopAsked = true; return; }
  for (const [rid, p] of pending) if (!p.asyncQuestion) respond(rid, declined(p));
  for (const id of run.checking) decide(id, 'decline');
  run.checking.clear();
  line(dim(`[${clock()}] interrupt`));
  run.stoppedTurn = run.turnId;
  stopTurn({ threadId: run.threadId, turnId: run.turnId, open: S.turn.tools.filter(t => !t.done).map(t => t.id) });
  for (const turn of run.subagents.values()) stopTurn(turn);
}

async function restart() {
  run.restarting = true;
  const old = run.child;
  run.child = null; run.threadId = null;
  for (const [id, c] of calls) { calls.delete(id); c.reject(new Error('codex restarted')); }
  dropRequests(() => true);
  endTurn('restarted', 'restart', false);
  setState('starting');
  if (old) stopChild(old);
  await connect(true);
  run.restarting = false;
  drain();
}

async function setModel(id) {
  try {
    const hit = (await request('model/list', {})).data.find(x => x.id === id && !x.hidden);
    if (!hit) return `${id} is not a model of this login`;
    S.model = id;
    if (S.effort && !hit.supportedReasoningEfforts.some(e => e.reasoningEffort === S.effort)) S.effort = hit.defaultReasoningEffort;
  } catch (e) { return e.message; }
  line(dim(`[${clock()}] model ${id}`));
  emit(snapshot());
  return null;
}

async function setEffort(level) {
  try {
    const hit = (await request('model/list', {})).data.find(x => x.id === S.model);
    const levels = hit ? hit.supportedReasoningEfforts.map(e => e.reasoningEffort) : [];
    if (!levels.includes(level)) return `effort must be one of ${levels.join(', ')}`;
    S.effort = level;
  } catch (e) { return e.message; }
  line(dim(`[${clock()}] effort ${level}`));
  emit(snapshot());
  return null;
}

function failQueued() {
  if (!inbox.length) return;
  const reason = S.error || 'codex is not running';
  line(dim(`[${clock()}] ${inbox.length} queued message(s) not sent: ${brief(reason)}`));
  inbox.length = 0;
  emitInbox();
  emit({ ev: 'result', subtype: 'error_during_execution', reason, ms: 0, tools: 0, text: '', truncated: false, isError: true, end: 'turn', interrupted: false, wake: null });
  S.lastResult = { at: Date.now(), end: 'turn', interrupted: false, isError: true, subtype: 'error_during_execution', reason, wakeOutcome: null };
}

function exitWhenQuiet() {
  clearTimeout(run.exitTimer);
  run.exitTimer = setTimeout(() => {
    run.exitTimer = null;
    if (run.stopping) return;
    if (S.turn || pending.size || run.restarting || shells.running() || (inbox.length && S.state !== 'exited')) return exitWhenQuiet();
    failQueued();
    line(dim(`[${clock()}] the run is done, ending this session`));
    shutdown();
  }, EXIT_MS);
}

function onClientOp(c, m) {
  const reply = o => c.write(JSON.stringify({ cid: m.cid, ...o }) + '\n');
  const ack = extra => reply({ ev: 'ack', ...extra });
  const fail = error => reply({ ev: 'error', error });
  const done = error => error ? fail(error) : ack();
  switch (m.op) {
    case 'hello': c.write(JSON.stringify(snapshot()) + '\n'); return;
    case 'send': {
      const had = taken.of(m.msgId); if (had) return ack({ id: had, repeat: true });
      if (run.stopping) return fail('runner is stopping');
      const text = typeof m.text === 'string' ? m.text : '';
      if (!text.trim() || text.length > MAX_SEND) return fail(`text must be 1..${MAX_SEND} chars`);
      if (S.state === 'exited' && !recordedThread()) return fail(S.error || 'codex is not running');
      clearTimeout(run.exitTimer);
      const id = send(text, m.steer, m.msgId);
      taken.add(m.msgId, id);
      if (S.state === 'exited') { restart(); if (EXIT_AFTER_RESULT) exitWhenQuiet(); }
      return ack({ id });
    }
    case 'interrupt': interrupt(); return ack();
    case 'answer': return answer(m).then(done, e => fail(e.message));
    case 'restart': restart(); if (EXIT_AFTER_RESULT) exitWhenQuiet(); return ack();
    case 'model': if (typeof m.model !== 'string') return fail('model must be a model id'); setModel(m.model).then(done); return;
    case 'effort': if (typeof m.effort !== 'string') return fail('effort must be a level'); setEffort(m.effort).then(done); return;
    case 'upgrade': return ack({ when: 'next-start' });
    case 'shell': case 'shell-stop': case 'shell-input': case 'shell-drop': {
      if (run.stopping && m.op === 'shell') return fail('runner is stopping');
      const r = shells.op(m);
      return r.error ? fail(r.error) : ack(r);
    }
    case 'stop-task': return fail('no such task');
    default: return fail('unknown op');
  }
}

function serve() {
  fs.mkdirSync(path.dirname(SOCK), { recursive: true, mode: 0o700 });
  try { fs.unlinkSync(SOCK); } catch {}
  const server = net.createServer(c => {
    clients.add(c);
    c.setEncoding('utf8');
    const buf = { text: '' };
    c.on('data', d => {
      buf.text += d;
      if (buf.text.length > MAX_LINE) { c.destroy(); return; }
      for (;;) {
        const i = buf.text.indexOf('\n');
        if (i < 0) break;
        const l = buf.text.slice(0, i); buf.text = buf.text.slice(i + 1);
        if (!l.trim()) continue;
        const m = (() => { try { return JSON.parse(l); } catch { return undefined; } })();
        if (m === undefined) c.write(JSON.stringify({ ev: 'error', error: 'bad json' }) + '\n');
        else if (m && typeof m === 'object') onClientOp(c, m);
      }
    });
    c.on('error', () => {});
    c.on('close', () => clients.delete(c));
  });
  const mask = process.umask(0o077);
  try { server.listen(SOCK, () => { try { fs.chmodSync(SOCK, 0o600); run.sockIno = fs.statSync(SOCK).ino; } catch {} }); } finally { process.umask(mask); }
  server.on('error', e => { line(`socket ${SOCK}: ${e.message}`); process.exit(1); });
}
function keepSocket() {
  if (run.stopping || !run.sockIno || fs.existsSync(SOCK)) return;
  line(dim(`[${clock()}] socket was removed — listening again`));
  run.sockIno = 0; try { serve(); } catch (e) { line(`socket ${SOCK}: ${e.message}`); }
}

function finish() { try { if (fs.statSync(SOCK).ino === run.sockIno) fs.unlinkSync(SOCK); } catch {} process.exit(0); }
function shutdown() {
  if (run.stopping) return;
  run.stopping = true;
  shells.stopAll();
  if (!run.child) return run.restarting ? undefined : finish();
  const p = run.child;
  stopChild(p);
  setTimeout(finish, 4000).unref();
}
for (const sig of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(sig, shutdown);

function readOnlyPane() {
  if (!process.stdin.isTTY) return;
  const hinted = { at: 0 };
  try { process.stdin.setRawMode(true); } catch { return; }
  process.stdin.on('data', () => { const now = Date.now(); if (now - hinted.at > 10000) { hinted.at = now; line(dim('(this pane is only a log — type in the dashboard chat)')); } });
  process.stdin.on('error', () => {});
  process.stdin.resume();
}

if (START === 'resume') { const entries = readEntries(); const last = entries[entries.length - 1]; run.last = last && typeof last.uuid === 'string' ? last.uuid : null; }
line(dim(`beast-dash Codex session ${NAME} (${ACCOUNT}) — type in the dashboard chat, this pane only shows a log`));
readOnlyPane();
serve();
setInterval(keepSocket, 1000);
connect(START === 'resume');
