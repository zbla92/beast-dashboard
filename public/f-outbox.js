'use strict';
FEAT.outbox = (() => {
  const KEY = 'bd.unsent.', TIMEOUT = 20000, CALL_TIMEOUT = 60000;
  const CHECK = 8000, CHECK_BLIND = 30000;
  const SLACK = 5000, CLOCK_SLACK = 60000;
  const KEY_MAX = 3000, HOUR = 3600000, DAY = 24 * HOUR, NOTE = '[unattended run] ';
  const MAYBE_TAKEN = ['runner did not answer', 'runner went away'];
  const rooms = new Map();

  const list = name => PENDING[name] || [];
  const withoutNote = text => text.startsWith(NOTE) && text.includes('\n\n') ? text.slice(text.indexOf('\n\n')) : text;
  const keyOf = text => FEAT.keys.hide(withoutNote(text.trim()).trim().slice(0, KEY_MAX)).replace(/\s+/g, ' ').trim();
  const inboxKey = m => m.id + '@' + m.at;
  const isInbox = (r, id) => !!r.inbox && (r.inbox === id || r.inbox.startsWith(id + '@'));
  const isOpen = j => j.state === 'waiting' || j.state === 'running';
  const jobText = j => keyOf(j.prompts.slice(j.prompts[0] === '/compact' && j.prompts.length > 1 ? 1 : 0).join('\n\n'));
  const slack = () => api.ahead == null ? CLOCK_SLACK : SLACK;
  const sentAt = pm => pm.ts + (api.ahead || 0);

  const storeKey = (name, pm) => KEY + name + '|' + pm.uid;
  const stored = (name, pm) => { try { return localStorage.getItem(storeKey(name, pm)); } catch { return pm.saved; } };
  const unsave = (name, pm) => { try { localStorage.removeItem(storeKey(name, pm)); } catch {} };
  function save(name, pm) {
    const { hide } = FEAT.keys;
    const text = JSON.stringify({ uid: pm.uid, text: hide(pm.text), typed: hide(pm.typed), chips: pm.chips, prompts: pm.prompts && pm.prompts.map(hide), ts: pm.ts, tries: pm.tries, busy: pm.busy, before: pm.before.map(({ text: _, ...r }) => r) });
    if (text === pm.saved) return;
    try { localStorage.setItem(storeKey(name, pm), text); pm.saved = text; } catch {}
  }

  const sameReceipt = (a, b) => ['turn', 'inbox', 'job'].some(k => a[k] && a[k] === b[k]);
  function restore(name, room) {
    let keys = [];
    try { keys = Object.keys(localStorage).filter(k => k.startsWith(KEY + name + '|')); } catch {}
    const found = keys.flatMap(k => {
      try {
        const saved = localStorage.getItem(k), pm = JSON.parse(saved), text = keyOf(pm.text);
        pm.before = pm.before.map(r => {
          const known = room.receipts.find(x => sameReceipt(x, r));
          if (known) return known;
          const receipt = { ...r, text };
          room.receipts.push(receipt);
          return receipt;
        });
        return [{ ...pm, saved, lost: Math.max(Date.now(), pm.busy || 0) }];
      } catch { return []; }
    });
    if (found.length) PENDING[name] = [...found.sort((a, b) => a.ts - b.ts), ...list(name)];
  }
  function roomOf(name) {
    if (!rooms.has(name)) { const room = { receipts: [], turns: [] }; rooms.set(name, room); restore(name, room); }
    return rooms.get(name);
  }

  function track(name, extra) {
    const room = roomOf(name), dropped = liveOf(name)?.dropped || [];
    room.receipts = room.receipts.filter(r => !dropped.some(d => r.inbox === inboxKey(d)));
    const { receipts } = room;
    const sent = new Set(list(name).map(pm => keyOf(pm.text)));
    if (extra) sent.add(keyOf(extra));
    const known = new Set([...sent, ...receipts.map(r => r.text)]);
    if (!known.size) return;
    const jobs = (S.claude?.schedule || []).filter(j => j.session === name && j.state !== 'failed');
    const inbox = liveOf(name)?.inbox || [];
    const waits = r => jobs.some(j => j.id === r.job && isOpen(j));
    const receive = (text, at, stage) => { if (sent.has(text)) receipts.push({ text, at, slack: SLACK, madeAt: Date.now(), ...stage }); };

    for (const j of jobs) {
      const text = jobText(j);
      if (!known.has(text) || receipts.some(r => r.job === j.id)) continue;
      const same = !isOpen(j) && receipts.find(r => r.text === text && !r.job && j.createdAt <= r.at + r.slack);
      if (same) same.job = j.id; else receive(text, j.createdAt, { job: j.id });
    }
    const arrive = m => {
      const text = keyOf(m.text), key = inboxKey(m);
      if (!known.has(text) || receipts.some(r => r.inbox === key)) return;
      const open = receipts.filter(r => r.text === text && !r.inbox && (r.turn ? m.at <= r.at + r.slack : m.at >= r.at - r.slack));
      const same = receipts.find(r => r.text === text && r.inbox === m.id) || open.find(r => !waits(r)) || open[0];
      if (same) Object.assign(same, { inbox: key, at: m.at, slack: SLACK }); else receive(text, m.at, { inbox: key });
    };
    const land = turn => {
      const text = keyOf(turn.text || '');
      if (!known.has(text) || receipts.some(r => r.turn === turn.id)) return;
      const open = receipts.filter(r => r.text === text && !r.turn && turn.ts >= r.at - r.slack);
      const same = open.find(r => r.inbox && !inbox.some(m => r.inbox === inboxKey(m))) || open.find(r => r.inbox) || open.find(r => !waits(r)) || open[0];
      if (same) same.turn = turn.id; else receive(text, turn.ts, { turn: turn.id });
    };
    [...inbox.map(m => ({ at: m.at, read: () => arrive(m) })), ...room.turns.filter(x => x.role === 'user' && x.id && x.ts).map(x => ({ at: x.ts, read: () => land(x) }))]
      .sort((a, b) => a.at - b.at).forEach(x => x.read());
    room.receipts = receipts.filter(r => sent.has(r.text) || (!r.turn && Date.now() - r.madeAt < DAY));
  }

  const free = (name, pm) => { const text = keyOf(pm.text); return roomOf(name).receipts.filter(r => r.text === text && !pm.before.includes(r) && r.at >= sentAt(pm) - slack()).sort((a, b) => a.at - b.at)[0]; };
  function take(name, pm, receipt) {
    pm.receipt = receipt;
    const text = keyOf(pm.text);
    for (const other of list(name)) if (other !== pm && keyOf(other.text) === text) other.before.push(receipt);
  }
  function drop(name, pm) {
    PENDING[name] = list(name).filter(x => x !== pm);
    unsave(name, pm);
  }

  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  function add(name, { text, typed, chips, prompts, uid = newId() }) {
    track(name, text);
    const pm = { uid, text, typed, chips, prompts, ts: Date.now(), tries: 0, lost: 0, sid: liveOf(name)?.sessionId, before: roomOf(name).receipts.filter(r => r.text === keyOf(text)) };
    PENDING[name] = [...list(name), pm];
    return pm;
  }

  function settle(name, turns) {
    const room = roomOf(name);
    if (turns) room.turns = turns;
    if (!list(name).length && !room.receipts.length) return;
    track(name);
    const live = liveOf(name), seen = HL.name === name ? HL.seen : null;
    for (const d of live?.dropped || []) for (const pm of list(name).filter(x => x.uid === d.msgId)) if (pm.sent ? pm.id === d.id : pm.lost && HL.at > pm.lost) drop(name, pm);
    for (const pm of list(name).filter(x => x.sent)) {
      const cleared = pm.text.trim() === '/clear' && pm.sid && live?.sessionId && live.sessionId !== pm.sid;
      const shows = cleared || pm.receipt.turn || (pm.receipt.inbox || '').includes('@') || (pm.id && seen?.has(pm.id));
      if (shows || Date.now() - pm.sentAt > (pm.id && live ? 300000 : 60000)) drop(name, pm);
    }
    for (const pm of list(name).filter(x => x.lost)) {
      if (pm.saved && !stored(name, pm)) { drop(name, pm); continue; }
      if (list(name).some(x => !x.lost && !x.sent && keyOf(x.text) === keyOf(pm.text))) continue;
      const receipt = free(name, pm);
      if (receipt) { take(name, pm, receipt); drop(name, pm); }
    }
    for (const pm of list(name)) if (!pm.sent) save(name, pm);
  }

  const undelivered = name => SHARED_CHAT.undelivered(liveOf(name), list(name).map(pm => pm.uid)).map(d => ({ uid: d.msgId, text: d.text, lost: d.at, dropped: true }));
  const shown = name => [...undelivered(name), ...list(name).filter(pm => pm.sent || pm.lost || (!pm.prompts && !free(name, pm)))];
  const resend = (name, pm) => undelivered(name).some(x => x.uid === pm.uid) ? add(name, { text: pm.text, typed: pm.text, chips: [], uid: pm.uid }) : null;
  function offered(name, pm) {
    const live = liveOf(name), heard = live && !live.stale && HL.at >= pm.lost;
    return !!pm.lost && (READ_AT.get(name) || 0) >= pm.lost + (heard ? CHECK : CHECK_BLIND);
  }

  function acknowledge(name, pm, reply) {
    const slot = pm.prompts ? 'job' : 'inbox', id = (pm.prompts ? reply.job?.id : reply.id) || null;
    track(name);
    const text = keyOf(pm.text), open = roomOf(name).receipts.filter(r => r.text === text && !pm.before.includes(r));
    let receipt = id && open.find(r => slot === 'job' ? r.job === id : isInbox(r, id));
    receipt ||= open.find(r => !r[slot] && r.at >= sentAt(pm) - slack());
    if (!receipt) { receipt = { text, at: sentAt(pm), slack: slack(), madeAt: Date.now() }; roomOf(name).receipts.push(receipt); }
    receipt[slot] ||= id;
    take(name, pm, receipt);
    if (pm.prompts) { drop(name, pm); return; }
    Object.assign(pm, { id, sent: true, sentAt: Date.now() });
    unsave(name, pm);
  }

  function maybeTaken(e, offline, retry) {
    if (e.status === 0) return retry;
    if (e.status === undefined) return retry || !offline || e.name === 'TimeoutError';
    if ([408, 502, 504].includes(e.status) || MAYBE_TAKEN.includes(e.message)) return true;
    return e.status >= 500 && !e.refused;
  }
  const timeout = (name, pm) => !pm.prompts && FEAT.specialists?.callOf(name) ? CALL_TIMEOUT : TIMEOUT;
  const request = (name, pm) => pm.prompts
    ? api('schedule', { session: name, at: Date.now(), prompts: pm.prompts, whenFree: true, msgId: pm.uid }, TIMEOUT)
    : FEAT.specialists?.sendCall(name, pm.text, CALL_TIMEOUT, pm.uid) || api('send', { session: name, text: pm.text, msgId: pm.uid }, TIMEOUT);

  async function deliver(name, pm) {
    Object.assign(pm, { at: Date.now(), lost: 0, tries: pm.tries + 1, busy: Date.now() + timeout(name, pm) });
    save(name, pm);
    const offline = navigator.onLine === false;
    try {
      const reply = await request(name, pm);
      if (reply?.ok !== true) throw Object.assign(new Error('no answer'), { status: 502 });
      acknowledge(name, pm, reply);
      return { state: 'sent' };
    } catch (e) {
      if (!maybeTaken(e, offline, pm.tries > 1)) { drop(name, pm); return { state: 'refused', error: e.message }; }
      Object.assign(pm, { lost: Date.now(), busy: 0 });
      settle(name);
      return { state: 'lost' };
    }
  }

  function claim(name, pm) {
    if (!pm.lost) return false;
    settle(name);
    if (!list(name).includes(pm)) return false;
    const other = pm.saved && JSON.parse(stored(name, pm));
    if (!other || other.tries === pm.tries) return true;
    Object.assign(pm, { tries: other.tries, lost: Math.max(Date.now(), other.busy || 0) });
    return false;
  }

  let trimmedAt = 0;
  function onState() {
    if (SAVED.stale || !S.runtime?.sessions.length || Date.now() - trimmedAt < HOUR) return;
    trimmedAt = Date.now();
    try {
      for (const k of Object.keys(localStorage).filter(x => x.startsWith(KEY))) {
        const name = k.slice(KEY.length, k.lastIndexOf('|'));
        if (claudeOf(name) || (S.claude?.restorable || []).some(r => r.tmux === name)) continue;
        if (Date.now() - JSON.parse(localStorage.getItem(k)).ts > DAY) localStorage.removeItem(k);
      }
    } catch {}
  }

  return { CHECK, CHECK_BLIND, newId, add, settle, shown, offered, undelivered, resend, deliver, claim, discard: drop, onState };
})();
