'use strict';

const TAG = '[unattended run]';
const pad = n => String(n).padStart(2, '0');
const stamp = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };

function timed(start, budgetMin) {
  const deadline = start + budgetMin * 60000;
  const note = [
    `${TAG} started ${stamp(start)}, budget ${budgetMin} min, finish by ${stamp(deadline)} (local time)`,
    'Nobody is watching this run. Finish within the budget, check your work while there is time, and if time runs low, stop and leave a short hand-off of what is done and what is left.',
    'If something about the task or the environment is broken (a missing file, a credential that fails, a tool that fails silently), report it with bd-report "<what is wrong>" and carry on with what you can.',
  ].join('\n');
  return { note: note + '\n\n', deadline };
}

function strip(text) {
  const s = String(text || '');
  if (!s.startsWith(TAG + ' ')) return s;
  const end = s.indexOf('\n\n');
  return end < 0 ? '' : s.slice(end + 2);
}

module.exports = { TAG, timed, strip };
