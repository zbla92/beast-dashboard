'use strict';
const { run } = require('./util');
const { visibleText } = require('../public/shared-chat');

const MINUTE = 60000;
const KEEP = { open: 2 * MINUTE, draft: 2 * MINUTE, closed: 10 * MINUTE, merged: 1440 * MINUTE, none: 10 * MINUTE };
const PAUSE = 10 * MINUTE;
const KEEP_COUNT = 1000;
const AT_ONCE = 3;
const WAITING = 100;
const TIMEOUT = 8000;
const FIELDS = '{title, author: .user.login, state, draft, merged}';
const REPO = /^[a-z\d][a-z\d-]{0,38}\/(?!\.+$)[\w.-]{1,100}$/i;
const NUMBER = /^[1-9]\d{0,9}$/;
const LOGIN = /^[a-z\d][\w-]*$/i;
const ACTIVE = '';

let ask, now, kept, asked, queue, running, pausedUntil, paused, others, seenBy;
function init(opts = {}) {
  ask = opts.ask || ((args, token) => run('gh', args, { timeout: TIMEOUT, env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', ...(token && { GH_TOKEN: token }) } }));
  now = opts.now || Date.now;
  kept = new Map(); asked = new Map(); queue = []; running = 0; pausedUntil = 0;
  paused = new Map(); others = { until: 0 }; seenBy = new Map();
}
init();

const stateOf = d => d.merged ? 'merged' : d.state === 'closed' ? 'closed' : d.draft ? 'draft' : 'open';

async function listOthers() {
  const r = await ask(['auth', 'status', '--hostname', 'github.com', '--json', 'hosts']);
  try {
    return JSON.parse(r.stdout).hosts['github.com'].filter(h => !h.active && h.state === 'success' && LOGIN.test(h.login)).map(h => h.login);
  } catch { return []; }
}

function otherLogins() {
  if (now() >= others.until) others = { until: now() + PAUSE, list: listOthers() };
  return others.list;
}

async function read(login, repo, number) {
  if (now() < pausedUntil) throw new Error('paused');
  if (now() < (paused.get(login) || 0)) return { skipped: true };
  let token;
  if (login !== ACTIVE) {
    const t = await ask(['auth', 'token', '--hostname', 'github.com', '--user', login]);
    token = t.ok && t.stdout.trim();
    if (!token) { paused.set(login, now() + PAUSE); return { skipped: true }; }
  }
  const r = await ask(['api', '--hostname', 'github.com', '--method', 'GET', `repos/${repo}/pulls/${number}`, '--jq', FIELDS], token);
  if (r.ok) {
    const d = JSON.parse(r.stdout);
    if (typeof d.title !== 'string') throw new Error('no title');
    return { pull: { repo, number, title: visibleText(d.title), author: d.author || null, state: stateOf(d) } };
  }
  if (/rate limit|\(HTTP 401\)/i.test(r.stderr)) { paused.set(login, now() + PAUSE); return { skipped: true }; }
  if (/\(HTTP (?:403|404|410|451)\)/.test(r.stderr)) return {};
  if (!/\(HTTP \d+\)/.test(r.stderr)) pausedUntil = now() + (r.code === 'ENOENT' || r.code === 4 ? PAUSE : MINUTE);
  throw new Error('no answer');
}

async function load(repo, number) {
  const owner = repo.split('/')[0].toLowerCase(), first = seenBy.get(owner) || ACTIVE;
  let skipped = false;
  const tryLogin = async login => {
    const r = await read(login, repo, number);
    if (r.skipped) skipped = true;
    if (r.pull && login !== first) {
      seenBy.set(owner, login);
      if (seenBy.size > KEEP_COUNT) seenBy.delete(seenBy.keys().next().value);
    }
    return r.pull;
  };
  const pull = await tryLogin(first);
  if (pull) return pull;
  for (const login of [ACTIVE, ...await otherLogins()]) {
    const found = login !== first && await tryLogin(login);
    if (found) return found;
  }
  if (skipped) throw new Error('a login could not be asked');
  return null;
}

async function slot(work) {
  if (running >= AT_ONCE) {
    if (queue.length >= WAITING) throw new Error('too many at once');
    await new Promise(go => queue.push(go));
  } else running++;
  try { return await work(); } finally {
    const next = queue.shift();
    if (next) next(); else running--;
  }
}

function keep(key, pull) {
  kept.delete(key);
  kept.set(key, { pull, until: now() + KEEP[pull ? pull.state : 'none'] });
  if (kept.size > KEEP_COUNT) kept.delete(kept.keys().next().value);
}

const answer = pull => pull ? { status: 200, pull } : { status: 404, error: 'no pull request' };

async function get(repo, number) {
  if (!REPO.test(repo) || !NUMBER.test(number)) return { status: 400, error: 'not a pull request' };
  const key = `${repo}#${number}`.toLowerCase(), old = kept.get(key);
  if (old && now() < old.until) return answer(old.pull);
  if (!asked.has(key)) {
    asked.set(key, slot(() => load(repo, Number(number))).then(pull => { keep(key, pull); return pull; }).finally(() => asked.delete(key)));
  }
  try { return answer(await asked.get(key)); } catch { return old ? answer(old.pull) : { status: 503, error: 'no answer about this pull request' }; }
}

module.exports = { init, get };
