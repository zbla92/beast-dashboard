'use strict';

const WEEK_MS = 7 * 86400e3, LOST_MS = 5000, MARKED_MS = 60000, AGAIN_MS = 10 * 60000;

function create({ restorable, now = Date.now }) {
  let started = false, lostAt = 0, againAt = 0;
  return function due(sessions) {
    const at = now();
    if (!started) { started = true; return { list: restorable().filter(r => r.gone && at - r.gone < WEEK_MS) }; }
    if (sessions) { lostAt = 0; return { list: [] }; }
    if (!lostAt) lostAt = at;
    const list = at < againAt ? [] : restorable().filter(r => r.gone && r.gone >= lostAt - MARKED_MS);
    if (!list.length) return { list };
    if (at - lostAt < LOST_MS) return { list: [], wait: LOST_MS };
    againAt = at + AGAIN_MS;
    return { list };
  };
}

module.exports = { create };
