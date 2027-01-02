'use strict';
const QUIET = 10 * 60000;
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

function quietSince(key, live, heardAt, now) {
  if (key !== 'working' || !live || live.stale || !heardAt || now - heardAt < QUIET) return null;
  return live.turn && live.turn.tools.some(t => !t.done) ? null : heardAt;
}

function statusOf(info, live, waitingOn, { heardAt = 0, now = Date.now(), needs = false } = {}) {
  const w = { agents: [], shells: [], servers: [], queued: 0, ...waitingOn };
  const key = keyOf(info, live, w);
  const since = (key === 'done' || key === 'stopped' ? info.doneAt : 0) || info.since || null;
  return { key, since, agents: w.agents.length, commands: w.shells.length, servers: w.servers.length, queued: w.queued, quietSince: quietSince(key, live, heardAt, now), needs };
}

module.exports = { statusOf, KEYS, QUIET };
