'use strict';
const QUIET = 10 * 60000;
const QUIET_CORES = 0.05;
const STALE_MS = +process.env.BD_STALE_MS || 90000;
const OPEN_MS = 7 * 86400000;
const STARTED = Date.now();
const KEYS = ['permission', 'question', 'limit', 'error', 'working', 'agents', 'command', 'waiting', 'stopped', 'done', 'idle', 'ended', 'unknown'];

function keyOf(info, live, w) {
  const { state } = info;
  if (state === 'permission') return info.ask && info.ask.kind === 'question' ? 'question' : 'permission';
  if (state === 'limit' || state === 'working' || state === 'idle' || state === 'ended') return state;
  const interrupted = !!(live && live.lastResult && live.lastResult.interrupted);
  if (state === 'error' && info.unseen && !interrupted) return 'error';
  if (state !== 'needs-you' && state !== 'background' && state !== 'error') return 'unknown';
  if (w.agents.length) return 'agents';
  if (w.shells.length) return 'command';
  if (w.queued || state === 'background') return 'waiting';
  if (!info.unseen) return 'idle';
  return interrupted ? 'stopped' : 'done';
}

const isStale = (key, info, live, heardAt, now) => key === 'working' && info.mode === 'chat' && (!live || !!live.stale) && now - (heardAt || Math.max(STARTED, info.since || 0)) >= STALE_MS;

function quietSince(key, info, live, heardAt, now, cores) {
  const chat = !!live || info.mode === 'chat', last = chat ? heardAt : info.lastEventAt;
  if (key !== 'working' || (chat && (!live || live.stale)) || !last || now - last < QUIET) return null;
  const tool = live ? !!live.turn && live.turn.tools.some(t => !t.done) : !!info.lastTool;
  return tool && !(cores != null && cores < QUIET_CORES) ? null : last;
}

const endedAt = info => info.doneAt || (info.state === 'background' && info.stopAt) || 0;
const unread = info => !!info.unseen || (info.state === 'background' && !!info.asks && endedAt(info) > (info.seenAt || 0));
function outcomeOf(info, live, now) {
  const at = endedAt(info);
  const asked = info.state !== 'error' && !!info.asks && info.asksAt;
  if (!at || info.askedAt >= at || info.handledAt >= (asked || at) || now - at >= OPEN_MS || (live && live.lastResult && live.lastResult.interrupted)) return null;
  return info.state === 'error' ? 'failed' : info.asks ? 'question' : null;
}
const openOf = (info, live, now) => unread(info) ? null : outcomeOf(info, live, now);

function statusOf(info, live, waitingOn, { heardAt = 0, now = Date.now(), needs = false, needsKind = null, cores } = {}) {
  const w = { agents: [], shells: [], servers: [], queued: 0, ...waitingOn };
  const key = keyOf(info, live, w);
  const since = (key === 'done' || key === 'stopped' ? info.doneAt : 0) || info.since || null;
  const stale = isStale(key, info, live, heardAt, now);
  return { key, since, agents: w.agents.length, commands: w.shells.length, servers: w.servers.length, queued: w.queued, quietSince: quietSince(key, info, live, heardAt, now, cores), needs, needsKind,
    asks: outcomeOf(info, live, now) === 'question' ? info.asks : null, open: openOf(info, live, now), stale, heardAt: stale ? heardAt || info.lastEventAt || null : null };
}

module.exports = { statusOf, openOf, unread, KEYS, QUIET, QUIET_CORES, STALE_MS, OPEN_MS };
