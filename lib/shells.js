'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const SHELL_MS = +process.env.BD_HL_SHELL_MS || 600000, SHELL_OUT = 64 * 1024, SHELL_PRIV = 30000, SHELL_KEEP = 5, MAX_CMD = 10000, SHELL_QUIET = 1500, MAX_INPUT = 4096;

const dim = s => `\x1b[2m${s}\x1b[0m`;
const strip = s => String(s).replace(/\r\n/g, '\n').replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b[\]P^_][^\x07\x1b]*(\x07|\x1b\\)?|\x1b.?/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f\x80-\x9f]/g, '');
const clean = s => strip(s).replace(/(^|\n)(\s*[>❯])/g, '$1 $2');
const short = (s, n) => s.length > n ? s.slice(0, n) + '…' : s;
const executable = p => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch { return false; } };
const shellBin = () => { const s = process.env.SHELL; return s && path.isAbsolute(s) && executable(s) ? s : '/bin/bash'; };
const signalGroup = (e, sig) => { try { process.kill(-e.proc.pid, sig); } catch {} };
const waiting = e => e.state === 'running' && e.stdinOpen && !e.why && (e.typed || (Date.now() - e.lastOut >= SHELL_QUIET && !e.out.endsWith('\n')));
const pub = e => ({ id: e.id, cmd: e.cmd, state: e.state, code: e.code, at: e.at, end: e.end, out: e.out, cut: e.cut, signal: e.signal, stdin: e.state === 'running' && e.stdinOpen ? 'open' : 'closed', waiting: waiting(e) });

function blocks(e) {
  const priv = st => (st.cut ? `[… ${st.cut} chars cut]\n` : '') + st.text;
  const note = e.state === 'stopped' ? '\nStopped by the user' : e.state === 'timeout' ? `\nTimed out after ${Math.round(SHELL_MS / 1000)} s` : e.signal ? `\nKilled by ${e.signal}` : e.code ? `\nExit code ${e.code}` : '';
  return [{ type: 'text', text: `<bash-input>${e.cmd}</bash-input>` }, { type: 'text', text: `<bash-stdout>${priv(e.stdout)}</bash-stdout><bash-stderr>${priv(e.stderr)}${note}</bash-stderr>` }];
}

function createShells({ cwd, env, emit, line }) {
  const shells = [];
  let seq = 0;
  const list = () => shells.map(pub);
  const finished = () => shells.filter(e => e.state !== 'running');
  const running = () => shells.some(e => e.state === 'running');
  function remove(gone) {
    for (const e of gone) shells.splice(shells.indexOf(e), 1);
    emit({ ev: 'shells', shells: list() });
  }

  function flush(e) {
    clearTimeout(e.flush); e.flush = null;
    const chunk = e.chunk; e.chunk = '';
    if (chunk) emit({ ev: 'shell-out', id: e.id, chunk });
  }
  function quietLater(e) {
    clearTimeout(e.quiet);
    e.quiet = setTimeout(() => { if (e.state === 'running') emit({ ev: 'shell', shell: pub(e) }); }, SHELL_QUIET + 20);
  }
  function addText(e, st, s) {
    if (!s) return;
    const v = st.text + s, o = e.out + s;
    st.cut += Math.max(0, v.length - SHELL_PRIV); st.text = v.slice(-SHELL_PRIV);
    if (o.length > SHELL_OUT) e.cut = true;
    e.out = o.slice(-SHELL_OUT); e.chunk = (e.chunk + s).slice(-SHELL_OUT);
    e.lastOut = Date.now(); quietLater(e);
    if (!e.flush) e.flush = setTimeout(() => flush(e), 250);
  }
  function echoInput(e, text) {
    flush(e);
    const o = e.out + text + '\n';
    if (o.length > SHELL_OUT) e.cut = true;
    e.out = o.slice(-SHELL_OUT);
  }
  function onData(e, k, d) {
    if (e.state !== 'running') return;
    const st = e[k], raw = st.held + d, j = raw.lastIndexOf('\x1b');
    st.held = j >= 0 && raw.length - j < 64 && !/[\x07@-~]/.test(raw.slice(j + 2)) ? raw.slice(j) : '';
    addText(e, st, strip(st.held ? raw.slice(0, j) : raw));
  }

  function end(e, why) {
    if (e.state !== 'running') return;
    for (const k of ['stdout', 'stderr']) { const h = e[k].held; e[k].held = ''; addText(e, e[k], strip(h)); }
    clearTimeout(e.timer); clearTimeout(e.kill); clearTimeout(e.flush); clearTimeout(e.quiet); e.flush = null; e.chunk = '';
    e.state = why || e.why || 'done'; e.code = Number.isInteger(e.exit) ? e.exit : null; e.end = Date.now();
    e.signal = e.state === 'done' ? e.sig || null : null;
    if (e.proc) { try { e.proc.stdout.destroy(); e.proc.stderr.destroy(); } catch {} }
    line(dim(e.state === 'stopped' ? '[stopped]' : e.state === 'timeout' ? '[timed out]' : e.state === 'error' ? '[failed]' : e.signal ? `[killed ${e.signal}]` : `[exit ${e.code === null ? '?' : e.code}]`));
    emit({ ev: 'shell', shell: pub(e) });
    const done = finished();
    if (done.length > SHELL_KEEP) remove(done.slice(0, -SHELL_KEEP));
  }
  function fail(e, err) { if (e.state !== 'running') return; addText(e, e.stderr, strip(`cannot run ${shellBin()}: ${err.message}`)); end(e, 'error'); }
  function kill(e, why) {
    if (e.state !== 'running' || e.why) return;
    e.why = why;
    signalGroup(e, 'SIGTERM');
    e.kill = setTimeout(() => signalGroup(e, 'SIGKILL'), 3000);
  }

  function start(cmd) {
    const e = { id: `s-${++seq}`, cmd, state: 'running', code: null, at: Date.now(), end: null, out: '', cut: false, chunk: '', flush: null, why: null, exit: null, sig: null, signal: null, kill: null, proc: null, timer: null, quiet: null, lastOut: Date.now(), stdinOpen: true, typed: false,
      stdout: { held: '', text: '', cut: 0 }, stderr: { held: '', text: '', cut: 0 } };
    shells.push(e);
    line(clean(`$ ${short(cmd, 400)}`));
    emit({ ev: 'shell', shell: pub(e) });
    quietLater(e);
    try { e.proc = spawn(shellBin(), ['-lc', cmd], { cwd, env: { ...env(), TERM: 'dumb', NO_COLOR: '1' }, stdio: ['pipe', 'pipe', 'pipe'], detached: true }); } catch (err) { fail(e, err); return e.id; }
    const p = e.proc;
    p.stdin.on('error', () => { e.stdinOpen = false; });
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stdout.on('data', d => onData(e, 'stdout', d));
    p.stderr.on('data', d => onData(e, 'stderr', d));
    p.on('error', err => fail(e, err));
    p.on('exit', (code, sig) => { e.exit = code; e.sig = sig; setTimeout(() => end(e), 200); });
    p.on('close', () => end(e));
    e.timer = setTimeout(() => kill(e, 'timeout'), SHELL_MS);
    return e.id;
  }

  function input(e, text, eof) {
    if (!eof && (text.length > MAX_INPUT || /[\x00-\x1f\x7f]/.test(text))) return { error: 'text must be at most 4096 chars without control characters' };
    if (!e.proc || !e.stdinOpen || e.why) return { error: 'the command is not waiting for input' };
    if (eof) { e.stdinOpen = false; e.proc.stdin.end(); } else { echoInput(e, text); e.typed = true; e.proc.stdin.write(text + '\n'); }
    emit({ ev: 'shell', shell: pub(e) });
    return {};
  }

  function op(m) {
    if (m.op === 'shell') {
      const cmd = typeof m.cmd === 'string' ? m.cmd.trim() : '';
      if (!cmd || cmd.length > MAX_CMD) return { error: 'cmd must be 1..10000 chars' };
      if (running()) return { error: 'a command is still running' };
      return { id: start(cmd) };
    }
    const e = shells.find(x => x.id === m.id);
    if (m.op === 'shell-drop') {
      if (!e) return { error: 'no such command' };
      if (e.state === 'running') return { error: 'the command is still running' };
      remove([e]);
      return {};
    }
    if (!e || e.state !== 'running') return { error: 'no such running command' };
    if (m.op === 'shell-input') return input(e, typeof m.text === 'string' ? m.text : '', m.eof === true);
    kill(e, 'stopped');
    return {};
  }

  function take() {
    const done = finished();
    if (done.length) remove(done);
    return done.slice(-SHELL_KEEP).flatMap(blocks);
  }
  const stopAll = () => { for (const e of shells) kill(e, 'stopped'); };
  process.on('exit', () => { for (const e of shells) if (e.state === 'running') signalGroup(e, 'SIGKILL'); });

  return { list, running, op, take, stopAll };
}

module.exports = { createShells, clean, short, executable };
