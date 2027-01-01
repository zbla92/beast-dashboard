const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readJson, writeJson, wasCorrupt, sweepState, pruneBackups } = require('../lib/util');

test('a corrupt state file is moved aside, reported, and not overwritten', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-json-'));
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, '{"port": 87');
  assert.deepStrictEqual(readJson(file, { def: true }, true), { def: true });
  assert.ok(wasCorrupt(file));
  const kept = fs.readdirSync(dir).find(f => f.startsWith('settings.json.corrupt-'));
  assert.strictEqual(fs.readFileSync(path.join(dir, kept), 'utf8'), '{"port": 87');
  fs.rmSync(dir, { recursive: true });
});

test('a corrupt file outside state/ is left where it is', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-json-'));
  const file = path.join(dir, 'package.json');
  fs.writeFileSync(file, '<<<<<<< HEAD');
  assert.strictEqual(readJson(file, null), null);
  assert.deepStrictEqual(fs.readdirSync(dir), ['package.json']);
  assert.ok(!wasCorrupt(file));
  fs.rmSync(dir, { recursive: true });
});

test('a corrupt file from an earlier run still counts as corrupt', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-json-'));
  const file = path.join(dir, 'push.json');
  fs.writeFileSync(file + '.corrupt-1700000000000', '{');
  assert.ok(wasCorrupt(file));
  fs.rmSync(dir, { recursive: true });
});

test('the sweep at start removes the temp files of dead processes and the folders of the old run menu, nothing else', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-sweep-')), at = (...p) => path.join(dir, ...p);
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  const stay = ['settings.json', `settings.json.tmp-${process.pid}`, 'a.json.tmp-1', 'a.json.tmp-0', 'a.json.tmp-99999999999999', `a.json.tmp-${dead}-last`, `a.json.tmp-${dead}-0a1b`, `a.json.tmp-x${dead}`, `.tmp-${dead}`, `a.tmp-${dead}.json`, 'logs.json'];
  for (const f of [...stay, `settings.json.tmp-${dead}`]) fs.writeFileSync(at(f), 'x');
  for (const d of ['logs', 'cmds', 'exit', 'shows', `folder.tmp-${dead}`]) { fs.mkdirSync(at(d)); fs.writeFileSync(at(d, `x.tmp-${dead}`), 'x'); }
  sweepState(dir);
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), [...stay, 'shows', `folder.tmp-${dead}`].sort());
  for (const d of ['shows', `folder.tmp-${dead}`]) assert.deepStrictEqual(fs.readdirSync(at(d)), [`x.tmp-${dead}`]);
  fs.rmSync(dir, { recursive: true });
});

test('the sweep leaves a link and a file with the name of an old folder alone', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-sweep-')), state = path.join(dir, 'state'), other = path.join(dir, 'other');
  for (const d of [state, other]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(other, 'keep'), 'x');
  fs.symlinkSync(other, path.join(state, 'logs'));
  fs.writeFileSync(path.join(state, 'exit'), 'x');
  sweepState(state);
  assert.deepStrictEqual(fs.readdirSync(state).sort(), ['exit', 'logs']);
  assert.deepStrictEqual(fs.readdirSync(other), ['keep']);
  fs.rmSync(dir, { recursive: true });
});

test('the newest 7 nightly and 3 update backups survive a mixed set, and a file of neither kind is never deleted', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-prune-'));
  const nightly = ['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01'].map(n => `state-${n}.tar.gz`);
  const update = ['2026-12-20-update-235959', '2026-12-31-update-080000', '2026-12-31-update-101500', '2026-12-31-update-231500', '2027-01-01-update-000100'].map(n => `state-${n}.tar.gz`);
  const other = ['state-2020-01-01.tar.gz.part', 'state-2020-01-01-mine.tar.gz', 'state-2020-01-01-update-1.tar.gz', 'my-state-2020-01-01.tar.gz', 'moved-2020-01-01-101010', 'state-old.tar.gz'];
  for (const f of [...nightly, ...update, ...other]) fs.writeFileSync(path.join(dir, f), 'x');
  const want = [...nightly.slice(-7), ...update.slice(-3), ...other].sort();
  pruneBackups(dir);
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), want);
  pruneBackups(dir);
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), want);
  fs.rmSync(dir, { recursive: true });
});

test('a missing file is just the fallback; writeJson round-trips', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-json-'));
  const file = path.join(dir, 'x.json');
  assert.strictEqual(readJson(file, 7), 7);
  assert.ok(!wasCorrupt(file));
  writeJson(file, { a: 'č' });
  assert.deepStrictEqual(readJson(file, null), { a: 'č' });
  assert.deepStrictEqual(fs.readdirSync(dir), ['x.json']);
  fs.rmSync(dir, { recursive: true });
});
