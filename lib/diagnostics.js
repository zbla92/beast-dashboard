'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { HOME } = require('./util');
const { read, SESSION_FILE } = require('./statelog');
const eventlog = require('./eventlog');

const MAX_EVENTS = 3000, MAX_STATES = 1000;
const SECRETS = [
  /\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{12,}/g,
  /\b(?:gh[pousr]_|github_pat_|glpat-|xox[a-z]-|AKIA|AIza)[A-Za-z0-9_-]{10,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?/g,
  /(?<=\bBearer\s+)[^\s"',]+/gi,
  /(?<=\bBasic\s+)[A-Za-z0-9+/=]{8,}/gi,
  /(?<=(?:token|secret|passw(?:or)?d|api[_-]?key|_key)[\w-]*["']?\s*[=:]\s*)(?:"[^"]*"|'[^']*'|[^\s"',&]+)/gi,
  /(?<=--[\w-]*(?:token|secret|passw(?:or)?d|key)\s+)(?:"[^"]*"|'[^']*'|[^\s"']+)/gi,
  /(?<=:\/\/)[^\s/]+(?=@)/g,
];
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/gi;

function cleaner(home = HOME) {
  const encoded = 'projects/' + home.replace(/[^A-Za-z0-9]/g, '-');
  const text = s => SECRETS.reduce((v, re) => v.replace(re, '[hidden]'), s.split(home).join('~').split(encoded).join('projects/~')).replace(EMAIL, '[email]');
  const clean = v => typeof v === 'string' ? text(v) : Array.isArray(v) ? v.map(clean) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)])) : v;
  return clean;
}

function fileOf(p) {
  if (!p) return null;
  try { const st = fs.statSync(p); return { path: p, exists: true, size: st.size, changedAt: Math.round(st.mtimeMs) }; } catch { return { path: p, exists: false }; }
}

function chatOf(r, L, inTmux) {
  return {
    tmux: r.tmux, mode: r.mode || 'terminal', account: r.account || null, cwd: r.cwd || null, inTmux, gone: r.gone || null,
    bot: !!r.specialist, side: !!r.side,
    sessionId: r.sessionId || null, forkFrom: r.forkFrom || null, clearedTo: r.clearedTo || null,
    transcript: fileOf(r.transcriptPath), earlier: (r.pastTranscripts || []).map(fileOf),
    state: r.state, since: r.since || null, lastEvent: r.lastEvent || null, lastEventAt: r.lastEventAt || null,
    runner: L ? {
      protocol: L.v || null, connected: !L.stale, state: L.state, since: L.since || null, sessionId: L.sessionId || null, provider: L.provider || 'claude', model: L.model || null,
      version: L.version || null, startedAt: L.childAt || null, error: eventlog.clip(L.error) || null, inTurn: !!L.turn, asks: (L.pending || []).length, queued: (L.inbox || []).length, tasks: (L.tasks || []).length,
    } : null,
  };
}

function build(o) {
  const eventFile = o.eventFile || eventlog.FILE, sessionFile = o.sessionFile || SESSION_FILE;
  return cleaner(o.home)({
    report: 'beast-dash diagnostics', at: Date.now(),
    dashboard: { version: o.version, startedAt: o.startedAt },
    machine: { platform: process.platform, release: os.release(), arch: process.arch, node: process.version },
    claude: o.claude, logins: o.logins,
    chats: Object.values(o.records).sort((a, b) => a.tmux.localeCompare(b.tmux)).map(r => chatOf(r, o.liveOf(r.tmux), o.inTmux(r.tmux))),
    events: read(eventFile).slice(-MAX_EVENTS), states: read(sessionFile).slice(-MAX_STATES),
  });
}

module.exports = { build, cleaner };
