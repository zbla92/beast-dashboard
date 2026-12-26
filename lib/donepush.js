'use strict';
const SETTLE = 60000;
const QUICK = 5000;
const MAX_WAIT = 15 * 60000;
const QUICK_TURN = 20000;
const GUESS_WAIT = 30 * 60000;
const NOTE = /^\s*(?:<task-notification>|\[Cross-session idle notice\])/;

const fromNotification = prompt => NOTE.test(String(prompt || ''));

const liveRoster = live => !!(live && !live.stale && Array.isArray(live.tasks));
const marksAwaited = live => !!live && Number(live.v) >= 4;
const liveItem = t => ({ id: t.id || null, description: t.description || t.id || t.kind, kind: t.kind, startedAt: t.startedAt == null ? null : t.startedAt, progress: t.progress == null ? null : t.progress });

function fromTasks({ tasks, lastResult }, r, now, kindOf, held) {
  const askedAt = (r && r.askedAt) || 0;
  const endedAt = Math.max((r && r.stopAt) || 0, (lastResult && lastResult.at) || 0);
  const late = endedAt > 0 && endedAt >= askedAt && now - endedAt > GUESS_WAIT;
  const isCommand = t => t.kind === 'shell' || t.kind === 'monitor';
  const guessed = t => t.kind === 'shell' && !late && Number(t.startedAt) >= askedAt && kindOf(t.id) === 'work';
  const known = tasks.filter(Boolean);
  const agents = known.filter(t => t.kind === 'agent' || t.kind === 'task').map(liveItem);
  const servers = known.filter(t => t.kind === 'shell' && (!t.awaited || t.moved) && kindOf(t.id) === 'server').map(liveItem);
  const commands = known.filter(t => isCommand(t) && !servers.some(s => s.id === t.id));
  const shells = commands.filter(t => held(t) || guessed(t)).map(t => held(t) ? liveItem(t) : { ...liveItem(t), guessed: true });
  return { agents, shells, servers };
}
function fromRoster(r, live, now, maxWait, kindOf) {
  const askedAt = (r && r.askedAt) || 0;
  const expired = !!(r && r.stopAt && r.stopAt >= askedAt && now - r.stopAt > maxWait);
  const held = marksAwaited(live) ? t => !!t.awaited : t => t.awaited || (!expired && Number(t.startedAt) >= askedAt);
  return fromTasks(live, r, now, kindOf, held);
}

const transcriptRoster = x => !!(x && x.source === 'transcript' && Array.isArray(x.tasks));

function waitingOn(r, live, now = Date.now(), maxWait = MAX_WAIT, kindOf = () => null) {
  if (transcriptRoster(live)) return { ...fromTasks(live, r, now, kindOf, t => !!t.awaited), queued: 0, busy: false, source: 'transcript' };
  const queued = live && !live.stale ? (live.inbox || []).length : 0;
  const busy = !!(live && !live.stale && (live.state !== 'idle' || live.turn || (live.pending || []).some(p => !p.async)));
  if (liveRoster(live)) return { ...fromRoster(r, live, now, maxWait, kindOf), queued, busy, source: 'live' };
  const agents = ((r && r.bgTasks) || []).map(t => ({ id: t.id || null, description: t.description || t.type || t.id || 'agent' }));
  const before = new Set((r && r.shellsAtAsk) || []);
  const fresh = r && r.stopAt && now - r.stopAt > maxWait ? [] : ((r && r.bgShells) || []).filter(id => !before.has(id));
  const info = new Map(((r && r.bgShellInfo) || []).map(t => [t.id, t.description]));
  const shells = fresh.map(id => ({ id, description: info.get(id) || id }));
  return { agents, shells, servers: [], queued, busy, source: 'hook' };
}

function liveVerdict(live, updatedAt, now = Date.now(), owed = false) {
  if (!liveRoster(live)) return true;
  const last = live.lastResult;
  if (last && (last.interrupted || (!owed && last.end === 'wake' && last.wakeOutcome === 'updated'))) return false;
  const lastAt = (last && last.at) || 0;
  const wake = live.wake;
  if (wake && wake.at > lastAt && now - wake.at < SETTLE) return 'soon';
  const final = last && last.end === 'wake' && wake && wake.outcome !== 'updated' ? wake : null;
  if (final && updatedAt != null && final.at >= updatedAt && final.at - updatedAt < QUICK && now - lastAt < 2 * QUICK) return 'soon';
  return true;
}

function createRosterWatch() {
  const seen = new Map();
  const check = (name, held, present, askedAt) => {
    const asked = askedAt || 0;
    const prev = seen.get(name);
    const same = !!prev && prev.asked === asked;
    const ended = same && prev.held.some(id => !present.includes(id));
    const emptied = !same || held.length ? false : ended || prev.emptied;
    seen.set(name, { asked, held: [...held], emptied });
    return emptied;
  };
  return { check, forget: name => seen.delete(name), names: () => [...seen.keys()] };
}

const holds = w => !!(w && (w.agents.length || w.shells.length || w.queued || w.busy));

function createDonePush({ settle = SETTLE, quick = QUICK, maxWait = MAX_WAIT, ready, send, openWork = () => [], onPark = () => {}, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const waiting = new Map();
  const sentFor = new Map();
  const owed = new Map();
  const owes = (name, askedAt) => { const o = owed.get(name); return !!(o && o.askedAt === askedAt && o.real); };
  const settled = (name, askedAt) => { const o = owed.get(name); if (o && o.askedAt === askedAt) o.real = false; };
  const saved = parked => [...waiting].filter(([, w]) => (w.parkedAt != null) === parked).map(([name, w]) => ({ name, mark: w.mark, askedAt: w.askedAt, real: owes(name, w.askedAt) }));
  const cancel = name => { const w = waiting.get(name); if (!w) return false; if (w.timer) clearTimer(w.timer); return waiting.delete(name); };
  const arm = (name, w, ms) => { w.due = now() + ms; w.timer = setTimer(() => fire(name, w).catch(() => false), ms); };
  async function fire(name, w, deliver = send) {
    w.checking = true;
    const verdict = await Promise.resolve().then(() => ready(name, w.mark, owes(name, w.askedAt))).catch(() => false);
    w.checking = false;
    if (waiting.get(name) !== w) return false;
    const hurry = w.hurry;
    w.hurry = false;
    if (verdict === 'present') { w.timer = null; w.parkedAt = now(); onPark(name); return false; }
    if ((verdict === 'wait' || verdict === 'soon' || verdict === 'hold') && now() - w.at < maxWait) { arm(name, w, verdict === 'soon' || hurry ? quick : settle); return false; }
    waiting.delete(name);
    settled(name, w.askedAt);
    if (!verdict || verdict === 'hold') return false;
    const pushed = (() => { try { return deliver(name) !== false; } catch { return false; } })();
    if (pushed && w.askedAt != null) sentFor.set(name, { askedAt: w.askedAt, worked: 0, open: openWork(name), due: false });
    return pushed;
  }
  const alreadySent = (name, askedAt) => { const s = sentFor.get(name); return !!s && askedAt != null && s.askedAt === askedAt && !s.due && s.worked < QUICK_TURN; };
  return {
    worked(name, ms) { const s = sentFor.get(name); if (s && ms > 0) s.worked += ms; },
    ended(name, id) { const s = sentFor.get(name); if (s && s.open.includes(id)) s.due = true; },
    stillOpen(name, ids) { const s = sentFor.get(name); if (s && s.open.some(id => !ids.includes(id))) s.due = true; },
    schedule(name, mark, askedAt = null, real = false) {
      cancel(name);
      if (alreadySent(name, askedAt)) return false;
      const o = owed.get(name);
      if (!o || o.askedAt !== askedAt) owed.set(name, { askedAt, real: !!real, forgone: false });
      else if (real && !o.forgone) o.real = true;
      const w = { mark, askedAt, at: now(), timer: null, due: 0, checking: false, hurry: false, parkedAt: null };
      waiting.set(name, w);
      arm(name, w, settle);
      return true;
    },
    soon(name) {
      const w = waiting.get(name);
      if (!w) return false;
      if (w.parkedAt != null) return true;
      if (w.checking) { w.hurry = true; return true; }
      if (w.due - now() <= quick) return true;
      clearTimer(w.timer);
      arm(name, w, quick);
      return true;
    },
    async release(deliver = send) {
      const parked = [...waiting].filter(([, w]) => w.parkedAt != null && !w.checking);
      for (const [, w] of parked) { w.at += now() - w.parkedAt; w.parkedAt = null; }
      const results = await Promise.all(parked.map(([name, w]) => fire(name, w, deliver).catch(() => false)));
      return parked.filter((x, i) => results[i]).map(([name]) => name);
    },
    parked: () => saved(true),
    pending: () => saved(false),
    restore(list, parked = true) {
      for (const p of Array.isArray(list) ? list : []) {
        if (!p || typeof p.name !== 'string' || waiting.has(p.name)) continue;
        const askedAt = p.askedAt ?? null;
        owed.set(p.name, { askedAt, real: !!p.real, forgone: false });
        const w = { mark: p.mark, askedAt, at: now(), timer: null, due: 0, checking: false, hurry: false, parkedAt: parked ? now() : null };
        waiting.set(p.name, w);
        if (!parked) arm(p.name, w, settle);
      }
    },
    sent: () => [...sentFor].map(([name, s]) => ({ name, ...s })),
    restoreSent(list) {
      for (const p of Array.isArray(list) ? list : []) {
        if (!p || typeof p.name !== 'string' || p.askedAt == null) continue;
        sentFor.set(p.name, { askedAt: p.askedAt, worked: Number(p.worked) || 0, open: Array.isArray(p.open) ? p.open : [], due: !!p.due });
      }
    },
    forgo(name, askedAt = null) { owed.set(name, { askedAt, real: false, forgone: true }); },
    forget(name) { cancel(name); sentFor.delete(name); owed.delete(name); },
    names() { return [...new Set([...waiting.keys(), ...sentFor.keys(), ...owed.keys()])]; },
    cancel,
  };
}

module.exports = { createDonePush, createRosterWatch, fromNotification, waitingOn, liveRoster, transcriptRoster, marksAwaited, liveVerdict, holds, SETTLE, QUICK, QUICK_TURN, MAX_WAIT, GUESS_WAIT };
