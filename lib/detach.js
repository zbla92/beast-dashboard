'use strict';
const fs = require('fs');
const { run } = require('./util');

const HELPERS = { 'tmux: server': 'tmux-server', socat: 'socat', adb: 'adb' };
const RETRY_MS = 10 * 60e3, MOVE_TRIES = 3;
const TMUX_SCOPE = /\/tmux-spawn-[^/]*\.scope$/;

function cgroupOf(pid) {
  try { const line = fs.readFileSync(`/proc/${pid}/cgroup`, 'utf8').split('\n').find(l => l.startsWith('0::')); return line ? line.slice(3).trim() : null; } catch { return null; }
}
const ownCgroup = cgroupOf('self');
const tried = new Map();

function members(cgroup) {
  try { return fs.readFileSync(`/sys/fs/cgroup${cgroup}/cgroup.procs`, 'utf8').split('\n').filter(Boolean).map(Number); } catch { return []; }
}
function comm(pid) { try { return fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim(); } catch { return null; } }
function due(pid, now) {
  if (now - (tried.get(pid) || 0) < RETRY_MS) return false;
  tried.set(pid, now); return true;
}
const moveTo = (unit, pids, description) => run('busctl', ['--user', 'call', 'org.freedesktop.systemd1', '/org/freedesktop/systemd1', 'org.freedesktop.systemd1.Manager', 'StartTransientUnit', 'ssa(sv)a(sa(sv))', unit, 'fail', '4', 'PIDs', 'au', String(pids.length), ...pids.map(String), 'Description', 's', description, 'OOMPolicy', 's', 'continue', 'CollectMode', 's', 'inactive-or-failed', '0'], { timeout: 5000 });
const why = r => (r.stderr || '').trim().split('\n')[0];

async function detachHelpers() {
  const now = Date.now();
  for (const pid of tried.keys()) if (now - tried.get(pid) > RETRY_MS && !fs.existsSync(`/proc/${pid}`)) tried.delete(pid);
  if (!ownCgroup || !ownCgroup.endsWith('.service')) return;
  for (const pid of members(ownCgroup)) {
    if (pid === process.pid) continue;
    const name = HELPERS[comm(pid)]; if (!name || !due(pid, now)) continue;
    const unit = `bd-keep-${name}-${pid}.scope`;
    const r = await moveTo(unit, [pid], `${name} started by beast-dash`);
    console.log(r.ok ? `detach: ${name} ${pid} -> ${unit}` : `detach: ${name} ${pid} stays in the service (${why(r)})`);
  }
}

async function protectChats(panes) {
  const now = Date.now();
  for (const pid of panes) {
    const cgroup = cgroupOf(pid);
    if (!TMUX_SCOPE.test(cgroup || '') || !due(pid, now)) continue;
    const unit = `run-beast-chat-${pid}.scope`;
    let r = { ok: false };
    for (let i = 0; i < MOVE_TRIES && !r.ok; i++) r = await moveTo(unit, members(cgroup), 'chat started by beast-dash');
    console.log(r.ok ? `detach: chat ${pid} -> ${unit}` : `detach: chat ${pid} stays in its tmux scope (${why(r)})`);
  }
}

module.exports = { detachHelpers, protectChats };
