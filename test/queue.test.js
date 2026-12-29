'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('waiting status and tooltip follow the agent in each chat', () => {
  const FEAT = {};
  const h = (tag, attrs, ...kids) => ({ ...attrs, kids, append(...items) { kids.push(...items); } });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/f-queue.js'), 'utf8'), {
    FEAT, h, claudeOf: name => ({ account: name }), isCodexChat: chat => chat.account === 'work',
  });
  for (const [name, agent] of [['work', 'Codex'], ['personal', 'Claude']]) {
    const stack = FEAT.queue.stack(name, { waiting: [{ text: 'hello', at: 0 }], jobs: [] });
    const row = stack.kids[0].kids[0][0];
    assert.equal(row.kids[1].kids[0], 'Waiting for ' + agent);
    assert.ok(row.title.includes(agent));
    assert.ok(row.title.includes(agent === 'Codex' ? 'when the turn ends' : 'as soon as it can'));
  }
});

test('the settings and the help say that Codex reads a sent message when the turn ends', () => {
  const help = fs.readFileSync(path.join(__dirname, '../public/f-help-topics.js'), 'utf8');
  assert.match(fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8'), /a running command moves to the background · Codex reads it when the turn ends/);
  assert.match(help, /In a Codex chat the message is held until the turn ends/);
});
