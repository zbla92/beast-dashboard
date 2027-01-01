'use strict';
const { GONE_TTL } = require('./claude');

const LOST_MS = 5000, MARKED_MS = 60000, AGAIN_MS = 10 * 60000, CUT_MS = 6 * 3600e3;
const PROMPT = 'The computer or this chat stopped in the middle of your last turn. Commands and background work you had started were stopped, and some may be half done. First check what already took effect (files, git, processes, anything sent or published) and do not repeat a step that is done. Then carry on from where you were.';

const cutOff = (rec, now) => !!rec && rec.mode === 'chat' && !!rec.midTurn && now - rec.midTurn < CUT_MS
  && !['limit', 'error'].includes(rec.state) && !String(rec.lastPrompt || '').startsWith(PROMPT.slice(0, 100));

function create({ restorable, now = Date.now }) {
  let started = false, lostAt = 0, againAt = 0;
  return function due(sessions) {
    const at = now();
    if (!started) { started = true; return { list: restorable().filter(r => r.gone && at - r.gone < GONE_TTL) }; }
    if (sessions) { lostAt = 0; return { list: [] }; }
    if (!lostAt) lostAt = at;
    const list = at < againAt ? [] : restorable().filter(r => r.gone && r.gone >= lostAt - MARKED_MS);
    if (!list.length) return { list };
    if (at - lostAt < LOST_MS) return { list: [], wait: LOST_MS };
    againAt = at + AGAIN_MS;
    return { list };
  };
}

module.exports = { create, cutOff, PROMPT };
