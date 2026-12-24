'use strict';
const fs = require('fs');
const path = require('path');
const { STATE } = require('./util');
const { FILES, LOGS } = require('./analytics');

const DAY = 86400e3;
const LIMITS_FILE = path.join(STATE, FILES.limitsLog);
const SESSION_FILE = path.join(STATE, FILES.sessionLog);
const lasts = new Map();

function read(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const rows = [];
  for (const line of text.split('\n')) { try { if (line) rows.push(JSON.parse(line)); } catch {} }
  return rows;
}
function rewrite(file, rows) {
  const tmp = `${file}.tmp-${process.pid}`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeSync(fd, rows.map(r => JSON.stringify(r) + '\n').join('')); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}
function trim(file, maxBytes, now) {
  let rows = read(file).filter(r => r.at > now - LOGS.days * DAY);
  const lines = rows.map(r => JSON.stringify(r) + '\n');
  let bytes = lines.reduce((n, l) => n + Buffer.byteLength(l), 0);
  if (bytes > maxBytes) {
    let from = 0;
    while (from < lines.length && bytes > maxBytes / 2) bytes -= Buffer.byteLength(lines[from++]);
    rows = rows.slice(from);
  }
  rewrite(file, rows);
}
function lastOf(file, keyOf, maxBytes, now) {
  if (lasts.has(file)) return lasts.get(file);
  const rows = read(file);
  if (rows.length && rows[0].at <= now - LOGS.days * DAY) trim(file, maxBytes, now);
  const last = new Map();
  for (const r of rows) last.set(keyOf(r), r);
  lasts.set(file, last);
  return last;
}
function append(file, row, maxBytes) {
  fs.appendFileSync(file, JSON.stringify(row) + '\n', { mode: 0o600 });
  if (fs.statSync(file).size > maxBytes) trim(file, maxBytes, row.at);
}

const limitsKey = r => r.account;
function limitsRow(account, rec) {
  return {
    at: rec.fetchedAt, account, s: rec.session?.pct ?? null, w: rec.weekly?.pct ?? null, sr: rec.session?.resetsAt ?? null, wr: rec.weekly?.resetsAt ?? null,
    x: (rec.scoped || []).map(w => ({ n: w.name, p: w.pct, r: w.resetsAt })),
  };
}
function logLimits(account, rec, file = LIMITS_FILE) {
  const row = limitsRow(account, rec);
  const last = lastOf(file, limitsKey, LOGS.limitsMaxBytes, row.at);
  const prev = last.get(account);
  if (prev && JSON.stringify({ ...prev, at: 0 }) === JSON.stringify({ ...row, at: 0 })) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  append(file, row, LOGS.limitsMaxBytes);
  last.set(account, row);
}

const sessionKey = r => r.tmux;
function logSession(ev, r, file = SESSION_FILE, at = Date.now()) {
  const last = lastOf(file, sessionKey, LOGS.sessionMaxBytes, at);
  const from = last.get(r.tmux)?.to ?? null;
  if (from === r.state) return;
  const row = { at, tmux: r.tmux, account: r.account || null, sessionId: r.sessionId || null, from, to: r.state };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  append(file, row, LOGS.sessionMaxBytes);
  last.set(r.tmux, row);
}
function onSessionChange(ev, r) { try { logSession(ev, r); } catch {} }

module.exports = { SESSION_FILE, read, append, logLimits, logSession, onSessionChange };
