'use strict';
const fs = require('fs');

const OUTPUT = /\/tasks\/([A-Za-z0-9_-]{1,100})\.output$/;
const MAX_DEPTH = 64;

function outputs() {
  const out = new Map();
  const pids = (() => { try { return fs.readdirSync('/proc'); } catch { return []; } })();
  for (const pid of pids) {
    if (!/^\d+$/.test(pid)) continue;
    const m = (() => { try { return fs.readlinkSync(`/proc/${pid}/fd/1`).match(OUTPUT); } catch { return null; } })();
    if (m) out.set(+pid, m[1]);
  }
  return out;
}

function parentOf(pid) {
  try { const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); return +stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1] || 0; } catch { return 0; }
}

function createBgProcs({ read = outputs, parent = parentOf } = {}) {
  let kinds = new Map();
  const taskOf = (pid, tasks) => { for (let p = pid, n = 0; p > 1 && n < MAX_DEPTH; p = parent(p), n++) if (tasks.has(p)) return tasks.get(p); return null; };
  return {
    refresh(ids, ports) {
      kinds = new Map();
      if (!ids.length) return;
      const tasks = read();
      const alive = new Set(tasks.values());
      const servers = new Set((ports || []).filter(p => p.pid).map(p => taskOf(p.pid, tasks)));
      for (const id of ids) if (alive.has(id)) kinds.set(id, servers.has(id) ? 'server' : 'work');
    },
    kindOf: id => kinds.get(id) || null,
  };
}

module.exports = { createBgProcs };
