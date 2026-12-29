'use strict';

const MAX = 500, UNCLEAR_MS = 5000;
const MAYBE_TAKEN = ['runner did not answer', 'runner went away'];
const valid = id => typeof id === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(id);
const trim = kept => { while (kept.size > MAX) kept.delete(kept.keys().next().value); };

function createTaken() {
  const kept = new Map();
  return {
    of: msgId => valid(msgId) ? kept.get(msgId) : undefined,
    add(msgId, id) { if (valid(msgId)) { kept.set(msgId, id); trim(kept); } },
    drop(msgId) { kept.delete(msgId); },
  };
}

function createOnce({ unclearMs = UNCLEAR_MS } = {}) {
  const kept = new Map();
  return function once(key, run, keeps) {
    if (kept.has(key)) return kept.get(key);
    const reply = run();
    const forget = () => { if (kept.get(key) === reply) kept.delete(key); };
    kept.set(key, reply);
    trim(kept);
    reply.then(r => {
      if (!keeps() || !(r.ok || MAYBE_TAKEN.includes(r.error))) forget();
      else if (!r.ok) setTimeout(forget, unclearMs).unref();
    }, forget);
    return reply;
  };
}

module.exports = { MAYBE_TAKEN, valid, createTaken, createOnce };
