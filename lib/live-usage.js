'use strict';

const windows = [['session', 'fiveHour', 5], ['weekly', 'sevenDay', 168]];
const skew = 60000;

function create() {
  const latest = new Map();
  function observe(id, rate, base, now = Date.now()) {
    if (!id || !base || !rate || !base.fetchedAt || now <= base.fetchedAt) return;
    const current = latest.get(id) || {};
    for (const [key, field, hours] of windows) {
      const value = rate[field], w = base[key], prev = current[key];
      const pct = Number.isFinite(value) && value >= 0 && value <= 1 ? Math.round(value * 100) : null;
      const seconds = rate[field + 'ResetsAt'];
      if (pct == null || prev?.at > now) continue;
      const baseline = w?.resetsAt || w?.resetAt || 0;
      const last = prev?.at > base.fetchedAt ? prev : null;
      const known = last?.reset || baseline;
      let reset = baseline;
      if (seconds != null) {
        if (!Number.isFinite(seconds)) continue;
        reset = seconds * 1000;
        if (reset <= now || reset > now + hours * 3600000 + skew || reset < known - skew) continue;
        if (Math.abs(reset - known) <= skew) reset = known;
      } else if (reset < known || (rate.resetsAt && rate.resetsAt * 1000 <= now)) continue;
      if (!(reset > now)) continue;
      const floor = reset === known ? last?.pct ?? w?.pct : null;
      if (floor != null && pct < floor) continue;
      current[key] = { pct, at: now, reset };
    }
    latest.set(id, current);
  }
  function display(records, now = Date.now()) {
    const out = { ...records };
    for (const [id, values] of latest) {
      const base = records[id];
      if (!base) continue;
      for (const [key] of windows) {
        const v = values[key], w = base[key];
        if (!v || v.at <= base.fetchedAt || now >= v.reset) continue;
        const window = v.reset === w?.resetsAt ? w : { resetsAt: v.reset, active: true, severity: null };
        out[id] = { ...out[id], [key]: { ...window, pct: v.pct, observedAt: v.at } };
        if (base.error || now - v.at >= 900000) out[id].stale = true;
      }
    }
    return out;
  }
  return { observe, display };
}
module.exports = { create };
