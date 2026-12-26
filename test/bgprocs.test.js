const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');
const { createBgProcs } = require('../lib/bgprocs');
const { waitingOn, holds, MAX_WAIT, GUESS_WAIT } = require('../lib/donepush');

const rig = (tasks, parents) => createBgProcs({ read: () => new Map(tasks), parent: pid => parents[pid] || 0 });
const kinds = (b, ids) => ids.map(id => b.kindOf(id));
const shell = (id, startedAt, extra = {}) => ({ id, kind: 'shell', description: id, startedAt, awaited: false, ...extra });
const chat = tasks => ({ v: 4, state: 'idle', inbox: [], pending: [], tasks });
const asked = { askedAt: 1000, stopAt: 2000 };

test('a command whose process tree listens on a port is a server, the others are work', () => {
  const b = rig([[10, 'dev'], [11, 'dev'], [20, 'wait']], { 12: 11, 11: 10, 10: 5, 20: 5 });
  b.refresh(['dev', 'wait'], [{ port: 3000, pid: 12 }, { port: 22, pid: null }, { port: 5432, pid: 900 }]);
  assert.deepStrictEqual(kinds(b, ['dev', 'wait']), ['server', 'work']);
});

test('a command without a process of its own stays unknown, and one that ended is forgotten', () => {
  const b = rig([[10, 'job']], {});
  b.refresh(['job', 'elsewhere'], []);
  assert.deepStrictEqual(kinds(b, ['job', 'elsewhere']), ['work', null]);
  b.refresh([], []);
  assert.deepStrictEqual(kinds(b, ['job']), [null]);
});

test('a loop in the parent chain does not hang the lookup', () => {
  const b = rig([[10, 'job']], { 30: 31, 31: 30 });
  b.refresh(['job'], [{ port: 80, pid: 30 }]);
  assert.strictEqual(b.kindOf('job'), 'work');
});

test('an unmarked command from this prompt holds the chat while it works, a server never does', () => {
  const kindOf = id => ({ dev: 'server', deploy: 'work', old: 'work' })[id] || null;
  const tasks = [shell('dev', 1500), shell('deploy', 1500), shell('old', 500), shell('unknown', 1500), { ...shell('mon', 1500), kind: 'monitor' }];
  const w = waitingOn(asked, chat(tasks), 3000, MAX_WAIT, kindOf);
  assert.deepStrictEqual(w.shells.map(t => [t.id, t.guessed]), [['deploy', true]]);
  assert.deepStrictEqual(w.servers.map(t => t.id), ['dev']);
  assert.strictEqual(holds(waitingOn(asked, chat([shell('dev', 1500)]), 3000, MAX_WAIT, kindOf)), false);
});

test('a guessed command lets go after 30 minutes, a marked one never does, not even when it listens', () => {
  const kindOf = id => id === 'job' ? 'work' : 'server';
  const tasks = [shell('job', 1500), shell('marked', 1500, { awaited: true })];
  const ids = now => waitingOn(asked, chat(tasks), now, MAX_WAIT, kindOf).shells.map(t => t.id);
  assert.deepStrictEqual(ids(2000 + GUESS_WAIT), ['job', 'marked']);
  assert.deepStrictEqual(ids(2001 + GUESS_WAIT), ['marked']);
});

test('the server looks at unmarked and moved commands, never at ones named with bd-wait', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const tasks = [shell('plain', 1), shell('named', 1, { awaited: true }), shell('moved', 1, { awaited: true, moved: true })];
  let asked = null;
  const look = vm.runInNewContext(`(${src.match(/^function lookAtCommands[\s\S]*?\n\}/m)[0]})`, { claude: { get: () => null }, terminalRoster: () => null, headless: { live: () => ({ tasks }) }, bgProcs: { refresh: ids => { asked = [...ids]; } } });
  look({ sessions: [{ name: 'a' }], ports: [] });
  assert.deepStrictEqual(asked, ['plain', 'moved']);
});

test('after an interrupted turn the 30 minutes count from its result', () => {
  const live = { ...chat([shell('watch', 1500)]), lastResult: { at: 5000, interrupted: true } };
  const held = now => waitingOn({ askedAt: 1000, stopAt: 500 }, live, now, MAX_WAIT, () => 'work').shells.length;
  assert.deepStrictEqual([held(5000 + GUESS_WAIT), held(5001 + GUESS_WAIT)], [1, 0]);
});

test('terminal sessions follow the same rule', () => {
  const w = waitingOn(asked, { source: 'transcript', tasks: [shell('job', 1500), shell('dev', 1500)] }, 3000, MAX_WAIT, id => id === 'job' ? 'work' : 'server');
  assert.deepStrictEqual([w.shells.map(t => t.id), w.servers.map(t => t.id)], [['job'], ['dev']]);
});

test('real processes are matched through their output file, also when the server logs elsewhere', { skip: process.platform !== 'linux' }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bgprocs-'));
  fs.mkdirSync(path.join(dir, 'tasks'));
  const start = (id, command) => {
    const fd = fs.openSync(path.join(dir, 'tasks', id + '.output'), 'a');
    const child = spawn('bash', ['-c', command], { stdio: ['ignore', fd, fd], detached: true });
    fs.closeSync(fd);
    t.after(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} });
    return child;
  };
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const portFile = path.join(dir, 'server.json');
  start('realdev', `"${process.execPath}" -e "const s = require('net').createServer().listen(0, '127.0.0.1', () => require('fs').writeFileSync('${portFile}', String(process.pid)))" > "${dir}/dev.log" 2>&1; true`);
  start('realjob', 'sleep 30; true');
  for (let i = 0; i < 100 && !(fs.existsSync(portFile) && fs.readFileSync(portFile, 'utf8')); i++) await new Promise(r => setTimeout(r, 50));
  const b = createBgProcs();
  b.refresh(['realdev', 'realjob'], [{ port: 1, pid: +fs.readFileSync(portFile, 'utf8') }]);
  assert.deepStrictEqual(kinds(b, ['realdev', 'realjob']), ['server', 'work']);
});
