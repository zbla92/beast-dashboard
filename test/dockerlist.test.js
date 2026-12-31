'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { EventEmitter } = require('node:events');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-dockerlist-')));
const bin = path.join(tmp, 'bin');
for (const d of [bin, path.join(tmp, 'state')]) fs.mkdirSync(d);
fs.cpSync(path.join(__dirname, '..', 'lib'), path.join(tmp, 'lib'), { recursive: true });
for (const c of ['tmux', 'ss']) fs.writeFileSync(path.join(bin, c), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
fs.writeFileSync(path.join(bin, 'docker'), `#!/bin/sh\necho '{"ID":"c1c1c1c1c1c1","Names":"from-cli","Image":"img","State":"running","Status":"Up","Ports":"","Labels":""}'\n`, { mode: 0o755 });
const PATH0 = process.env.PATH; process.env.PATH = bin + path.delimiter + PATH0;
delete process.env.BD_PROBE;
require(path.join(tmp, 'lib', 'probe.js')).snap = async () => null;
const rt = require(path.join(tmp, 'lib', 'runtime.js'));

let world = [], broken = false, held = null;
const asked = [];
const realGet = http.get;
http.get = (opts, onResponse) => {
  const req = new EventEmitter();
  req.destroy = e => req.emit('error', e);
  const all = opts.path === '/containers/json?all=1';
  asked.push(all ? 'all' : 'running');
  const body = JSON.stringify(world.filter(c => all || ['running', 'paused', 'restarting'].includes(c.State)));
  const answer = () => {
    if (broken) return req.emit('error', new Error('connect ENOENT'));
    const res = Object.assign(new EventEmitter(), { statusCode: 200, setEncoding: () => {} });
    onResponse(res);
    res.emit('data', body);
    res.emit('end');
  };
  if (all && held) held.push(answer); else process.nextTick(answer);
  return req;
};
test.after(() => { http.get = realGet; process.env.PATH = PATH0; fs.rmSync(tmp, { recursive: true, force: true }); });

const box = (n, State, Status = State) => ({ Id: String(n).repeat(64), Names: [`/box${n}`], Image: 'img', State, Status, Created: 1700000000 - n, Ports: [], Labels: {} });
const list = async () => {
  asked.length = 0;
  const snap = await rt.snapshot([]);
  return snap.containers.map(c => [c.name, c.state, c.status]);
};

test('a quiet tick asks only for the running containers and still returns all of them in order', async () => {
  world = [box(1, 'exited'), box(2, 'running', 'Up 1 minute'), box(3, 'created')];
  const rows = [['box1', 'exited', 'exited'], ['box2', 'running', 'Up 1 minute'], ['box3', 'created', 'created']];
  assert.deepStrictEqual(await list(), rows);
  assert.deepStrictEqual(asked, ['running', 'all']);
  world[1].Status = 'Up 2 minutes';
  rows[1][2] = 'Up 2 minutes';
  assert.deepStrictEqual(await list(), rows);
  assert.deepStrictEqual(asked, ['running']);
});

test('a paused or restarting container shows at once without the full list', async () => {
  world = [box(1, 'exited'), box(2, 'running')];
  rt.dockerChanged();
  await list();
  for (const state of ['paused', 'restarting', 'running']) {
    world[1] = box(2, state);
    assert.deepStrictEqual(await list(), [['box1', 'exited', 'exited'], ['box2', state, state]]);
    assert.deepStrictEqual(asked, ['running']);
  }
});

test('a container that starts, stops, appears or goes away shows on the next tick', async () => {
  world = [box(1, 'exited'), box(2, 'running')];
  rt.dockerChanged();
  await list();
  for (const next of [[box(1, 'running'), box(2, 'running')], [box(1, 'running'), box(2, 'exited')], [box(3, 'running'), box(1, 'running'), box(2, 'exited')], [box(3, 'running'), box(2, 'exited')], [box(4, 'running'), box(2, 'exited')]]) {
    world = next;
    assert.deepStrictEqual(await list(), next.map(c => [c.Names[0].slice(1), c.State, c.Status]));
    assert.deepStrictEqual(asked, ['running', 'all']);
  }
});

test('a stopped container removed outside the dashboard goes within five minutes', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1800000000000 });
  rt.dockerChanged();
  world = [box(1, 'exited'), box(2, 'running')];
  await list();
  world = [box(2, 'running')];
  t.mock.timers.tick(5 * 60 * 1000 - 1);
  assert.strictEqual((await list()).length, 2);
  t.mock.timers.tick(1);
  assert.strictEqual((await list()).length, 1);
});

test('a docker action from the dashboard makes the next list fresh, also with a list still on its way', async () => {
  world = [box(1, 'exited'), box(2, 'running')];
  rt.dockerChanged();
  held = [];
  const early = rt.snapshot([]);
  while (!held.length) await new Promise(setImmediate);
  world = [box(2, 'running')];
  rt.dockerChanged();
  held.shift()();
  held = null;
  assert.strictEqual((await early).containers.length, 2);
  assert.deepStrictEqual((await list()).map(r => r[0]), ['box2']);
});

test('without the socket the list comes from the docker CLI', async () => {
  broken = true;
  assert.deepStrictEqual(await list(), [['from-cli', 'running', 'Up']]);
  broken = false;
});
