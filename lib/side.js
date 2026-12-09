'use strict';

const IDLE_MS = 6 * 3600e3;
const BUSY = new Set(['working', 'background', 'permission']);

function abandoned(all, now = Date.now()) {
  return Object.values(all).filter(r => {
    if (!r.side) return false;
    const parent = all[r.side];
    return r.gone || !parent || !!parent.gone || (!BUSY.has(r.state) && now - (r.lastEventAt || r.firstSeen || now) > IDLE_MS);
  }).map(r => r.tmux);
}

function hide(snap, recOf) {
  const mine = snap.sessions.filter(s => s.claude?.side);
  return { ...snap, sessions: snap.sessions.filter(s => !s.claude?.side), sides: Object.fromEntries(mine.map(s => [s.claude.side, { name: s.name, at: recOf(s.name)?.firstSeen || 0 }])) };
}

module.exports = { abandoned, hide, IDLE_MS };
