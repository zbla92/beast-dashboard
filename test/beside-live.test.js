'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const besideLive = vm.runInNewContext(`${app.slice(app.indexOf('function besideLive('), app.indexOf('function renderConversation('))}; besideLive`);

const AT = 100000;
const asked = (id, ts) => ({ id, role: 'user', ts }), said = (id, ts, more) => ({ id, role: 'assistant', ts, ...more });
const shown = (...turns) => besideLive(turns, AT).map(t => t.id).join();
const before = [asked('u1', AT - 9000), said('a1', AT - 1900, { answered: true })];

test('an answer that ended just before your next message stays, also before that message is in the transcript', () => {
  assert.strictEqual(shown(...before), 'u1,a1');
  assert.strictEqual(shown(...before, asked('u2', AT + 20)), 'u1,a1,u2');
  assert.strictEqual(shown(asked('u1', AT - 9000), said('a1', AT - 1900, { stopped: 500 }), asked('u2', AT + 20)), 'u1,a1,u2');
});

test('the saved part of the live answer stays hidden, also when you write in the middle of it', () => {
  assert.strictEqual(shown(...before, asked('u2', AT + 20), said('a2', AT + 2000)), 'u1,a1,u2');
  assert.strictEqual(shown(...before, asked('u2', AT + 20), said('a2', AT + 2000), asked('u3', AT + 9000), said('a3', AT + 9500)), 'u1,a1,u2,u3');
  assert.strictEqual(shown(...before, asked('u2', AT + 20), said('a2', AT + 600), asked('u3', AT + 1000)), 'u1,a1,u2,u3');
  assert.strictEqual(shown(asked('u1', AT - 9000), said('a1', AT - 500)), 'u1');
});
