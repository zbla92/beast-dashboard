'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const { spawn, spawnSync } = require('node:child_process');
const { protectChats } = require('../lib/detach');

const user = (...a) => spawnSync('systemctl', ['--user', ...a], { encoding: 'utf8' });
const skip = process.platform !== 'linux' || user('show-environment').status !== 0 ? 'needs a systemd user session' : false;
const cgroup = pid => { try { return fs.readFileSync(`/proc/${pid}/cgroup`, 'utf8').trim().split('/').pop(); } catch { return ''; } };
async function until(ok) { for (let i = 0; i < 100 && !ok(); i++) await new Promise(r => setTimeout(r, 50)); return ok(); }

test('a chat in a tmux scope moves, with what it started, to a scope that outlives an out-of-memory kill', { skip }, async () => {
  const from = `tmux-spawn-test-${process.pid}.scope`;
  const p = spawn('systemd-run', ['--user', '--scope', '--quiet', '-p', 'OOMPolicy=stop', `--unit=${from}`, 'sh', '-c', 'sleep 60 & echo $!; wait'], { stdio: ['ignore', 'pipe', 'ignore'] });
  const unit = `run-beast-chat-${p.pid}.scope`;
  try {
    const child = +await new Promise(r => p.stdout.once('data', d => r(String(d))));
    assert.ok(await until(() => cgroup(p.pid) === from));
    await protectChats([p.pid]);
    assert.ok(await until(() => cgroup(p.pid) === unit && cgroup(child) === unit));
    assert.strictEqual(user('show', unit, '-p', 'OOMPolicy', '--value').stdout.trim(), 'continue');
    await protectChats([p.pid]);
    assert.strictEqual(cgroup(p.pid), unit);
  } finally { user('stop', unit, from); }
});

test('a process outside a tmux scope is left where it is', { skip: process.platform !== 'linux' }, async () => {
  const p = spawn('sleep', ['60']);
  const was = cgroup(p.pid);
  if (!was.startsWith('tmux-spawn-')) { await protectChats([p.pid, 999999999]); assert.strictEqual(cgroup(p.pid), was); }
  p.kill();
});
