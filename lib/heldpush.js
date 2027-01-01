'use strict';
const MAX_AGE = 12 * 3600e3;
const MAX_HELD = 50;
const RETRY_MS = [5000, 30000];

function createStillDue({ get, live, watched, secret = () => false }) {
  const unseen = (name, since) => { const r = get(name); return !watched(name) && (!r || (r.seenAt || 0) < since); };
  return item => {
    const c = item.check || {};
    if (c.type === 'state') { const r = get(c.session); return !!r && !r.gone && r.state === c.state && r.since === c.since && unseen(c.session, c.since); }
    if (c.type === 'ask') { const L = live(c.session); return !!(L && (L.pending || []).some(p => p.rid === c.rid)) && unseen(c.session, c.at || 0); }
    if (c.type === 'secret') return secret(c.id) && unseen(c.session, c.at);
    if (c.type === 'seen') return unseen(c.session, c.at);
    return false;
  };
}

function createHeldPush({ still = () => true, allowed = () => true, deliver, onDrop = () => {}, now = Date.now }) {
  const held = new Map();
  const due = (x, t) => { try { return t - x.at <= MAX_AGE && still(x) && allowed(x); } catch { return false; } };
  const hold = (key, item) => {
    held.delete(key);
    held.set(key, { ...item, at: item.at ?? now() });
    while (held.size > MAX_HELD) held.delete(held.keys().next().value);
  };
  return {
    hold,
    release(extra = []) {
      const t = now();
      const waited = [...held.values()].map(x => ({ x, ok: due(x, t) }));
      for (const { x, ok } of waited) if (!ok) onDrop(x);
      const items = [...extra, ...waited.filter(w => w.ok).map(w => w.x)];
      held.clear();
      for (const x of items) deliver(x.push, [x]);
      return items.length;
    },
    list: () => [...held],
    load(entries) { for (const e of Array.isArray(entries) ? entries : []) if (Array.isArray(e) && typeof e[0] === 'string' && e[1] && e[1].push) hold(e[0], e[1]); },
  };
}

function createDeliver({ send, still, onEnd, wait = ms => new Promise(done => setTimeout(done, ms).unref()) }) {
  const latest = new Map();
  return async function deliver(payload, items) {
    const own = {}, current = () => latest.get(payload.tag) === own;
    const attempt = () => send(payload).catch(e => ({ sent: 0, failed: [{ why: e.code || e.name }] }));
    latest.set(payload.tag, own);
    let res = await attempt(), dropped = false;
    for (const ms of RETRY_MS) {
      if (res.sent || !res.failed?.length || !res.failed.every(f => f.unsent)) break;
      await wait(ms);
      dropped = !current() || !items.every(still);
      if (dropped) break;
      res = await attempt();
    }
    if (current()) latest.delete(payload.tag);
    const why = [...new Set((res.failed || []).map(f => f.why))].join(', ');
    onEnd(payload, items, { sent: res.sent, why: why ? why + (dropped ? ', no longer needed after the wait' : '') : null });
  };
}

module.exports = { createDeliver, createHeldPush, createStillDue, MAX_AGE, MAX_HELD };
