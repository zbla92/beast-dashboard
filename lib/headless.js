'use strict';
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { run, shq, tdir, sleep, STATE, appVersion } = require('./util');
const { askedOf } = require('./tooldesc');
const { interactive } = require('./mac/shell');
const claude = require('./claude');
const providers = require('./providers');
const specialists = require('./specialists');
const accounts = require('./accounts');
const settings = require('./settings');
const { workOf } = require('../public/shared-chat');

const RUNNER = path.join(__dirname, '..', 'bin', 'headless-runner.js');
const API_RUNNER = path.join(__dirname, '..', 'bin', 'api-runner.js');
const CODEX_RUNNER = path.join(__dirname, '..', 'bin', 'codex-runner.js');
const NAME = /^[A-Za-z0-9_.-]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
let port = 8787, test = false, claudeBin = 'claude';
const START_MS = +process.env.BD_HL_START_MS || 10000, SHELL_OUT = 64 * 1024, SHELL_ID = /^s-\d+$/;
const conns = new Map();
const listeners = [];

function init(opts) { port = opts.port; test = !!opts.test; if (opts.claudeBin) claudeBin = opts.claudeBin; }
function sockDir() {
  const base = process.env.XDG_RUNTIME_DIR && fs.existsSync(process.env.XDG_RUNTIME_DIR) ? process.env.XDG_RUNTIME_DIR : path.join(os.tmpdir(), `beast-dash-${process.getuid()}`);
  const dir = path.join(base, test ? `beast-dash-test-${port}` : 'beast-dash');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.chmodSync(dir, 0o700);
  return dir;
}
const dropSockDir = () => { if (test) try { fs.rmdirSync(sockDir()); } catch {} };
const sockPath = name => path.join(sockDir(), name + '.sock');
const configDir = account => accounts.configDir(account, process.env, settings.get());
const transcriptOf = (cwd, account, sid) => path.join(configDir(account), 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'), sid + '.jsonl');
const apiRunner = extra => !!extra && providers.isApi(extra.provider);
const codexLogin = account => accounts.providerOf(account, settings.get()) === 'codex';
const known = () => [...new Set([...accounts.ids(settings.get()), 'company'])];

function asksForPlan(extra) {
  const s = settings.get();
  return !extra.exitAfterResult && !!s.plans && (s.prefs || {}).planAsk !== 'off';
}

const hasMac = () => !!(settings.get().mac || {}).host;

function runnerArgs(opts) {
  const extra = opts || {}, args = [];
  if (extra.permissionMode && extra.permissionMode !== 'bypassPermissions') args.push('--permission-mode', extra.permissionMode);
  for (const d of extra.addDirs || []) args.push('--add-dir', d);
  if (extra.accesses) args.push('--accesses', extra.accesses);
  if (extra.settings) args.push('--settings', extra.settings);
  if (extra.agent) args.push('--agent', extra.agent);
  if (asksForPlan(extra)) args.push('--plan-ask', 'on');
  if (hasMac()) args.push('--mac', 'on');
  if (extra.model) args.push('--model', extra.model);
  if (extra.effort) args.push('--effort', extra.effort);
  if (extra.exitAfterResult) args.push('--exit-after-result');
  return args;
}

function suggestArgs(name, extra) {
  const o = extra || {};
  return o.settings || o.agent || o.accesses || o.exitAfterResult || o.side || claude.get(name)?.side ? [] : ['--suggest-from', path.join(STATE, 'settings.json')];
}

function apiRunnerCmd(name, cwd, sessionId, start, extra) {
  const args = [process.execPath, API_RUNNER, '--sock', sockPath(name), '--cwd', cwd, '--session-id', sessionId, '--start', start === 'new' ? 'new' : 'resume', '--name', name, '--provider', extra.provider, '--model', String(extra.model || ''), '--keys', providers.keyFile()];
  if (extra.exitAfterResult) args.push('--exit-after-result');
  return `bash -ic ${shq('exec ' + args.map(shq).join(' '))}`;
}

function codexRunnerCmd(name, cwd, account, sessionId, start, extra) {
  const args = [process.execPath, CODEX_RUNNER, '--sock', sockPath(name), '--cwd', cwd, '--session-id', sessionId, '--start', start === 'new' ? 'new' : 'resume', '--account', account, '--codex-home', configDir(account), '--name', name];
  if (extra && extra.permissionMode && extra.permissionMode !== 'bypassPermissions') args.push('--permission-mode', extra.permissionMode);
  for (const d of (extra && extra.addDirs) || []) args.push('--add-dir', d);
  if (extra && extra.accesses) args.push('--accesses', extra.accesses);
  if (asksForPlan(extra || {})) args.push('--plan-ask', 'on');
  if (hasMac()) args.push('--mac', 'on');
  if (extra && extra.model) args.push('--model', extra.model);
  if (extra && extra.effort) args.push('--effort', extra.effort);
  if (extra && extra.exitAfterResult) args.push('--exit-after-result');
  return `${interactive()} ${shq('exec ' + args.map(shq).join(' '))}`;
}

function botOnCodex(account, extra) {
  return codexLogin(account) && !apiRunner(extra) && extra && extra.settings ? { ok: false, status: 409, error: 'a bot runs on a Claude login, not on a Codex login' } : null;
}

function runnerCmd(name, cwd, account, sessionId, start, forkFrom, extra) {
  if (apiRunner(extra)) return apiRunnerCmd(name, cwd, sessionId, start, extra);
  if (codexLogin(account)) return codexRunnerCmd(name, cwd, account, sessionId, start, extra);
  const args = [process.execPath, RUNNER, '--sock', sockPath(name), '--cwd', cwd, '--session-id', sessionId, '--start', start, '--account', account, '--name', name];
  if (start === 'fork') args.push('--fork-from', forkFrom);
  if (account !== 'personal') args.push('--config-dir', configDir(account));   // the runner's env may lack BD_COMPANY_DIR (tmux)
  args.push(...runnerArgs(extra), ...suggestArgs(name, extra));
  if (extra?.side || claude.get(name)?.side) args.push('--side');
  const bin = typeof claudeBin === 'function' ? claudeBin() : claudeBin;
  if (bin && bin !== 'claude') args.push('--claude', bin);
  return `${interactive()} ${shq('exec ' + args.map(shq).join(' '))}`;
}

function findTranscript(cwd, account, sessionId, known) {
  if (!UUID.test(sessionId || '')) return null;
  const root = path.join(configDir(account), 'projects');
  const dir = typeof cwd === 'string' && path.isAbsolute(cwd) && fs.existsSync(cwd) ? path.resolve(cwd) : null;
  const inConfig = typeof known === 'string' && path.basename(known) === sessionId + '.jsonl' && path.dirname(path.dirname(known)) === root;
  if (inConfig && fs.existsSync(known)) return { dir, file: known };
  for (let d = dir; d; d = d === path.dirname(d) ? null : path.dirname(d)) {
    if (fs.existsSync(transcriptOf(d, account, sessionId))) return { dir, file: transcriptOf(d, account, sessionId) };
  }
  let dirs = []; try { dirs = fs.readdirSync(root); } catch {}
  const file = dirs.map(d => path.join(root, d, sessionId + '.jsonl')).find(f => fs.existsSync(f));
  return file ? { dir, file } : null;
}

function locateTranscript(cwd, account, sessionId) {
  if (!UUID.test(sessionId || '') || typeof cwd !== 'string' || !path.isAbsolute(cwd)) return null;
  const all = known();
  for (const acc of all.includes(account) ? [account] : all) {
    for (let d = path.resolve(cwd); d; d = d === path.dirname(d) ? null : path.dirname(d)) {
      const file = transcriptOf(d, acc, sessionId);
      if (fs.existsSync(file)) return { dir: d, file, account: acc };
    }
  }
  return null;
}

function recordAccount(rec) {
  const all = known();
  if (rec && all.includes(rec.account)) return rec.account;
  return (rec && all.find(a => a !== 'personal' && String(rec.tmux || '').endsWith('-' + a))) || null;
}

function lockedOut(cwd, account, sessionId, knownFile) {
  const folder = accounts.folderLogins(cwd, settings.get()), was = recordAccount({ account }) || 'personal';
  if (!folder || folder.accounts.includes(was) || findTranscript(cwd, folder.account, sessionId, knownFile)) return null;
  return { ok: false, status: 409, error: `this conversation is on the ${was} login: hand it off to ${folder.account} first` };
}

function handoffTarget(rec, asked, all) {
  const present = all.filter(a => !codexLogin(a));
  const folder = accounts.folderLogins(rec.cwd, settings.get()), was = recordAccount(rec) || 'personal';
  const lock = folder && folder.accounts.length === 1 ? folder.account : null;
  if (lock && was === lock) return { error: `this chat already uses the ${lock} login` };
  if (folder && asked && !folder.accounts.includes(asked)) return { error: lock ? `this folder always uses the ${lock} login` : `this folder only allows the ${folder.accounts.join(', ')} logins` };
  const choices = folder ? present.filter(a => folder.accounts.includes(a)) : present;
  const to = lock || (asked !== was && choices.includes(asked) ? asked : choices.find(a => a !== was));
  return to && present.includes(to) ? { to, lock } : { error: 'no other login to hand off to' };
}

async function respawn(name, cwd, account, sessionId, forkFrom, extra) {
  if (!NAME.test(name || '') || !UUID.test(sessionId || '') || (forkFrom && !UUID.test(forkFrom))) return { ok: false, error: 'bad session' };
  if (!cwd || !fs.existsSync(cwd)) return { ok: false, error: `directory gone: ${cwd}` };
  const out = !apiRunner(extra) && lockedOut(cwd, account, sessionId);
  if (out) return out;
  account = accounts.pick(account, cwd, settings.get());
  const refused = botOnCodex(account, extra);
  if (refused) return refused;
  const born = () => { try { const s = fs.statSync(sockPath(name)); return s.ino + ':' + s.mtimeMs; } catch { return ''; } };
  const old = born();
  const r = await run('tmux', ['respawn-pane', '-k', '-t', '=' + name + ':', '-c', tdir(cwd), '-e', `BEAST_DASH_PORT=${port}`, runnerCmd(name, cwd, account, sessionId, forkFrom ? 'fork' : 'resume', forkFrom, extra)]);
  if (!r.ok) return { ok: false, error: r.stderr.trim() || 'tmux failed' };
  for (let i = 0; i < 50 && (!born() || born() === old); i++) await sleep(200);
  forget(name);
  return { ok: true, name, account, sessionId };
}

async function launch(name, cwd, account, opts = {}) {
  if (!NAME.test(name || '')) return { ok: false, error: 'bad session name' };
  if (!opts.specialist && specialists.inBotRoot(cwd)) return { ok: false, status: 409, error: specialists.BOT_STAYS };
  if (!cwd || !fs.existsSync(cwd)) return { ok: false, error: `directory gone: ${cwd}` };
  const has = (await run('tmux', ['has-session', '-t', '=' + name])).ok;
  if (has && !opts.replace) return { ok: true, name, existed: true, mode: 'chat' };
  const start = opts.start === 'resume' || opts.start === 'fork' ? opts.start : 'new';
  if (start === 'fork' && !UUID.test(opts.forkFrom || '')) return { ok: false, error: 'no conversation id to fork' };
  const sessionId = UUID.test(opts.sessionId || '') ? opts.sessionId : start !== 'resume' ? crypto.randomUUID() : null;
  if (!sessionId) return { ok: false, error: 'no conversation id to resume' };
  const out = start === 'resume' && !apiRunner(opts.runner) && lockedOut(cwd, account, sessionId, opts.transcriptPath);
  if (out) return out;
  account = accounts.pick(account, cwd, settings.get());
  const refused = botOnCodex(account, opts.runner);
  if (refused) return refused;
  const cmd =runnerCmd(name, cwd, account, sessionId, start, opts.forkFrom, opts.side ? { ...opts.runner, side: true } : opts.runner);
  const born = () => { try { const s = fs.statSync(sockPath(name)); return s.ino + ':' + s.mtimeMs; } catch { return ''; } };
  const old = has ? born() : '';
  const r = await run('tmux', has ? ['respawn-pane', '-k', '-t', '=' + name + ':', '-c', tdir(cwd), '-e', `BEAST_DASH_PORT=${port}`, cmd] : ['new-session', '-d', '-s', name, '-x', '220', '-y', '50', '-c', tdir(cwd), '-e', `BEAST_DASH_PORT=${port}`, cmd]);
  if (!r.ok) return { ok: false, error: r.stderr.trim() || 'tmux failed', name };
  if (has) { for (let i = 0; i < 50 && (!born() || born() === old); i++) await sleep(200); forget(name); }
  const transcriptPath = apiRunner(opts.runner) || codexLogin(account) ? providers.transcriptFile(cwd, sessionId) : (start === 'resume' && findTranscript(cwd, account, sessionId, opts.transcriptPath)?.file) || transcriptOf(cwd, account, sessionId);
  claude.markChat(name, { cwd, account, sessionId, transcriptPath, firstPrompt: opts.firstPrompt, forkFrom: start === 'fork' ? opts.forkFrom : null, ...(opts.specialist ? { specialist: opts.specialist, runner: opts.runner || null } : {}), ...(opts.side ? { side: opts.side, runner: opts.runner || null } : {}) });
  return { ok: true, name, existed: false, account, mode: 'chat', sessionId, transcriptPath };
}

const chatBase = s => String(s).replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^spec-/, 'spec_');
async function start(project, account, opts = {}) {
  const base = chatBase(opts.base || project.dirName);
  account = accounts.pick(account, opts.cwd || project.path, settings.get());
  const suffix = account === 'personal' ? '' : '-' + account;
  let name = `claude-${base}${suffix}`, n = 2;
  while ((await run('tmux', ['has-session', '-t', '=' + name])).ok || claude.get(name)) name = `claude-${base}-${n++}${suffix}`;
  return launch(name, opts.cwd || project.path, account, { start: 'new' });
}

const pad = n => String(n).padStart(2, '0');
async function chatName(d, account, taken) {
  const base = `claude-chat-${String(d.getFullYear()).slice(2)}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
  const suffix = account === 'personal' ? '' : '-' + account;
  for (let n = 1; n < 100; n++) { const name = base + (n > 1 ? '-' + n : '') + suffix; if (!(await taken(name))) return name; }
  return null;
}

let chatQueue = Promise.resolve();
function launchChat(cwd, account, text, opts = { start: 'new' }) {
  const job = chatQueue.then(async () => {
    for (let tries = 0; tries < 3; tries++) {
      const name = await chatName(new Date(), account, async n => !!claude.get(n) || (await run('tmux', ['has-session', '-t', '=' + n])).ok);
      if (!name) return { ok: false, error: 'no free chat name' };
      const r = await launch(name, cwd, account, { ...opts, firstPrompt: text });
      if (!r.ok || !r.existed) return r;
    }
    return { ok: false, error: 'no free chat name' };
  });
  chatQueue = job.catch(() => {});
  return job;
}

async function waitForRunner(name) {
  const deadline = Date.now() + START_MS;
  while (Date.now() < deadline) { if (fs.existsSync(sockPath(name))) return { up: true }; await sleep(200); }
  if ((await run('tmux', ['has-session', '-t', '=' + name])).ok) return { up: false, starting: true };
  claude.forget(name);
  return { up: false, starting: false };
}

async function startChat(cwd, account, text, runner) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: 'empty message' };
  if (text.length > 100000) return { ok: false, error: 'message too long (100 000 chars max)' };
  account = accounts.pick(account, cwd, settings.get());
  const r = await launchChat(cwd, account, text, { start: 'new', runner });
  if (!r.ok) return r;
  const name = r.name;
  for (let i = 0; i < 50 && !fs.existsSync(sockPath(name)); i++) await sleep(200);
  let s = await send(name, text);
  if (!s.ok && s.error === 'chat runner is not reachable') { await sleep(1000); s = await send(name, text); }
  return { ok: true, name, sessionId: r.sessionId, cwd, account, sent: s.ok, ...(s.ok ? {} : { error: s.error }) };
}

async function startEmptyChat(cwd, account, runner) {
  account = accounts.pick(account, cwd, settings.get());
  const r = await launchChat(cwd, account, null, { start: 'new', runner });
  if (!r.ok) return r;
  const up = await waitForRunner(r.name);
  if (!up.up && !up.starting) return { ok: false, error: 'the chat did not start' };
  return { ok: true, name: r.name, sessionId: r.sessionId, cwd, account, empty: true };
}

async function forkChat(src, extra = {}) {
  if (!src || !UUID.test(src.sessionId || '')) return { ok: false, error: 'this session has no conversation to fork yet' };
  if (!src.cwd || !fs.existsSync(src.cwd)) return { ok: false, error: `directory gone: ${src.cwd}` };
  const account = accounts.pick(src.account, src.cwd, settings.get());
  let cwd = path.resolve(src.cwd);
  const found = locateTranscript(cwd, account, src.sessionId);
  if (!found) return { ok: false, error: 'no conversation to fork was found for this session' };
  cwd = found.dir;
  const r = await launchChat(cwd, account, src.firstPrompt || null, { start: 'fork', forkFrom: src.sessionId, ...extra });
  if (!r.ok) return r;
  const runner = await waitForRunner(r.name);
  if (!runner.up && !runner.starting) return { ok: false, error: 'the chat did not start' };
  return { ok: true, name: r.name, sessionId: r.sessionId, cwd, account };
}

const withAsked = req => req.kind === 'question' && (req.tool === 'ExitPlanMode' || (req.questions || []).length) ? req : { ...req, what: askedOf(req.tool, req.input) };

const turnOf = snap => snap.turn || (snap.turn = { startedAt: workOf(snap).since || Date.now(), text: '', tools: [] });

function apply(snap, o) {
  switch (o.ev) {
    case 'state': snap.state = o.state; snap.since = o.since; if (o.state === 'working') snap.suggestion = null; break;
    case 'suggestion': snap.suggestion = o.suggestion; break;
    case 'delta': { const t = turnOf(snap); if (t.text.length < 200 * 1024) t.text += o.text; break; }
    case 'block': if (snap.turn && snap.turn.text) snap.turn.text += '\n\n'; break;
    case 'tool': turnOf(snap).tools.push({ id: o.id, name: o.name, what: o.what, done: false, at: o.at }); break;
    case 'tool-done': { const t = snap.turn && snap.turn.tools.find(x => x.id === o.id); if (t) t.done = true; break; }
    case 'pending': snap.pending = [...snap.pending.filter(p => p.rid !== o.req.rid), o.req]; break;
    case 'resolved': snap.pending = snap.pending.filter(p => p.rid !== o.rid); break;
    case 'result': snap.turn = null; snap.lastResult = { at: Date.now(), end: o.end || 'turn', interrupted: !!o.interrupted, isError: !!o.isError, subtype: o.subtype, reason: o.reason, wakeOutcome: o.wake ? o.wake.outcome : null }; break;
    case 'tasks': if (Array.isArray(o.tasks)) snap.tasks = o.tasks.map(x => ({ ...x })); break;
    case 'wake': snap.wake = o.wake || null; break;
    case 'rate': snap.rate = o.rate; break;
    case 'ctx': snap.ctx = o.ctx; break;
    case 'inbox': snap.inbox = o.inbox; snap.dropped = o.dropped || []; break;
    case 'shell': { const l = snap.shells || (snap.shells = []), i = l.findIndex(x => x.id === o.shell.id); if (i >= 0) l[i] = { ...o.shell }; else l.push({ ...o.shell }); break; }
    case 'shell-out': { const e = (snap.shells || []).find(x => x.id === o.id); if (e) { const v = e.out + o.chunk; if (v.length > SHELL_OUT) e.cut = true; e.out = v.slice(-SHELL_OUT); e.waiting = false; } break; }
    case 'shells': snap.shells = o.shells.map(x => ({ ...x })); break;
  }
}

class Conn {
  constructor(name) { this.name = name; this.sock = null; this.snap = null; this.subs = new Set(); this.waiting = new Map(); this.seq = 0; this.ready = null; this.retry = null; this.wanted = Date.now(); this.heardAt = 0; }
  connect() {
    if (this.ready) return this.ready;
    this.ready = new Promise(resolve => {
      const s = net.connect(sockPath(this.name));
      let buf = '', done = false;
      const finish = ok => { if (!done) { done = true; resolve(ok); } };
      const timer = setTimeout(() => { s.destroy(); finish(false); }, 2000);
      s.setEncoding('utf8');
      s.on('connect', () => { this.sock = s; s.write('{"op":"hello"}\n'); });
      s.on('data', d => {
        buf += d;
        if (buf.length > 8 * 1024 * 1024) { s.destroy(); return; }
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const l = buf.slice(0, i); buf = buf.slice(i + 1);
          let o; try { o = JSON.parse(l); } catch { continue; }
          this.heardAt = Date.now();
          if (o.ev === 'ack' || o.ev === 'error') { const w = this.waiting.get(o.cid); if (w) { this.waiting.delete(o.cid); w(o); } if (o.cid) continue; }
          if (o.ev === 'pending') o.req = withAsked(o.req);
          if (o.ev === 'snapshot') { o.pending = (o.pending || []).map(withAsked); this.snap = o; clearTimeout(timer); finish(true); }
          else if (this.snap) apply(this.snap, o);
          for (const fn of this.subs) { try { fn(o); } catch {} }
          if (['state', 'pending', 'resolved', 'result', 'snapshot', 'inbox', 'tasks', 'wake', 'rate'].includes(o.ev)) for (const fn of listeners) { try { fn(this.name, o); } catch {} }
          if (o.ev === 'state' && o.state === 'exited' && this.sock === s) s.write('{"op":"hello"}\n');
        }
      });
      s.on('error', () => {});
      s.on('close', () => {
        clearTimeout(timer); finish(false);
        if (this.sock === s) this.sock = null;
        this.ready = null;
        for (const [cid, w] of this.waiting) { this.waiting.delete(cid); w({ ev: 'error', cid, error: 'runner went away' }); }
        if (this.snap && !this.snap.stale) for (const fn of listeners) { try { fn(this.name, { ev: 'gone' }); } catch {} }
        if (this.snap) { this.snap = { ...this.snap, stale: true }; for (const fn of this.subs) { try { fn({ ev: 'gone' }); } catch {} } }
        this.scheduleRetry();
      });
    });
    return this.ready;
  }
  scheduleRetry() {
    if (this.retry || (!this.subs.size && Date.now() - this.wanted > 60000)) return;
    this.retry = setTimeout(() => { this.retry = null; this.connect(); }, 1000);
    this.retry.unref();
  }
  async request(op) {
    this.wanted = Date.now();
    if (!(await this.connect()) || !this.sock) return { ok: false, error: 'chat runner is not reachable' };
    const cid = 'h' + ++this.seq;
    const reply = new Promise(resolve => { this.waiting.set(cid, resolve); setTimeout(() => { if (this.waiting.delete(cid)) resolve({ ev: 'error', error: 'runner did not answer' }); }, 5000); });
    this.sock.write(JSON.stringify({ ...op, cid }) + '\n');
    const r = await reply;
    return r.ev === 'ack' ? { ok: true, ...(r.when ? { when: r.when } : {}), ...(r.id ? { id: r.id } : {}), ...(r.repeat ? { repeat: true } : {}) } : { ok: false, error: r.error || 'failed' };
  }
  close() { clearTimeout(this.retry); this.retry = null; this.subs.clear(); this.wanted = 0; if (this.sock) this.sock.destroy(); }
}

function conn(name) { let c = conns.get(name); if (!c) { c = new Conn(name); conns.set(name, c); } return c; }
function watch(names) {
  const live = new Set(names);
  for (const n of live) { const c = conn(n); c.wanted = Date.now(); if (!c.sock && !c.retry) c.connect(); }
  for (const [n, c] of conns) if (!live.has(n) && !c.subs.size) { c.close(); conns.delete(n); }
}
function live(name) { const c = conns.get(name); return c && c.snap ? c.snap : null; }
function heardAt(name) { return conns.get(name)?.heardAt || 0; }
function subscribe(name, fn) { const c = conn(name); c.subs.add(fn); c.wanted = Date.now(); c.connect(); return () => c.subs.delete(fn); }
function onEvent(fn) { listeners.push(fn); }

async function send(name, text, max = 100000, deadline = null, steer, msgId) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: 'empty message' };
  if (text.length > max) return { ok: false, error: `message too long (${max} chars max)` };
  return conn(name).request({ op: 'send', text, ...(deadline ? { deadline } : {}), ...(steer === false ? { steer } : {}), ...(msgId ? { msgId } : {}) });
}
const interrupt = name => conn(name).request({ op: 'interrupt' });
async function answer(name, rid, decision, answers, message, scope) {
  if (typeof rid !== 'string' || !rid || rid.length > 200) return { ok: false, error: 'bad request id' };
  if (decision !== 'allow' && decision !== 'deny') return { ok: false, error: 'bad decision' };
  if (scope != null && (scope !== 'session' || decision !== 'allow')) return { ok: false, error: 'bad scope' };
  const op = { op: 'answer', rid, decision, ...(scope ? { scope } : {}) };
  if (answers && typeof answers === 'object' && !Array.isArray(answers)) op.answers = Object.fromEntries(Object.entries(answers).slice(0, 20).map(([k, v]) => [String(k).slice(0, 2000), String(v).slice(0, 2000)]));
  if (typeof message === 'string') op.message = message.slice(0, 2000);
  return conn(name).request(op);
}
async function shell(name, cmd) {
  if (typeof cmd !== 'string' || !cmd.trim() || cmd.trim().length > 10000) return { ok: false, error: 'command must be 1..10000 chars' };
  const r = await conn(name).request({ op: 'shell', cmd: cmd.trim() });
  return ['unknown op', '! commands are not available in Codex chats'].includes(r.error) ? { ok: false, error: 'this chat started before ! commands existed: use New chat here, or run it in a terminal' } : r;
}
const badShellId = id => typeof id !== 'string' || !SHELL_ID.test(id);
const shellStop = async (name, id) => badShellId(id) ? { ok: false, error: 'bad command id' } : conn(name).request({ op: 'shell-stop', id });
const shellInput = async (name, id, text, eof) => badShellId(id) ? { ok: false, error: 'bad command id' } : conn(name).request({ op: 'shell-input', id, ...(eof ? { eof: true } : { text: typeof text === 'string' ? text : '' }) });
const shellDrop = async (name, id) => badShellId(id) ? { ok: false, error: 'bad command id' } : conn(name).request({ op: 'shell-drop', id });
const TASK_ID = /^[A-Za-z0-9_-]{1,100}$/;
async function stopTask(name, id) {
  if (typeof id !== 'string' || !TASK_ID.test(id)) return { ok: false, status: 400, error: 'bad task id' };
  const L = await status(name);
  if (!L) return { ok: false, status: 409, error: 'chat runner is not reachable' };
  if (L.stopTask !== true) return { ok: false, status: 409, error: 'this chat started before background tasks could be stopped' };
  if (!Array.isArray(L.tasks) || !L.tasks.some(t => t.id === id && !t.owed)) return { ok: false, status: 409, error: 'no such background task' };
  const r = await conn(name).request({ op: 'stop-task', id });
  return r.ok ? { ok: true, status: 200 } : { ok: false, status: 409, error: r.error };
}
const restart = name => conn(name).request({ op: 'restart' });
const setModel = (name, model) => conn(name).request({ op: 'model', model });
const setEffort = (name, effort) => conn(name).request({ op: 'effort', effort });
const upgrade = (name, bin) => conn(name).request({ op: 'upgrade', claude: bin });
const VER = /^\d+\.\d+\.\d+$/;
function liveVersion(L, onPath) {
  if (!L || L.stale) return null;
  if (L.version) return L.version;
  const bin = typeof L.claude === 'string' ? L.claude : '';
  if (path.isAbsolute(bin)) return VER.test(path.basename(bin)) ? path.basename(bin) : null;
  return bin === 'claude' && VER.test(onPath || '') ? onPath : null;
}

const oldCodexRunner = L => !!L && !L.stale && L.provider === 'codex' && L.app !== appVersion();

async function restartChat(name, rec, bin, addDirs) {
  if (!NAME.test(name || '') || rec?.mode !== 'chat') return { ok: false, error: 'not a chat session' };
  const L = await status(name);
  const t0 = Date.now();
  let sessionId;
  const folder = accounts.folderLogins(rec.cwd, settings.get());
  const old = oldCodexRunner(L);
  if (L && L.v >= 2 && !old && (!folder || folder.accounts.includes(recordAccount(rec) || 'personal') || apiRunner(rec.runner))) {
    const r = await conn(name).request({ op: 'restart', ...(bin ? { claude: bin } : {}), ...(addDirs ? { addDirs } : {}) });
    if (!r.ok) return r;
    sessionId = UUID.test(L.sessionId || '') ? L.sessionId : rec.sessionId;
  } else {
    sessionId = claude.conversationOf(rec);
    if (!UUID.test(sessionId || '')) return { ok: false, error: 'no conversation id to resume' };
    const account = recordAccount(rec) || 'personal';
    const own = apiRunner(rec.runner) || codexLogin(account);
    const tr = own ? null : locateTranscript(rec.cwd, account, sessionId);
    const forkFrom = !tr && sessionId === rec.sessionId && UUID.test(rec.forkFrom || '') ? rec.forkFrom : null;
    const cwd = tr ? tr.dir : rec.cwd, acc = tr ? tr.account : account;
    const r = await respawn(name, cwd, acc, sessionId, forkFrom, rec.runner || old ? { ...rec.runner, ...(old ? { model: L.model, effort: L.effort } : {}), ...(addDirs ? { addDirs } : {}) } : null);
    if (!r.ok) return r;
    const file = own ? providers.transcriptFile(cwd, sessionId) : tr && r.account === acc ? tr.file : findTranscript(cwd, r.account, sessionId)?.file || transcriptOf(cwd, r.account, sessionId);
    claude.markChat(name, { cwd, account: r.account, sessionId, transcriptPath: file, forkFrom });
  }
  if (addDirs) claude.setRunner(name, { ...(rec.runner || {}), addDirs });
  for (let i = 0; i < 60; i++) {
    const snap = await status(name);
    if (snap && snap.childAt >= t0) return snap.state === 'exited' ? { ok: false, error: snap.error || 'claude exited right after the restart' } : { ok: true, name, resumed: sessionId, live: snap };
    await sleep(250);
  }
  return { ok: false, error: 'claude did not start again within 15 s' };
}

async function status(name) { const c = conn(name); c.wanted = Date.now(); await c.connect(); return c.snap && !c.snap.stale ? c.snap : null; }
function forget(name) {
  const c = conns.get(name); if (!c) return;
  for (const fn of c.subs) { try { fn({ ev: 'gone', forgotten: true }); } catch {} }
  c.close(); conns.delete(name);
}

module.exports = { init, dropSockDir, apply, chatBase, launch, runnerArgs, suggestArgs, waitForRunner, respawn, restartChat, oldCodexRunner, liveVersion, findTranscript, locateTranscript, recordAccount, handoffTarget, start, startChat, startEmptyChat, forkChat, chatName, live, heardAt, status, forget, watch, subscribe, onEvent, send, interrupt, answer, shell, shellStop, shellInput, shellDrop, stopTask, restart, upgrade, setModel, setEffort, sockPath, transcriptOf };
