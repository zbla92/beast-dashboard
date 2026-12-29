'use strict';

const MAX = 500, REPEAT_MS = 5000;
const MAYBE_TAKEN = ['runner did not answer', 'runner went away'];
const valid = (id, max = 80) => typeof id === 'string' && id.length <= max && /^[A-Za-z0-9_.-]+$/.test(id);

function createTaken() {
  const kept = new Map();
  return {
    of: msgId => valid(msgId, 90) ? kept.get(msgId) : undefined,
    add(msgId, id) { if (valid(msgId, 90)) { kept.set(msgId, id); if (kept.size > MAX) kept.delete(kept.keys().next().value); } },
    drop(msgId) { kept.delete(msgId); },
  };
}

function createOnce({ repeatMs = REPEAT_MS } = {}) {
  const kept = new Map();
  return function once(key, run, keeps) {
    if (kept.has(key)) return kept.get(key);
    const reply = run();
    const forget = () => { if (kept.get(key) === reply) kept.delete(key); };
    kept.set(key, reply);
    reply.then(r => {
      if (keeps() && (r.ok || MAYBE_TAKEN.includes(r.error))) setTimeout(forget, repeatMs).unref(); else forget();
    }, forget);
    return reply;
  };
}

module.exports = { MAYBE_TAKEN, valid, createTaken, createOnce };
