'use strict';
const path = require('path');
const { readJson, writeJson, STATE } = require('./util');

const RESTING = new Set(['idle', 'needs-you', 'error']);
const WORKING = new Set(['working', 'background', 'permission']);
const QUIET = 30000;
const MAX_TRIES = 5;
const PERMISSION_WAIT = 10 * 60000;
const ANSWER = {
  question: 'The plan runs to the end without questions. Look into it and answer this yourself, take the most logical option, log it with plan note and carry on.',
  permission: 'Nobody answered in 10 minutes and the plan runs to the end on its own. Do not run this and do not work around it: prepare it, say it is left in the task\'s gate text and carry on with the rest.',
};

let FILE = path.join(STATE, 'plan-auto.json');
let map = null;
function useFile(file) { FILE = file; map = null; }
function load() { if (!map) map = readJson(FILE, {}); return map; }
function save() { writeJson(FILE, map); }

const continueMsg = topic => [
  `Continue the plan ${topic}: run plan use ${topic}, then plan show, and work it to the end. I turned on "Run to the end": that is my go for every task and phase, so do not stop for me and do not ask me anything.`,
  'When something is unclear, look into it, try it out and answer it yourself; when it still can\'t be settled, take the most logical step. Answer the open questions of the plan the same way, with plan answer. Log every other decision with plan note "<question>: <what you chose and why>".',
  'When a step fails, fix it or try another way. Where my rules tell you to stop so I can clear, just end the turn: the dashboard clears and continues by itself.',
  'Production, secrets, deleting data and messages to other people stay off limits without me: prepare that part, do not run it, say what is left in the task\'s gate text and go on.',
  'When the last task is done, read the whole log (events.jsonl next to plan.md) and end with what was done, step by step, what is left for me, and every question you decided yourself with your answer, so I can say what to change.',
].join('\n\n');

const stopMsg = topic => `I turned off "Run to the end" for the plan ${topic}. Finish the step you are on, mark it in the plan and end the turn. Do not start another step and do not clear the chat. From here on ask me when something is unclear, as usual.`;

function all() { return load(); }

function set(session, plan, now = Date.now()) {
  load()[session] = { session, id: plan.id, topic: plan.topic, at: now, firedAt: now, tries: 0 };
  save();
  return { ok: true, auto: load()[session] };
}

function remove(session) {
  if (!Object.hasOwn(load(), session)) return false;
  delete load()[session];
  save();
  return true;
}

function stop(session, state) {
  const a = load()[session];
  if (!a) return null;
  if (!WORKING.has(state)) { remove(session); return null; }
  a.stopping = true;
  save();
  return a;
}

const movesOf = (auto, rec, plan) => {
  const since = Math.max(rec.askedAt || 0, auto.firedAt || 0);
  return (plan.timeline || []).filter(e => e.session === auto.session && Date.parse(e.ts) > since);
};

function fired(session, progressed, now = Date.now()) {
  const a = load()[session];
  if (!a) return;
  Object.assign(a, { firedAt: now, tries: progressed ? 0 : (a.tries || 0) + 1 });
  save();
}

const pending = (jobs, session) => (jobs || []).some(j => j.session === session && j.state !== 'done' && j.state !== 'failed');

function check({ auto, rec, info, busy, plan, mode, jobs, now = Date.now() }) {
  if (auto.stopping) return { act: rec && !rec.gone && WORKING.has(info.state) ? 'wait' : 'off' };
  if (!rec || !plan || plan.archived || plan.status === 'done' || plan.finished) return { act: 'off' };
  if (rec.gone || info.mode !== 'chat') return { act: 'wait' };
  if (info.ask) return info.ask.kind === 'question' || now - info.ask.at > PERMISSION_WAIT ? { act: 'answer', rid: info.ask.rid, message: ANSWER[info.ask.kind === 'question' ? 'question' : 'permission'] } : { act: 'wait' };
  if (busy || !RESTING.has(info.state) || pending(jobs, auto.session)) return { act: 'wait' };
  const moves = movesOf(auto, rec, plan);
  const progressed = moves.some(e => e.type === 'done');
  if (!progressed && (auto.tries || 0) >= MAX_TRIES) return { act: 'wait', stuck: true };
  const clear = mode === 'phase' ? moves.some(e => e.type === 'phase') : mode !== 'off' && moves.some(e => e.type === 'done' || e.type === 'fail');
  if (clear) return { act: 'clear', progressed };
  const quiet = progressed ? QUIET : QUIET * 2 ** (auto.tries || 0);
  return { act: now - Math.max(info.since || 0, auto.firedAt || 0) < quiet ? 'wait' : 'go', progressed };
}

module.exports = { all, set, remove, stop, fired, check, continueMsg, stopMsg, useFile, MAX_TRIES, QUIET };
