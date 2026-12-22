'use strict';
const accesses = require('./accesses');

const LOGIN_NEEDED = /^[\s`*>]*(login needed\b[^\n]*)/i;
const LOGIN_SITE = /login needed\b[^\n]*?\b((?:[a-z0-9-]{1,63}\.){1,5}[a-z][a-z0-9-]{0,62})\b/i;
const POLL_MS = 2000, WAIT_MS = 10 * 60 * 1000;
const NO_CREDENTIALS = 'this bot does not get credentials: only Claude bots do';
const delay = ms => new Promise(r => setTimeout(r, ms));
const done = body => ({ status: 200, body: { ok: true, ...body } });
const fail = (status, error) => ({ status, body: { ok: false, error } });

function loginOf(bot, line) {
  const m = LOGIN_SITE.exec(line);
  if (!m) return { bot, site: null };
  const site = m[1].toLowerCase().replace(/^www\./, '');
  const base = site.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50);
  const name = accesses.nameError(`${base}_USER`) ? 'SITE_' + base : base;
  return { bot, site, user: `${name}_USER`, password: `${name}_PASSWORD` };
}

function loginCard(bot, text) {
  const m = LOGIN_NEEDED.exec(text || '');
  return m && { kind: 'login', text: `${bot} needs a login: ${m[1].trim()}`, login: loginOf(bot, m[1]) };
}

function createBotAccess({ store, training, claudeGet, raise, hasOpenCard, openChat, isIdle, restart, send, pollMs = POLL_MS, waitMs = WAIT_MS }) {
  const held = new Map();
  const isBot = session => !!(store.specialistOfTmux(session) || (claudeGet(session) || {}).specialist);

  function watcherOf(session, folder) {
    if (store.botOfThread(session)) return { session, cwd: folder };
    const run = store.getRun(session);
    return run && run.verified && run.caller && !isBot(run.caller) ? { session: run.caller, cwd: run.callerCwd } : null;
  }

  function ask(session, folder, name, note) {
    const bot = store.specialistOfTmux(session);
    if (!bot || (claudeGet(session) || {}).specialist !== bot) return fail(409, 'the dashboard does not know which bot this chat belongs to');
    const bad = accesses.nameError(name);
    if (bad) return fail(400, bad);
    const p = store.get(bot);
    if (p.provider !== 'claude') return fail(409, NO_CREDENTIALS);
    const to = watcherOf(session, folder);
    if (!to) return fail(409, `nobody is watching this call, so there is no chat to ask in: finish now and say in your answer that you need ${name}`);
    const why = note ? accesses.mask(accesses.values(p.dir), note) : '';
    raise({ session: to.session, cwd: to.cwd, kind: 'credential', access: { bot, name }, text: `${bot} needs ${name}${why ? ': ' + why : ''}` });
    return done({ bot, name });
  }

  function chatAnswered(session, text) {
    const bot = store.botOfThread(session);
    const card = bot && loginCard(bot, text);
    if (!card) return;
    const p = store.get(bot);
    if (p.provider === 'claude') raise({ session, cwd: p.dir, ...card, text: accesses.mask(accesses.values(p.dir), card.text) });
  }

  function hold(p, bot, fresh, what) {
    const key = `${p.session} ${bot}`;
    const h = held.get(key) || { key, session: p.session, cwd: p.cwd, bot, own: store.threadOfTmux(p.session) === bot, fresh: false, whats: [], going: false };
    h.fresh = h.fresh || fresh;
    h.whats.push(what);
    held.set(key, h);
  }

  async function goOn(h) {
    const opened = await openChat(h.bot);
    const session = opened.thread.tmux;
    for (const end = Date.now() + waitMs; h.fresh && !opened.started && !(await isIdle(session));) {
      if (Date.now() >= end) throw new Error('the chat was busy for too long');
      await delay(pollMs);
    }
    if (hasOpenCard(h.session, h.bot)) { h.going = false; return; }
    held.delete(h.key);
    if (h.fresh && !opened.started) {
      const r = await restart(session);
      if (!r.ok) throw new Error(r.error);
    }
    const s = await send(session, `${h.whats.join(' ')} Go on with the task.`);
    if (!s.ok) throw new Error(s.error);
  }

  async function callAgain(h) {
    held.delete(h.key);
    const s = await send(h.session, `${h.whats.join(' ')} Call the ${h.bot} bot again with the same task.`);
    if (!s.ok) throw new Error(s.error);
  }

  function settled(p) {
    const { bot } = p.login || p.access || {};
    const h = held.get(`${p.session} ${bot}`);
    if (!h || h.going || hasOpenCard(p.session, bot)) return;
    h.going = true;
    (h.own ? goOn(h) : callAgain(h)).catch(e => {
      if (held.get(h.key) === h) held.delete(h.key);
      raise({ session: h.session, cwd: h.cwd, kind: 'other', text: `${h.whats.join(' ')} The chat could not be told: ${e.message}. Tell it yourself${h.own && h.fresh ? ' after restarting it' : ''}.` });
    }).catch(e => console.error(`bot ${bot}: ${e.message}`));
  }

  async function save(p, values) {
    const { bot, name, site, user, password } = p.login || p.access || {};
    const wanted = site ? [[user, `${site} login`], [password, `${site} password`]] : name ? [[name, '']] : null;
    if (!wanted) return fail(400, 'this card has nothing to save');
    if (!values || typeof values !== 'object' || Array.isArray(values) || Object.keys(values).length !== wanted.length || wanted.some(([n]) => typeof values[n] !== 'string' || !values[n])) return fail(400, `type ${wanted.length > 1 ? 'both values' : 'a value'}`);
    const kept = Object.fromEntries(training.accessList(bot).accesses.map(a => [a.name, a.note]));
    for (const [n, note] of wanted) await training.setAccess(bot, { name: n, value: values[n], note: note || kept[n] || '' });
    hold(p, bot, true, p.login ? `The ${site} login is saved in the ${bot} bot's credentials as ${user} and ${password}.` : `${name} is saved in the ${bot} bot's credentials.`);
    return done();
  }

  async function loggedIn(p) {
    if (!p.login) return fail(400, 'this card has no login');
    store.get(p.login.bot);
    hold(p, p.login.bot, false, `I logged in${p.login.site ? ' to ' + p.login.site : ''} in the bot browser.`);
    return done();
  }

  return { isBot, ask, chatAnswered, save, loggedIn, settled };
}

module.exports = { createBotAccess, loginCard };
