'use strict';
// Queued prompts: "send when Claude is free" from the chat, and the auto-resume after a usage limit. Stored in
// state/schedule.json; the server checks every tick.
const path = require('path');
const { readJson, writeJson, STATE } = require('./util');
const { resetsAtFor, DELAY } = require('./autoresume');
const msgid = require('./msgid');

let FILE = path.join(STATE, 'schedule.json');
let list = null;
function useFile(file) { FILE = file; list = null; }
function load() { if (!list) list = readJson(FILE, []).filter(j => j.whenFree || j.resume); return list; }
function save() { writeJson(FILE, list); }
const STARTUP_GRACE = 90000;
const id = () => Math.random().toString(36).slice(2, 10);
const MAX_SEND = 100000;
const UNKNOWN_RESET = 5 * 3600e3;

const compactFirst = j => j.prompts[0] === '/compact' && j.prompts.length > 1;
const compacting = j => j.state === 'waiting' && compactFirst(j);
const { MAYBE_TAKEN } = msgid;
const removed = new Map(), dropped = new Set();
const sendId = (j, idx = j.idx) => (j.msgId || j.id) + (idx ? '.' + idx : '');
const resuming = (session, now, allow) => load().some(j => j.resume && j.session === session && (j.state === 'waiting' ? !allow || allow(j) : now - j.lastSentAt < 8000));

function atLimit(info, limits, now = Date.now()) {
  if (info.state !== 'limit') return false;
  const login = info.apiProvider ? null : limits[info.account];
  const at = resetsAtFor(login, info.limitText, info.since, info.model);
  if (at) return now < at + DELAY;
  const known = info.apiProvider || (login && !login.error && login.fetchedAt > info.since);
  return now - info.since < (known ? DELAY : UNKNOWN_RESET);
}

function all() { return load(); }
// { session, at (ms), prompts: [text, ...] }  -> one job; prompts after the first wait for the session to finish the previous one
// opts.whenFree: "send when Claude is free" from the chat — goes out as soon as the session isn't busy; no push of its own
// (the normal "done" push covers it)
function add(session, at, prompts, opts = {}) {
  if (!/^[A-Za-z0-9_.-]+$/.test(session || '')) return { ok: false, error: 'bad session' };
  const ps = (Array.isArray(prompts) ? prompts : [prompts]).map(p => String(p || '').trim()).filter(Boolean).slice(0, 20);
  if (!ps.length) return { ok: false, error: 'no prompt' };
  if (ps.some(p => p.length > MAX_SEND)) return { ok: false, error: `message too long (${MAX_SEND} chars max)` };
  if (opts.key) { const had = load().find(j => j.key === opts.key); if (had) return { ok: true, job: had, existed: true }; }
  if (opts.msgId) {
    if (!msgid.valid(opts.msgId)) return { ok: false, error: 'bad message id' };
    const had = load().find(j => j.session === session && j.msgId === opts.msgId && j.state !== 'failed') || removed.get(session + '|' + opts.msgId);
    if (had) return { ok: true, job: had };
  }
  if (ps[0] === '/compact' && ps.length > 1 && load().some(j => j.session === session && compacting(j))) ps.shift();
  const job = { id: id(), session, at: +at || Date.now(), prompts: ps, idx: 0, createdAt: Date.now(), state: 'waiting', sentAt: null, lastSentAt: null, whenFree: !!opts.whenFree };
  if (opts.key) Object.assign(job, { key: String(opts.key) }, opts.resume ? { resume: true, limitAt: +opts.resume.limitAt || null, resetsAt: +opts.resume.resetsAt || null } : {});
  if (opts.msgId) job.msgId = opts.msgId;
  if (opts.own) { dropOwn(session); job.own = true; }
  if (opts.auto) job.auto = true;
  load().push(job); save(); return { ok: true, job };
}
const cancel = j => Object.assign(j, { state: 'failed', error: 'cancelled', doneAt: Date.now() });
function remove(jobId) {
  const l = load(); const i = l.findIndex(j => j.id === jobId);
  if (i < 0) return dropped.has(jobId) ? { ok: true } : { ok: false, error: 'already sent' };
  const j = l[i];
  if (j.state === 'sent' || j.state === 'done') return { ok: false, error: 'already sent' };
  if (j.key && j.state === 'failed') return { ok: true };
  if (j.key) cancel(j); else { l.splice(i, 1); dropped.add(j.id); if (dropped.size > 200) dropped.delete(dropped.values().next().value); }
  if (j.msgId && j.state !== 'failed') { removed.set(j.session + '|' + j.msgId, j); if (removed.size > 200) removed.delete(removed.keys().next().value); }
  save(); return { ok: true };
}
function cancelResume(session) {
  const hit = load().filter(j => j.resume && j.state === 'waiting' && (!session || j.session === session));
  hit.forEach(cancel); if (hit.length) save();
  return hit.length;
}
function dropOwn(session) {
  load().filter(j => j.own && j.session === session && j.state === 'waiting').forEach(j => remove(j.id));
}
function dropAuto(session) {
  load().filter(j => j.auto && j.session === session && pending(j)).forEach(j => remove(j.id));
}
function stopRun(session) {
  dropAuto(session);
  dropOwn(session);
  cancelResume(session);
}
function take(jobId) {
  const j = load().find(x => x.id === jobId);
  if (!j) return { ok: false, status: 404, error: 'gone' };
  if (j.state === 'sent' || j.state === 'done') return { ok: false, status: 409, error: 'already sent' };
  const first = j.prompts[j.idx];
  if ((first === '/clear' || first === '/compact') && j.prompts.length > j.idx + 1) return { ok: false, status: 409, error: `it ${first === '/clear' ? 'clears' : 'compacts'} the chat first, so it goes out by itself when the turn ends` };
  if (j.resume) return { ok: false, status: 409, error: 'an auto-resume sends itself when the limit resets' };
  const at = load().indexOf(j);
  remove(j.id); dropped.delete(j.id); return { ok: true, job: j, at };
}
function putBack(j, at, sent) {
  if (sent) j.prompts = [...j.prompts.slice(0, j.idx), sent];
  if (j.state === 'failed') { j.state = 'waiting'; delete j.error; delete j.doneAt; }
  removed.delete(j.session + '|' + j.msgId);
  if (!load().includes(j)) load().splice(at, 0, j);
  save();
}

const pending = j => j.state === 'waiting' || j.state === 'running';
const movable = j => j.state === 'waiting' && !j.idx && !!j.whenFree && !j.resume && !['/clear', '/compact'].includes(j.prompts[0]);
function move(jobId, dir) {
  if (dir !== 'up' && dir !== 'down') return { ok: false, status: 400, error: 'bad direction' };
  const l = load(); const i = l.findIndex(j => j.id === jobId); const j = l[i];
  if (!j || !movable(j)) return { ok: false, status: 409, error: 'this message cannot be moved' };
  const step = dir === 'up' ? -1 : 1; let k = i + step;
  while (l[k] && !(l[k].session === j.session && pending(l[k]))) k += step;
  if (!l[k] || !movable(l[k])) return { ok: false, status: 409, error: 'nothing to move past' };
  [l[i], l[k]] = [l[k], l[i]];
  save(); return { ok: true };
}

// Called every tick with a function that says whether a session is busy (working) and a sender. Returns finished jobs.
let running = false;
async function run(isBusy, send, exists, allow, limited) {
  if (running) return [];   // ticks overlap (hooks trigger extra ones): never send the same prompt twice
  running = true;
  try { return await runOnce(isBusy, send, exists, allow, limited); } finally { running = false; }
}
async function runOnce(isBusy, send, exists, allow, limited = () => false) {
  const now = Date.now(); const done = []; let dirty = false;
  const seen = new Set(), held = new Set(); const next = () => load().find(x => !seen.has(x));
  for (let j; (j = next());) {
    if (j.state === 'done' || j.state === 'failed' || Date.now() < j.at) { seen.add(j); continue; }
    const there = await exists(j.session);
    if (j !== next() || j.state === 'failed') continue;
    seen.add(j);
    if (!there) { dirty = true; j.state = 'failed'; j.error = 'session gone'; done.push(j); continue; }
    if (!j.resume && load().slice(0, load().indexOf(j)).some(x => x.session === j.session && (compacting(x) || x.state === 'running'))) continue;
    if (held.has(j.session)) continue;
    if (isBusy(j.session)) { held.add(j.session); continue; }          // wait for the previous prompt (or whatever it is doing) to finish
    if (!j.resume && (limited(j.session) || resuming(j.session, now, allow))) continue;
    if (j.lastSentAt && now - j.lastSentAt < 8000) continue;           // give the hooks a moment to flip the state to working
    if (j.idx >= j.prompts.length) continue;
    if (allow && j.idx === 0 && !allow(j)) { Object.assign(j, { state: 'failed', error: 'not needed any more', doneAt: now }); dirty = true; continue; }
    const text = j.prompts[j.idx]; const before = { idx: j.idx, state: j.state, sentAt: j.sentAt, lastSentAt: j.lastSentAt };
    const compact = text === '/compact' && j.idx + 1 < j.prompts.length;
    j.idx++; j.lastSentAt = now; j.sentAt = j.sentAt || now; j.state = j.idx >= j.prompts.length ? 'sent' : compact ? 'waiting' : 'running'; dirty = true; save();
    const r = await send(j.session, text, sendId(j, before.idx));
    if (!r.ok && r.notRunning && before.idx === 0 && now - j.at < STARTUP_GRACE) { Object.assign(j, before); dirty = true; continue; }
    if (!r.ok && !compact) {
      if (before.idx && j.prompts[0] === '/compact' && !r.refused && !MAYBE_TAKEN.includes(r.error)) { Object.assign(j, before); dirty = true; continue; }
      j.state = 'failed'; j.error = r.error; dirty = true; done.push(j); continue;
    }
  }
  // a job whose last prompt was sent is "done" once the session is idle again -> that is when we notify
  for (const j of load()) if (j.state === 'sent' && !isBusy(j.session) && now - j.lastSentAt > 8000) { dirty = true; j.state = 'done'; j.doneAt = now; done.push(j); }
  if (dirty) save();
  // keep the list short: drop finished jobs older than a day
  const keep = load().filter(j => !(j.state === 'done' || j.state === 'failed') || now - (j.doneAt || j.lastSentAt || j.createdAt) < 86400e3 || (j.key && now < j.at + 86400e3));
  if (keep.length !== load().length) { list = keep; save(); }
  return done;
}

module.exports = { all, atLimit, sendId, add, remove, cancelResume, dropOwn, dropAuto, stopRun, take, putBack, move, run, runOnce, useFile };
