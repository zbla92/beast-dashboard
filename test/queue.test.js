'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

test('waiting status and tooltip follow the agent in each chat', () => {
  const FEAT = {};
  const h = (tag, attrs, ...kids) => ({ ...attrs, kids, append(...items) { kids.push(...items); } });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/f-queue.js'), 'utf8'), {
    FEAT, h, claudeOf: name => ({ account: name }), isCodexChat: chat => chat.account === 'work',
    hm: () => '12:00',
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

const queuePage = () => {
  const schedule = require('../lib/schedule');
  schedule.useFile(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-queue-')), 'schedule.json'));
  const page = { schedule, toasts: [], undos: [], down: new Set() };
  const h = (tag, attrs, ...kids) => ({ ...attrs, kids: kids.flat().filter(Boolean), append(...items) { this.kids.push(...items.flat().filter(Boolean)); }, classList: { add() {}, contains: () => false }, remove() {} });
  const routes = {
    state: () => ({ claude: { schedule: structuredClone(schedule.all()) } }),
    schedule: b => schedule.add(b.session, Date.now(), b.prompts, { whenFree: true, msgId: b.msgId }),
    'schedule-remove': b => schedule.remove(b.id),
    'schedule-move': b => schedule.move(b.id, b.dir),
  };
  const FEAT = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/f-queue.js'), 'utf8'), {
    FEAT, h, ico: () => null, claudeOf: () => ({}), isCodexChat: () => false, setTimeout: () => 0,
    toast: msg => page.toasts.push(msg), $: () => ({ append: el => page.undos.push(el.kids[1].onclick) }),
    api: async (route, body) => {
      if (page.down.has(route)) throw new Error('offline');
      return routes[route](body);
    },
  });
  page.queue = (...texts) => texts.forEach(text => schedule.add('demo', Date.now(), [text], { whenFree: true }));
  page.texts = () => schedule.all().filter(j => j.state === 'waiting').map(j => j.prompts.join(' + '));
  page.cancelButton = text => {
    const jobs = schedule.all().filter(j => j.state === 'waiting');
    const rows = FEAT.queue.stack('demo', { waiting: [], jobs: structuredClone(jobs), C: {}, refresh() {} }).kids[0].kids;
    return rows[jobs.findIndex(j => j.prompts[0] === text)].kids[2].kids.at(-1);
  };
  page.settle = () => new Promise(done => setImmediate(done));
  return page;
};

test('cancel then undo puts a queued message back in its place, also after the queue changed', async () => {
  const page = queuePage();
  page.queue('first', 'second\n/tmp/photo.png', 'third');
  const button = page.cancelButton('second\n/tmp/photo.png');
  button.onclick();
  button.onclick();
  await page.settle();
  assert.deepEqual(page.texts(), ['first', 'third']);
  assert.equal(page.undos.length, 1);
  page.schedule.remove(page.schedule.all()[0].id);
  page.queue('fourth');
  page.undos[0]();
  await page.settle();
  assert.deepEqual(page.texts(), ['second\n/tmp/photo.png', 'third', 'fourth']);
  assert.equal(page.toasts.at(-1), 'back in the queue');
});

test('two cancelled messages come back in order, whichever is undone first', async () => {
  const page = queuePage();
  page.queue('a', 'b', 'c');
  for (const text of ['a', 'b']) {
    page.cancelButton(text).onclick();
    await page.settle();
  }
  page.undos[1]();
  await page.settle();
  page.undos[0]();
  await page.settle();
  assert.deepEqual(page.texts(), ['a', 'b', 'c']);
});

test('a message that already went out is not removed, so it cannot be queued twice', async () => {
  const page = queuePage();
  page.queue('gone');
  const button = page.cancelButton('gone');
  await page.schedule.runOnce(() => false, async () => ({ ok: true }), async () => true);
  button.onclick();
  await page.settle();
  assert.equal(page.undos.length, 0);
  assert.match(page.toasts[0], /no longer in the queue/);
});

test('a failed cancel or undo says so, and undo can be tried again', async () => {
  const page = queuePage();
  page.queue('keep', 'me');
  page.down.add('schedule-remove');
  page.cancelButton('me').onclick();
  await page.settle();
  assert.equal(page.toasts.at(-1), 'Not removed: offline');
  assert.equal(page.undos.length, 0);
  page.down = new Set(['schedule']);
  page.cancelButton('me').onclick();
  await page.settle();
  page.undos[0]();
  await page.settle();
  assert.equal(page.toasts.at(-1), 'Not back in the queue: offline');
  page.down.clear();
  page.undos[1]();
  await page.settle();
  assert.deepEqual(page.texts(), ['keep', 'me']);
});
