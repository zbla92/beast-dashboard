'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { create } = require('../lib/autorestore');

function setup(chats = []) {
  const clock = { at: 1e12 }, due = create({ restorable: () => chats, now: () => clock.at });
  return { clock, chats, names: n => due(n).list.map(r => r.tmux), due };
}

test('the first look after a start brings back what is gone, up to a week old', () => {
  const s = setup([{ tmux: 'claude-a', gone: 1e12 - 1000 }, { tmux: 'claude-old', gone: 1e12 - 8 * 86400e3 }]);
  assert.deepStrictEqual(s.names(0), ['claude-a']);
  assert.deepStrictEqual(s.names(1), []);
});

test('chats that all vanish at once while the dashboard runs come back, after a second look', () => {
  const s = setup();
  s.names(2);
  s.chats.push({ tmux: 'claude-a', gone: s.clock.at }, { tmux: 'claude-b', gone: s.clock.at });
  assert.deepStrictEqual(s.due(0), { list: [], wait: 5000 });
  s.clock.at += 5000;
  assert.deepStrictEqual(s.names(0), ['claude-a', 'claude-b']);
});

test('one ended chat among running ones, and a list that was empty for a moment, bring nothing back', () => {
  const s = setup();
  s.names(2);
  s.chats.push({ tmux: 'claude-a', gone: s.clock.at });
  assert.deepStrictEqual(s.names(1), []);
  s.names(0);
  s.clock.at += 1000;
  s.names(1);
  s.clock.at += 20000;
  assert.deepStrictEqual(s.due(0), { list: [], wait: 5000 });
});

test('chats gone long before are left alone, and a chat that keeps dying is not restarted in a loop', () => {
  const s = setup([{ tmux: 'claude-before', gone: 1e12 - 3600e3 }]);
  s.names(1);
  s.chats.push({ tmux: 'claude-a', gone: s.clock.at });
  s.names(0);
  s.clock.at += 5000;
  assert.deepStrictEqual(s.names(0), ['claude-a']);
  s.clock.at += 5000;
  s.names(1);
  s.chats[1].gone = s.clock.at;
  s.names(0);
  s.clock.at += 5000;
  assert.deepStrictEqual(s.names(0), []);
});
