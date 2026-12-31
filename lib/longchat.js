'use strict';
const settings = require('./settings');
const { ALARM_LIMITS } = require('./analytics');

let store = settings;
function init(o = {}) { if (o.store) store = o.store; }
const all = () => store.get().longDismissed || {};
function write(map) { store.update({ longDismissed: map }); }

function of(name, chat, compacts, bot) {
  if (compacts < ALARM_LIMITS.compacts || chat.mode !== 'chat' || chat.side || bot || all()[name] === chat.sessionId) return null;
  return { compacts };
}

function dismiss(name, sessionId) {
  if (!/^[A-Za-z0-9_.-]+$/.test(name || '') || !sessionId) return { ok: false, error: 'unknown session' };
  write({ ...all(), [name]: sessionId });
  return { ok: true };
}

function expire(alive) {
  const map = all(), gone = alive ? Object.keys(map).filter(name => !alive.has(name)) : [];
  if (gone.length) write(Object.fromEntries(Object.entries(map).filter(([name]) => !gone.includes(name))));
}

module.exports = { init, of, dismiss, expire };
