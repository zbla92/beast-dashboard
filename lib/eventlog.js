'use strict';
const fs = require('fs');
const path = require('path');
const { STATE } = require('./util');
const { append } = require('./statelog');

const FILE = path.join(STATE, 'event-log.jsonl');
const MAX_BYTES = 1024 * 1024, MAX_TEXT = 600;
const clip = v => typeof v === 'string' && v.length > MAX_TEXT ? v.slice(0, MAX_TEXT - 1) + '…' : v;

function log(kind, fields = {}, file = FILE, at = Date.now()) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    append(file, { at, kind, ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, clip(v)])) }, MAX_BYTES);
  } catch {}
}

function runnerEvents(liveOf, write = log, since = Date.now()) {
  const up = new Map(), down = new Map();
  return (name, o) => {
    if (o.ev === 'gone') { up.delete(name); return write('runner-gone', { tmux: name }); }
    if (o.ev === 'result' && o.subtype !== 'success' && !o.interrupted) return write('turn-failed', { tmux: name, subtype: o.subtype || null, reason: o.reason || null });
    if (o.ev !== 'snapshot') return;
    const L = liveOf(name) || o;
    if (L.state === 'exited') {
      if (down.get(name) === L.childAt) return;
      down.set(name, L.childAt);
      return write('runner-exited', { tmux: name, sessionId: L.sessionId || null, error: L.error || null });
    }
    if (!(L.childAt >= since) || up.get(name) === L.childAt) return;
    up.set(name, L.childAt);
    write('runner-up', { tmux: name, sessionId: L.sessionId || null, provider: L.provider || 'claude', version: L.version || null, startedAt: L.childAt });
  };
}

module.exports = { FILE, MAX_BYTES, clip, log, runnerEvents };
