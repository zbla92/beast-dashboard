'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { run, readBody } = require('./util');
const { ALL } = require('./keptsecrets');
const { isBlock } = require('../public/key-shapes');

const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const NAME_RULE = 'the name must be an environment variable name: letters, digits and _, not starting with a digit';
const ID = /^[A-Za-z0-9_-]{16}$/;
const SAFE_ARG = /^[\w@%+=:,./-]+$/;
const HIDDEN = /[\0-\x1f\x7f-\x9f\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\udb40]/;
const ESCAPED = new RegExp(`[\\\\']|${HIDDEN.source}`, 'g');
const ESC = { '\n': '\\n', '\t': '\\t', '\r': '\\r', '\\': '\\\\', "'": "\\'" };
const NOTE_MAX = 500, PATHS_MAX = 64, ARGS_MAX = 64, ARG_MAX = 4096, SECRET_MAX = 65536, PASSWORD_MAX = 1024, FILE_MAX = 1024 * 1024, BODY_MAX = 256 * 1024, HEAD_MAX = 4096, HOPS = 64, ITEMS_MAX = 12;
const mac = process.platform === 'darwin';
const DETACHED = 'detached', IN_CHAT = /\/(tmux-spawn-|run-)[^/\s]*\.(scope|service)/;

const lstat = p => { try { return fs.lstatSync(p); } catch { return null; } };
const real = p => { try { return fs.realpathSync(p); } catch { return null; } };
const escaped = c => ESC[c] || (c.charCodeAt(0) < 0x80 ? `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}` : `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const quote = a => SAFE_ARG.test(a) ? a : HIDDEN.test(a) ? `$'${a.replace(ESCAPED, escaped)}'` : `'${a.replace(/'/g, `'\\''`)}'`;
const commandOf = argv => argv.map(quote).join(' ');
const loopback = a => /^(127\.|::1$|::ffff:127\.)/.test(a || '');
const bare = a => String(a || '').replace(/^::ffff:/, '').replace(/%.*$/, '').toLowerCase();
const hostOwn = a => loopback(bare(a)) || Object.values(os.networkInterfaces()).flat().some(i => bare(i.address) === bare(a));
const hostOf = a => { const x = String(a).replace(/^::ffff:/, ''); return x.includes(':') ? `[${x}]` : x; };
const inside = (dir, root) => { const rel = path.relative(root, dir); return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel); };

function ppidOf(pid) {
  try { const s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); return +s.slice(s.lastIndexOf(')') + 2).split(' ')[1] || 0; } catch { return 0; }
}

function sessionOfPid(pid, panes, ppid = ppidOf) {
  for (let p = pid, hops = 0; p > 1 && hops < HOPS; p = ppid(p), hops++) if (panes.has(p)) return panes.get(p);
  return null;
}

// ss shows no process for a socket of another user (tailscaled) or of sshd (a tunnel), and none for one whose program is already gone.
async function peerPids(sock) {
  const r = await run('ss', ['-tnpeH', 'state', 'connected', 'src', `${hostOf(sock.remoteAddress)}:${sock.remotePort}`, 'dst', `${hostOf(sock.localAddress)}:${sock.localPort}`], { timeout: 4000 });
  const rows = r.ok ? r.stdout.split('\n').filter(Boolean) : [];
  const others = l => /\bino:[1-9]/.test(l) && !IN_CHAT.test(l);
  if (!rows.length || !rows.every(l => /pid=\d/.test(l) || others(l))) return null;
  return [...new Set([...r.stdout.matchAll(/pid=(\d+)/g)].map(m => +m[1]))];
}

function leftTmux(pid) { try { return IN_CHAT.test(fs.readFileSync(`/proc/${pid}/cgroup`, 'utf8')); } catch { return false; } }

async function tmuxPanes() {
  const r = await run('tmux', ['list-panes', '-a', '-F', '#{pane_pid}\t#{session_name}'], { timeout: 3000 });
  if (!r.ok && r.code !== 'ENOENT' && !/no server running|No such file or directory/.test(r.stderr)) return null;
  const panes = new Map();
  if (r.ok) for (const l of r.stdout.split('\n')) { const [pid, name] = l.split('\t'); if (name) panes.set(+pid, name); }
  return panes;
}

function targetOf(folder, file) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || file.includes('\0')) return { error: 'file must be an absolute path' };
  const full = path.resolve(file), base = path.basename(full);
  if (!base) return { error: 'file must name a file' };
  const root = real(folder), dir = real(path.dirname(full));
  if (!root) return { error: `the chat's folder ${folder} is gone` };
  if (!dir) return { error: `the folder ${path.dirname(full)} does not exist` };
  if (!inside(dir, root)) return { error: `${full} is outside the chat's folder ${root}` };
  const target = path.join(dir, base);
  const st = lstat(target);
  if (st && st.isSymbolicLink()) return { error: `${target} is a symlink` };
  if (st && !st.isFile()) return { error: `${target} is not a regular file` };
  return { file: target };
}

function lastLineOf(lines, at) {
  const quote = (lines[at].match(/^[^=]*=\s*(["'])/) || [])[1];
  if (!quote) return at;
  const closes = (l, from) => new RegExp(`(?<!\\\\)${quote}`).test(l.slice(from));
  if (closes(lines[at], lines[at].indexOf(quote) + 1)) return at;
  const end = lines.findIndex((l, i) => i > at && closes(l, 0));
  return end < 0 ? at : end;
}

function withLine(text, name, value) {
  const sets = new RegExp(`^\\s*(export\\s+)?${name}\\s*=`);
  const lines = text ? text.split('\n') : [];
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const at = lines.findIndex(l => sets.test(l));
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!sets.test(lines[i])) { out.push(lines[i]); continue; }
    if (i === at) out.push(`${name}=${value}`);
    i = lastLineOf(lines, i);
  }
  if (at < 0) out.push(`${name}=${value}`);
  return out.join('\n') + '\n';
}

function readPlain(file) {
  const fd = (() => { try { return fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } })();
  if (fd === null) return '';
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw Object.assign(new Error('not a regular file'), { code: 'ENOTFILE' });
    if (st.size > FILE_MAX) throw Object.assign(new Error('file too large'), { code: 'EFBIG' });
    return fs.readFileSync(fd, 'utf8');
  } finally { fs.closeSync(fd); }
}

function valueIn(text, name) {
  const m = [...text.matchAll(new RegExp(`^[ \\t]*(?:export\\s+)?${name}[ \\t]*=(.*)$`, 'gm'))].pop();
  return m && !/^\s*(?:""|'')?\s*$/.test(m[1]) ? m[1].trim() : null;
}

function lineValue(file, name) {
  const value = valueIn(readPlain(file), name);
  if (!value || value.startsWith('#')) return null;
  const quote = /^["']/.test(value) ? value[0] : null;
  return quote && !new RegExp(`(?<!\\\\)${quote}`).test(value.slice(1)) ? null : value;
}

const writeEnv = (file, name, value) => writeEnvAll(file, [{ name, value }]);

function writeEnvAll(file, pairs) {
  const text = pairs.reduce((s, p) => withLine(s, p.name, p.value), readPlain(file));
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${crypto.randomBytes(8).toString('hex')}`);
  try {
    const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
    try { fs.fchmodSync(fd, 0o600); fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

function valueError(value, max) {
  if (typeof value !== 'string' || !value) return 'type a value';
  if (Buffer.byteLength(value, 'utf8') > max) return `the value must be at most ${max} bytes`;
  if (/[\r\n\0]/.test(value)) return 'the value must be one line';
  return null;
}

const oneLine = block => `"${block.replace(/\r?\n/g, '\\n').replace(/"/g, '\\"')}"`;

const ARGV_RULE = `the command must be 1-${ARGS_MAX} arguments of at most ${ARG_MAX} characters`;
const badArgv = argv => !Array.isArray(argv) || !argv.length || argv.length > ARGS_MAX || argv.some(x => typeof x !== 'string' || x.length > ARG_MAX || x.includes('\0')) || !argv[0];

function noteOf(note) {
  if (note === undefined || note === null) return null;
  if (typeof note !== 'string') return undefined;
  return note.replace(/\s+/g, ' ').replace(new RegExp(HIDDEN.source, 'g'), '').trim().slice(0, NOTE_MAX) || null;
}

const visible = s => s.replace(new RegExp(HIDDEN.source, 'g'), escaped);

function cardOf(b, folder) {
  const note = noteOf(b.note);
  if (note === undefined) return { error: 'note must be text' };
  if (b.kind === 'secret') {
    if (typeof b.name !== 'string' || !NAME.test(b.name)) return { error: NAME_RULE };
    const t = targetOf(folder, b.file);
    const why = noteOf(b.rejected);
    if (why === undefined) return { error: 'rejected must be text' };
    if ([why, b.new === true, b.once === true, b.from !== undefined].filter(Boolean).length > 1) return { error: 'give only one of rejected, new, once and from' };
    return t.error ? t : { kind: 'secret', name: b.name, file: t.file, note: why ? noteOf(`The saved value was rejected: ${why}${note ? `. ${note}` : ''}`) : note, about: note, command: null, cwd: null, keep: b.once !== true };
  }
  if (b.kind === 'sudo') {
    const argv = b.argv;
    if (badArgv(argv)) return { error: ARGV_RULE };
    const st = typeof b.cwd === 'string' && path.isAbsolute(b.cwd) ? (() => { try { return fs.statSync(b.cwd); } catch { return null; } })() : null;
    return { kind: 'sudo', name: null, file: null, note, command: commandOf(argv), cwd: st && st.isDirectory() ? b.cwd : folder, keep: false, argv };
  }
  if (b.kind === 'mac') {
    if (badArgv(b.argv)) return { error: ARGV_RULE };
    if (!Array.isArray(b.paths) || !b.paths.length || b.paths.length > PATHS_MAX || b.paths.some(p => typeof p !== 'string' || !p || p.length > ARG_MAX)) return { error: `paths must be 1-${PATHS_MAX} texts of at most ${ARG_MAX} characters` };
    return { kind: 'mac', name: null, file: null, note, command: commandOf(b.argv), cwd: noteOf(typeof b.cwd === 'string' ? b.cwd : null), paths: b.paths.map(visible), keep: false };
  }
  return { error: 'kind must be secret, sudo or mac' };
}

function createSecrets(opts) {
  const o = { timeoutMs: 10 * 60e3, promptWaitMs: 5000, sudo: mac ? 'sudo' : '/usr/bin/sudo', peerPids, panes: tmuxPanes, ppid: ppidOf, leftTmux, sessionOf: () => null, isBot: () => false, askBot: () => null, onChange: () => {}, onAsk: () => {}, ...opts };
  const asks = new Map();

  const changed = () => { try { o.onChange(); } catch {} };
  const fail = (status, error) => ({ status, body: { ok: false, error } });
  const pub = a => ({ id: a.id, kind: a.kind, session: a.session, name: a.name, file: a.file, note: a.note, command: a.command, cwd: a.cwd, paths: a.paths || null, keep: a.keep, all: a.all, others: a.others, at: a.at, expiresAt: a.expiresAt });
  const pending = () => [...asks.values()].map(pub);
  const keyOf = a => JSON.stringify([a.session, a.kind, a.name, a.file, a.command, a.cwd]);
  const line = (res, obj) => { if (!res.destroyed) res.write(JSON.stringify(obj) + '\n'); };
  const say = (a, obj) => { for (const res of a.waiters) line(res, obj); };
  const read = async req => {
    try { const b = await readBody(req, BODY_MAX); return b && typeof b === 'object' && !Array.isArray(b) ? b : null; } catch { return null; }
  };

  async function sessionsOf(req) {
    const pids = await o.peerPids(req.socket);
    if (!pids || !pids.length) return pids;
    const panes = await o.panes();
    return panes && pids.map(p => sessionOfPid(p, panes, o.ppid) || (o.leftTmux(p) ? DETACHED : null));
  }

  async function caller(req) {
    if (mac || !loopback(req.socket.remoteAddress)) return null;
    const names = [...new Set(await sessionsOf(req) || [])];
    if (names.length !== 1 || !names[0]) return null;
    const rec = o.sessionOf(names[0]);
    return rec && rec.cwd ? { session: names[0], folder: rec.cwd } : null;
  }

  const sendersOf = async req => mac || !hostOwn(req.socket.remoteAddress) ? [] : sessionsOf(req);

  async function fromChat(req) {
    const names = await sendersOf(req);
    return !names || names.some(Boolean);
  }

  async function fromBot(req) {
    const names = await sendersOf(req);
    return !names || names.some(n => n === DETACHED || (n && o.isBot(n)));
  }

  function drop(a) {
    clearTimeout(a.timer);
    if (asks.get(a.id) === a) { asks.delete(a.id); changed(); }
  }

  function finish(a, out) {
    if (a.done) return;
    a.done = true;
    clearTimeout(a.timer);
    for (const res of a.waiters) { line(res, out); res.end(); }
  }

  function askForBot(res, json, who, b) {
    const note = noteOf(b.note);
    if (note === undefined) return json(res, 400, { ok: false, error: 'note must be text' });
    const r = (() => { try { return o.askBot(who.session, who.folder, b.name, note); } catch (e) { return { status: e.status || 500, body: { ok: false, error: e.status ? e.message : 'could not ask' } }; } })();
    if (r.status !== 200) return json(res, r.status, r.body);
    res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
    line(res, { state: 'asked', name: r.body.name, bot: r.body.bot });
    res.end();
  }

  const inFile = card => { try { return lineValue(card.file, card.name); } catch { return null; } };
  const keptFor = (card, folder) => { try { return o.kept.get(folder, card.name); } catch { return null; } };

  function choices(card, folder, b) {
    const none = { all: false, others: [] };
    if (!card.keep) return none;
    try {
      const refused = b.rejected ? [inFile(card), keptFor(card, folder)].filter(Boolean) : [];
      return { all: o.kept.forAll(folder, card.name), others: b.new === true ? [] : o.kept.others(folder, card.name, refused) };
    } catch { return none; }
  }

  function heldFor(card, folder, b) {
    if (card.kind !== 'secret' || b.new === true || b.once === true) return null;
    if (b.from !== undefined) {
      const value = o.kept.getFrom(b.from, card.name);
      return value === null ? null : { value, held: 'kept', from: b.from !== ALL };
    }
    const there = inFile(card), kept = keptFor(card, folder);
    if (b.rejected) return kept !== null && there !== null && kept.trim() !== there ? { value: kept, held: 'kept' } : null;
    return there !== null ? { value: there, held: 'file' } : kept !== null ? { value: kept, held: 'kept' } : null;
  }

  function keep(folder, pairs, note, everywhere) {
    try { o.kept.keep(folder, pairs, note, everywhere); return true; } catch (e) { console.error(`secrets: could not keep ${pairs.map(p => p.name).join(', ')}: ${e.message}`); return false; }
  }

  function handOver(res, json, card, folder, found) {
    try { if (found.held === 'kept') writeEnv(card.file, card.name, found.value); } catch (e) { return json(res, 500, { ok: false, error: `could not write ${card.file} (${e.code || 'error'})` }); }
    if (found.from || o.kept.missing(folder, card.name)) keep(folder, [{ name: card.name, value: found.value }], card.about);
    res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
    line(res, { state: 'saved', file: card.file, held: found.held });
    res.end();
  }

  async function manage(req, op) {
    const b = await read(req);
    if (!b) return fail(400, 'bad request body');
    const who = await caller(req);
    if (!who) return fail(403, 'this is not running inside a chat the dashboard runs');
    if (o.isBot(who.session)) return fail(409, 'a bot keeps its keys on its Access tab');
    try {
      if (op === 'list') return { status: 200, body: { ok: true, projects: o.kept.list(who.folder) } };
      if (typeof b.name !== 'string' || !NAME.test(b.name)) return fail(400, NAME_RULE);
      const forgot = o.kept.forget(who.folder, b.name, b.all === true);
      return { status: 200, body: { ok: true, forgot, all: !forgot && o.kept.forAll(who.folder, b.name) } };
    } catch (e) { return fail(500, e.message); }
  }

  async function ask(req, res, json) {
    const b = await read(req);
    if (!b) return json(res, 400, { ok: false, error: 'bad request body' });
    const who = await caller(req);
    if (!who) return json(res, 403, { ok: false, error: mac ? 'cards from a chat need Linux' : 'this is not running inside a chat the dashboard runs, so there is no card to ask on: run it from that chat, or ask the user to set it up themselves' });
    if (b.kind === 'secret' && o.isBot(who.session)) return askForBot(res, json, who, b);
    if (b.kind === 'mac' && o.isBot(who.session)) return json(res, 403, { ok: false, error: 'a bot may not delete files on the Mac outside its copy' });
    const card = cardOf(b, who.folder);
    if (card.error) return json(res, 400, { ok: false, error: card.error });
    if (req.socket.destroyed) return;
    const found = (() => { try { return heldFor(card, who.folder, b); } catch (e) { return e; } })();
    if (found instanceof Error) return json(res, 500, { ok: false, error: found.message });
    if (found) return handOver(res, json, card, who.folder, found);
    if (b.from !== undefined) return json(res, 404, { ok: false, error: `no ${card.name} is kept for ${String(b.from).slice(0, 200)}` });
    const now = Date.now();
    const key = keyOf({ ...card, session: who.session });
    const open = [...asks.values()].find(x => x.key === key);
    const a = open || { ...card, id: crypto.randomBytes(12).toString('base64url'), key, session: who.session, folder: who.folder, at: now, waiters: new Set(), proc: null, done: false, timer: null };
    a.keep = a.keep && card.keep;
    Object.assign(a, choices(a, who.folder, b));
    a.waiters.add(res);
    a.expiresAt = now + o.timeoutMs;
    asks.set(a.id, a);
    res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
    line(res, { state: 'pending', id: a.id });
    clearTimeout(a.timer);
    a.timer = setTimeout(() => { drop(a); finish(a, { state: 'timeout' }); }, o.timeoutMs);
    a.timer.unref();
    res.on('close', () => {
      a.waiters.delete(res);
      if (a.done || a.waiters.size) return;
      a.done = true;
      drop(a);
      if (a.proc) a.proc.kill('SIGTERM');
    });
    changed();
    if (!open) try { o.onAsk(pub(a)); } catch {}
  }

  function runSudo(a, password) {
    const mark = `[bd-sudo ${crypto.randomBytes(8).toString('hex')}]`;
    const hold = { password, head: '' };
    say(a, { state: 'running' });
    const p = spawn(o.sudo, ['-k', '-S', '-p', mark, '--', ...a.argv], { cwd: a.cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    a.proc = p;
    const clean = s => s.split(mark).join('');
    const flush = () => { const t = clean(hold.head); hold.head = ''; if (t) say(a, { err: t }); };
    const close = () => { clearTimeout(wait); if (hold.password === null) return; hold.password = null; p.stdin.end(); };
    const give = () => { clearTimeout(wait); if (hold.password === null) return; p.stdin.end(hold.password + '\n'); hold.password = null; };
    const wait = setTimeout(() => { close(); flush(); }, o.promptWaitMs);
    p.stdin.on('error', () => {});
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stdout.on('data', d => { close(); flush(); say(a, { out: d }); });
    p.stderr.on('data', d => {
      if (hold.password === null) { const t = clean(d); if (t) say(a, { err: t }); return; }
      hold.head += d;
      if (hold.head.includes(mark)) give();
      else if (hold.head.length > HEAD_MAX) close();
      else return;
      flush();
    });
    p.on('error', e => { close(); hold.head = ''; finish(a, { state: 'error', error: e.code === 'ENOENT' ? 'sudo is not installed' : `could not start sudo (${e.code || 'error'})` }); });
    p.on('close', (code, signal) => { close(); flush(); a.proc = null; finish(a, { state: 'exit', code, signal }); });
  }

  async function reply(req, id, op) {
    const names = await sendersOf(req);
    const b = await read(req);
    if (!b) return fail(400, 'bad request body');
    if (!names) return fail(403, 'could not check where this answer comes from');
    if (names.some(Boolean)) return fail(403, 'answer it in the dashboard');
    const a = ID.test(id) ? asks.get(id) : null;
    if (!a) return fail(404, 'this request is no longer open');
    if (op === 'decline') { drop(a); finish(a, { state: 'declined' }); return { status: 200, body: { ok: true, state: 'declined' } }; }
    if (a.kind === 'mac') { drop(a); finish(a, { state: 'allowed' }); return { status: 200, body: { ok: true, state: 'allowed' } }; }
    const other = a.others.find(x => x.project === b.use);
    if (b.use !== undefined && !other) return fail(400, 'this card does not offer that value');
    const value = other ? (() => { try { return o.kept.getFrom(other.project, a.name); } catch { return null; } })() : b.value;
    if (other && value === null) return fail(400, `${a.name} is no longer kept for ${other.name}`);
    const bad = valueError(value, a.kind === 'sudo' ? PASSWORD_MAX : SECRET_MAX);
    if (bad) return fail(400, bad);
    drop(a);
    if (a.kind === 'sudo') { runSudo(a, value); return { status: 200, body: { ok: true, state: 'running' } }; }
    const t = targetOf(a.folder, a.file);
    if (t.file !== a.file) {
      const error = t.error || `${a.file} now leads to ${t.file}`;
      finish(a, { state: 'error', error });
      return fail(500, error);
    }
    try { writeEnv(a.file, a.name, value); } catch (e) {
      const error = `could not write ${a.file} (${e.code || 'error'})`;
      finish(a, { state: 'error', error });
      return fail(500, error);
    }
    const kept = a.keep && keep(a.folder, [{ name: a.name, value }], a.about, b.all === true || other?.project === ALL);
    finish(a, { state: 'saved', file: a.file, kept });
    return { status: 200, body: { ok: true, state: 'saved', file: a.file, kept } };
  }

  async function save(req) {
    const names = await sendersOf(req);
    const b = await read(req);
    if (!b) return fail(400, 'bad request body');
    if (!names) return fail(403, 'could not check where this comes from');
    if (names.some(Boolean)) return fail(403, 'save it in the dashboard');
    const rec = typeof b.session === 'string' ? o.sessionOf(b.session) : null;
    if (!rec || !rec.cwd) return fail(404, 'this chat is gone');
    if (o.isBot(b.session)) return fail(409, 'a bot keeps its keys on its Access tab, save it there');
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length || items.length > ITEMS_MAX || items.some(i => !i || typeof i !== 'object')) return fail(400, `save 1-${ITEMS_MAX} keys at once`);
    if (items.some(i => typeof i.name !== 'string' || !NAME.test(i.name))) return fail(400, NAME_RULE);
    if (new Set(items.map(i => i.name)).size !== items.length) return fail(400, 'every key needs its own name');
    const pairs = items.map(i => ({ name: i.name, value: typeof i.value === 'string' && isBlock(i.value) ? oneLine(i.value) : i.value }));
    const bad = pairs.map(p => valueError(p.value, SECRET_MAX)).find(Boolean);
    if (bad) return fail(400, bad);
    const t = targetOf(rec.cwd, path.join(rec.cwd, '.env'));
    if (t.error) return fail(400, t.error);
    const replace = Array.isArray(b.replace) ? b.replace : [];
    try {
      const text = readPlain(t.file);
      const exists = pairs.filter(p => !replace.includes(p.name) && ![null, p.value].includes(valueIn(text, p.name))).map(p => p.name);
      if (exists.length) return { status: 200, body: { ok: false, exists } };
      writeEnvAll(t.file, pairs);
    } catch (e) { return fail(500, `could not write ${t.file} (${e.code || 'error'})`); }
    return { status: 200, body: { ok: true, state: 'saved', file: t.file, kept: keep(rec.cwd, pairs) } };
  }

  async function handle(req, res, parts, json) {
    if (parts[0] !== 'secret') return false;
    if (req.method !== 'POST') { req.resume(); json(res, 405, { ok: false, error: 'POST only' }); return true; }
    if (parts.length === 2 && parts[1] === 'ask') { await ask(req, res, json); return true; }
    if (parts.length === 2 && parts[1] === 'save') { const r = await save(req); json(res, r.status, r.body); return true; }
    if (parts.length === 2 && (parts[1] === 'list' || parts[1] === 'forget')) { const r = await manage(req, parts[1]); json(res, r.status, r.body); return true; }
    if (parts.length === 3 && (parts[2] === 'answer' || parts[2] === 'decline')) { const r = await reply(req, parts[1], parts[2]); json(res, r.status, r.body); return true; }
    req.resume(); json(res, 404, { ok: false, error: 'not found' });
    return true;
  }

  return { pending, handle, caller, fromChat, fromBot };
}

module.exports = { createSecrets, sessionOfPid, peerPids, ppidOf, targetOf, withLine, writeEnv, commandOf };
