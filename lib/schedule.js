'use strict';
// Queued prompts: "send this to that session at 23:30", optionally a chain (next one goes when the previous turn
// finishes). Stored in state/schedule.json; the server checks every tick. A push goes out when a chain ends.
const path = require('path');
const { readJson, writeJson, STATE } = require('./util');
const unattended = require('./unattended');
const accounts = require('./accounts');
const settings = require('./settings');

let FILE = path.join(STATE, 'schedule.json');
let list = null;
function useFile(file) { FILE = file; list = null; }
function load() { if (!list) list = readJson(FILE, []); return list; }
function save() { writeJson(FILE, list); }
const STARTUP_GRACE = 90000;
const id = () => Math.random().toString(36).slice(2, 10);
const REPEATS = ['daily', 'weekdays', 'weekly'];
const MODELS = ['opus', 'sonnet', 'haiku', 'fable'], EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const BUDGETS = [15, 30, 60, 120, 240], BUDGET_DEFAULT = 60, OVER = 'over time budget', MAX_SEND = 100000;
const budgetOf = j => j.whenFree || j.resume || j.untimed ? 0 : BUDGETS.includes(j.budgetMin) ? j.budgetMin : BUDGET_DEFAULT;
const graceOf = min => Math.max(5 * 60000, min * 60000 * 0.2);

function nextSlot(repeat, from) {
  for (let d = 0; d < 9; d++) {
    const t = new Date(from); t.setDate(t.getDate() + d); t.setHours(repeat.hh, repeat.mm, 0, 0);
    const dow = t.getDay();
    if (t.getTime() <= from) continue;
    if (repeat.kind === 'weekdays' && (dow === 0 || dow === 6)) continue;
    if (repeat.kind === 'weekly' && dow !== repeat.dow) continue;
    return t.getTime();
  }
  return null;
}
function cleanRepeat(repeat, at) {
  if (!repeat || !REPEATS.includes(repeat.kind)) return null;
  const t = new Date(at); const dow = Number.isInteger(+repeat.dow) && +repeat.dow >= 0 && +repeat.dow <= 6 ? +repeat.dow : t.getDay();
  return { kind: repeat.kind, hh: t.getHours(), mm: t.getMinutes(), ...(repeat.kind === 'weekly' ? { dow } : {}) };
}
function cleanFresh(fresh) {
  if (!fresh || !fresh.cwd) return null;
  return { cwd: String(fresh.cwd), account: accounts.pick(fresh.account, String(fresh.cwd), settings.get()), model: MODELS.includes(fresh.model) ? fresh.model : null, effort: EFFORTS.includes(fresh.effort) ? fresh.effort : null };
}

function all() { return load(); }
// { session, at (ms), prompts: [text, ...] }  -> one job; prompts after the first wait for the session to finish the previous one
// opts.whenFree: "send when Claude is free" from the chat — goes out as soon as the session isn't busy; no push of its own
// (the normal "done" push covers it)
function add(session, at, prompts, opts = {}) {
  if (!/^[A-Za-z0-9_.-]+$/.test(session || '')) return { ok: false, error: 'bad session' };
  const ps = (Array.isArray(prompts) ? prompts : [prompts]).map(p => String(p || '').trim()).filter(Boolean).slice(0, 20);
  if (!ps.length) return { ok: false, error: 'no prompt' };
  const untimed = !!(opts.whenFree || opts.resume || opts.untimed);
  const noteLength = untimed ? 0 : unattended.timed(Date.now(), BUDGETS[BUDGETS.length - 1]).note.length;
  if (ps.some(p => p.length + noteLength > MAX_SEND)) return { ok: false, error: `message too long (${MAX_SEND - noteLength} chars max)` };
  const base = +at || Date.now();
  const repeat = cleanRepeat(opts.repeat, base);
  const when = repeat ? nextSlot(repeat, base - base % 60000 - 1) : base;
  if (opts.key) { const had = load().find(j => j.key === opts.key); if (had) return { ok: true, job: had, existed: true }; }
  const job = { id: id(), session, at: when, prompts: ps, idx: 0, createdAt: Date.now(), state: 'waiting', sentAt: null, lastSentAt: null, whenFree: !!opts.whenFree };
  if (opts.untimed) job.untimed = true;
  else if (!opts.whenFree && !opts.resume) Object.assign(job, { budgetMin: BUDGETS.includes(+opts.budgetMin) ? +opts.budgetMin : BUDGET_DEFAULT, deadline: null });
  if (repeat) Object.assign(job, { repeat, paused: false, runs: 0, lastResult: null }, cleanFresh(opts.fresh) ? { fresh: cleanFresh(opts.fresh), target: null } : {});
  if (opts.key) Object.assign(job, { key: String(opts.key) }, opts.resume ? { resume: true, limitAt: +opts.resume.limitAt || null, resetsAt: +opts.resume.resetsAt || null } : {});
  load().push(job); save(); return { ok: true, job };
}
const cancel = j => Object.assign(j, { state: 'failed', error: 'cancelled', doneAt: Date.now() });
function remove(jobId) {
  const l = load(); const i = l.findIndex(j => j.id === jobId); if (i < 0) return { ok: true };
  const j = l[i];
  if (j.key && j.state !== 'waiting') return { ok: false, error: 'already sent' };
  if (j.key) cancel(j); else l.splice(i, 1);
  save(); return { ok: true };
}
function cancelResume(session) {
  const hit = load().filter(j => j.resume && j.state === 'waiting' && (!session || j.session === session));
  hit.forEach(cancel); if (hit.length) save();
  return hit.length;
}
function setPaused(jobId, paused) {
  const j = load().find(x => x.id === jobId);
  if (!j || !j.repeat) return { ok: false, status: 404, error: 'no such repeating schedule' };
  if (j.state !== 'waiting') return { ok: false, status: 409, error: 'it is running right now' };
  if (!paused && j.paused) j.at = nextSlot(j.repeat, Date.now());
  j.paused = !!paused; save(); return { ok: true, job: j };
}
function take(jobId) {
  const j = load().find(x => x.id === jobId);
  if (!j) return { ok: false, status: 404, error: 'gone' };
  if (j.repeat) return { ok: false, status: 409, error: 'a repeating schedule sends itself at its next time' };
  if (j.resume) return { ok: false, status: 409, error: 'an auto-resume sends itself when the limit resets' };
  remove(j.id); return { ok: true, job: j };
}

// Called every tick with a function that says whether a session is busy (working) and a sender. Returns finished jobs.
let running = false;
async function run(isBusy, send, exists, allow, start, stop, working) {
  if (running) return [];   // ticks overlap (hooks trigger extra ones): never send the same prompt twice
  running = true;
  try { return await runOnce(isBusy, send, exists, allow, start, stop, working); } finally { running = false; }
}
function rearm(j, now, error) {
  const finished = { ...j, state: error ? 'failed' : 'done', error: error || undefined, doneAt: now };
  Object.assign(j, { state: 'waiting', idx: 0, sentAt: null, lastSentAt: null, deadline: null, runs: (j.runs || 0) + 1, lastResult: { at: now, ok: !error, error: error || null }, at: nextSlot(j.repeat, now) }, j.fresh ? { target: null } : {});
  return finished;
}
async function runOnce(isBusy, send, exists, allow, start, stop, working = isBusy) {
  const now = Date.now(); const done = []; let dirty = false;
  for (const j of load()) {
    if (j.state === 'done' || j.state === 'failed' || j.paused) continue;
    if (now < j.at) continue;
    const watched = j.fresh ? j.target : j.session;
    if (!j.fresh && !(await exists(j.session))) { dirty = true; if (j.repeat) done.push(rearm(j, now, 'session gone')); else { j.state = 'failed'; j.error = 'session gone'; done.push(j); } continue; }
    if (watched && isBusy(watched)) continue;                          // wait for the previous prompt (or whatever it is doing) to finish
    if (j.lastSentAt && now - j.lastSentAt < 8000) continue;           // give the hooks a moment to flip the state to working
    if (j.idx >= j.prompts.length) continue;
    if (allow && j.idx === 0 && !allow(j)) { Object.assign(j, { state: 'failed', error: 'not needed any more', doneAt: now }); dirty = true; continue; }
    const text = j.prompts[j.idx]; const before = { idx: j.idx, state: j.state, sentAt: j.sentAt, lastSentAt: j.lastSentAt };
    const t = budgetOf(j) ? unattended.timed(now, budgetOf(j)) : null;
    j.idx++; j.lastSentAt = now; j.sentAt = j.sentAt || now; j.state = j.idx >= j.prompts.length ? 'sent' : 'running'; if (t) j.deadline = t.deadline; dirty = true; save();
    const opening = j.fresh && before.idx === 0;
    const r = opening ? await start(j.fresh, text, t) : await send(watched, t ? t.note + text : text, t ? t.deadline : undefined);
    if (opening && r.ok) j.target = r.name;
    if (!r.ok && r.notRunning && before.idx === 0 && now - j.at < STARTUP_GRACE) { Object.assign(j, before); dirty = true; continue; }
    if (!r.ok && j.repeat) { done.push(rearm(j, now, r.error)); dirty = true; continue; }
    if (!r.ok) { j.state = 'failed'; j.error = r.error; dirty = true; done.push(j); continue; }
  }
  for (const j of load()) {
    const watched = j.fresh ? j.target : j.session;
    if ((j.state !== 'sent' && j.state !== 'running') || !j.deadline || !watched || !working(watched) || now < j.deadline + graceOf(budgetOf(j))) continue;
    await stop(watched); dirty = true;
    if (j.repeat) done.push(rearm(j, now, OVER)); else { Object.assign(j, { state: 'failed', error: OVER, doneAt: now }); done.push(j); }
  }
  // a job whose last prompt was sent is "done" once the session is idle again -> that is when we notify
  for (const j of load()) if (j.state === 'sent' && !isBusy(j.fresh ? j.target : j.session) && now - j.lastSentAt > 8000) { dirty = true; if (j.repeat) done.push(rearm(j, now)); else { j.state = 'done'; j.doneAt = now; done.push(j); } }
  if (dirty) save();
  // keep the list short: drop finished jobs older than a day
  const keep = load().filter(j => !(j.state === 'done' || j.state === 'failed') || now - (j.doneAt || j.lastSentAt || j.createdAt) < 86400e3 || (j.key && now < j.at + 86400e3));
  if (keep.length !== load().length) { list = keep; save(); }
  return done;
}

module.exports = { all, add, remove, setPaused, nextSlot, cancelResume, take, run, runOnce, useFile };
