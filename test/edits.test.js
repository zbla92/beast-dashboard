const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const edits = require('../lib/edits');
const { flushCaches } = require('../lib/util');

const toolUse = (name, input) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'x', name, input }] } }) + '\n';
const schema = JSON.stringify({ tools: [{ name: 'Edit', description: 'edits', input_schema: { type: 'object' } }] }) + '\n';

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-edits-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  edits.init({});
  const main = path.join(dir, 'sess.jsonl');
  return { dir, main };
}

test('scan finds main and subagent edits, replace_all first, escaped paths, ignores schema mentions', async t => {
  const { dir, main } = setup(t);
  fs.writeFileSync(main, schema
    + toolUse('Edit', { file_path: '/r/a.js', old_string: 'x', new_string: 'y' })
    + toolUse('Edit', { replace_all: true, file_path: '/r/b.js', old_string: 'x', new_string: 'y' })
    + toolUse('Write', { file_path: '/r/we "ird"\\name.txt', content: 'z' })
    + toolUse('NotebookEdit', { notebook_path: '/r/n.ipynb', new_source: '' })
    + toolUse('Read', { file_path: '/r/read-only.js' }));
  const sub = path.join(dir, 'sess', 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, 'agent-1.jsonl'), toolUse('MultiEdit', { file_path: '/r/a.js', edits: [] }) + toolUse('Edit', { file_path: '/r/c.js' }));
  const out = await edits.scan(main);
  const by = Object.fromEntries(out.map(x => [x.path, x]));
  assert.deepStrictEqual(Object.keys(by).sort(), ['/r/a.js', '/r/b.js', '/r/c.js', '/r/n.ipynb', '/r/we "ird"\\name.txt'].sort());
  assert.strictEqual(by['/r/a.js'].by, 'both');
  assert.strictEqual(by['/r/a.js'].count, 2);
  assert.strictEqual(by['/r/c.js'].by, 'agent');
  assert.strictEqual(by['/r/b.js'].by, 'main');
  assert.strictEqual(by['/r/n.ipynb'].tool, 'NotebookEdit');
  assert.deepStrictEqual(await edits.scan('/nope/x.jsonl'), []);
  assert.deepStrictEqual(await edits.scan('not-a-transcript'), []);
});

test('incremental append reads only complete lines; a rewrite triggers a full re-read', async t => {
  const { main } = setup(t);
  fs.writeFileSync(main, toolUse('Edit', { file_path: '/r/a.js' }));
  assert.deepStrictEqual((await edits.scan(main)).map(x => x.path), ['/r/a.js']);
  const half = toolUse('Edit', { file_path: '/r/b.js' });
  fs.appendFileSync(main, half.slice(0, 20));
  assert.deepStrictEqual((await edits.scan(main)).map(x => x.path), ['/r/a.js']);
  fs.appendFileSync(main, half.slice(20) + toolUse('Edit', { file_path: '/r/a.js' }));
  const after = await edits.scan(main);
  assert.deepStrictEqual(after.map(x => x.path).sort(), ['/r/a.js', '/r/b.js']);
  assert.strictEqual(after.find(x => x.path === '/r/a.js').count, 2);
  assert.strictEqual(after[0].path, '/r/a.js');
  fs.writeFileSync(main, toolUse('Write', { file_path: '/r/only.js' }));
  assert.deepStrictEqual((await edits.scan(main)).map(x => x.path), ['/r/only.js']);
});

test('large deltas go through grep and give the same hits', async t => {
  const { main } = setup(t);
  const filler = JSON.stringify({ type: 'user', pad: 'x'.repeat(1024 * 1024) }) + '\n';
  let body = '';
  for (let i = 0; i < 9; i++) body += filler + toolUse('Edit', { replace_all: false, file_path: `/r/f${i}.js` });
  fs.writeFileSync(main, body);
  const out = await edits.scan(main);
  assert.strictEqual(out.length, 9);
  assert.strictEqual(out[0].path, '/r/f8.js');
});

test('byPath lists sessions that edited a file, newest first, with label and live session', async t => {
  const { dir } = setup(t);
  const now = Date.now();
  const mk = (name, lines, mtime) => { const f = path.join(dir, name + '.jsonl'); fs.writeFileSync(f, lines); fs.utimesSync(f, mtime / 1000, mtime / 1000); return f; };
  const older = mk('old', toolUse('Edit', { file_path: '/r/shared.js' }), now - 3600e3);
  const newer = mk('new', toolUse('Edit', { file_path: '/r/shared.js' }) + toolUse('Write', { file_path: '/r/own.js' }), now - 60e3);
  const ancient = mk('ancient', toolUse('Edit', { file_path: '/r/shared.js' }), now - 30 * 864e5);
  edits.init({
    entries: () => [
      { id: 'o', file: older, lastAt: now - 3600e3, title: 'old one' },
      { id: 'n', file: newer, lastAt: now - 60e3, title: 'new one' },
      { id: 'a', file: ancient, lastAt: now - 30 * 864e5 },
    ],
    live: id => id === 'n' ? 'bd-1' : null,
    label: id => id === 'o' ? 'Labelled' : null,
  });
  assert.strictEqual(edits.indexReady(), false);
  await edits.refreshIndex(true);
  assert.strictEqual(edits.indexReady(), true);
  const hits = edits.byPath('/r/shared.js');
  assert.deepStrictEqual(hits.map(h => h.sessionId), ['n', 'o']);
  assert.strictEqual(hits[0].live, 'bd-1');
  assert.strictEqual(hits[1].label, 'Labelled');
  assert.strictEqual(hits[0].label, 'new one');
  assert.deepStrictEqual(edits.byPath('/r/own.js').map(h => h.sessionId), ['n']);
  assert.deepStrictEqual(edits.byPath('/r/none.js'), []);
});

test('cwdsOf counts the folders of a transcript and its subagents, also past the inline limit and across appends', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-cwds-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  edits.init({});
  const main = path.join(root, 's.jsonl');
  const line = cwd => JSON.stringify({ type: 'user', cwd, message: { content: 'x'.repeat(2000) } }) + '\n';
  fs.writeFileSync(main, line('/r/a').repeat(200) + line('/r/b').repeat(2));
  const sub = path.join(root, 's', 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, 'agent-1.jsonl'), line('/r/b'));
  const count = async () => Object.fromEntries((await edits.cwdsOf(main)).map(c => [c.dir, c.count]));
  assert.deepStrictEqual(await count(), { '/r/a': 200, '/r/b': 3 });
  fs.appendFileSync(main, line('/r/c'));
  assert.deepStrictEqual(await count(), { '/r/a': 200, '/r/b': 3, '/r/c': 1 });
  assert.deepStrictEqual(await edits.cwdsOf('not-a-transcript'), []);
});

function countingGrep(dir) {
  const log = path.join(dir, 'grep.log');
  const bin = path.join(dir, 'grep.sh');
  fs.writeFileSync(bin, `#!/bin/sh\necho "$#" >> ${log}\nexec /usr/bin/grep "$@"\n`, { mode: 0o755 });
  return { bin, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).length : 0) };
}

const bigLine = (extra = {}) => JSON.stringify({ type: 'user', pad: 'x'.repeat(300 * 1024), ...extra }) + '\n';

test('one grep finds both the edits and the folders of a large delta, same as the inline scan', async t => {
  const { dir, main } = setup(t);
  const body = bigLine({ cwd: '/r/a' }) + toolUse('Edit', { file_path: '/r/a.js' }) + bigLine({ cwd: '/r/b' }) + toolUse('Write', { file_path: '/r/b.js' }) + toolUse('Edit', { file_path: '/r/a.js' });
  fs.writeFileSync(main, body);
  const g = countingGrep(dir);
  edits.init({ grep: g.bin });
  const viaGrep = await edits.scan(main);
  const dirs = await edits.cwdsOf(main);
  assert.strictEqual(g.calls(), 1);
  const small = path.join(dir, 'small.jsonl');
  fs.writeFileSync(small, body.replace(/x{1000,}/g, 'x'));
  edits.init({});
  const inline = await edits.scan(small);
  assert.deepStrictEqual(viaGrep.map(x => [x.path, x.tool, x.count, x.by]), inline.map(x => [x.path, x.tool, x.count, x.by]));
  assert.deepStrictEqual(Object.fromEntries(dirs.map(c => [c.dir, c.count])), { '/r/a': 1, '/r/b': 1 });
  assert.deepStrictEqual(Object.fromEntries((await edits.cwdsOf(small)).map(c => [c.dir, c.count])), { '/r/a': 1, '/r/b': 1 });
});

test('the index survives a restart and only the appended bytes are scanned', async t => {
  const { dir, main } = setup(t);
  const file = path.join(dir, 'edits-index.json');
  const g = countingGrep(dir);
  fs.writeFileSync(main, bigLine({ cwd: '/r/a' }) + bigLine() + toolUse('Edit', { file_path: '/r/a.js' }));
  edits.init({ grep: g.bin, file });
  await edits.scan(main);
  assert.strictEqual(g.calls(), 1);
  flushCaches();
  assert.ok(fs.existsSync(file));
  edits.init({ grep: g.bin, file });
  const again = await edits.scan(main);
  assert.strictEqual(g.calls(), 1);
  assert.deepStrictEqual(again.map(x => [x.path, x.count]), [['/r/a.js', 1]]);
  assert.deepStrictEqual((await edits.cwdsOf(main)).map(c => [c.dir, c.count]), [['/r/a', 1]]);
  fs.appendFileSync(main, toolUse('Write', { file_path: '/r/b.js' }));
  const grown = await edits.scan(main);
  assert.deepStrictEqual(grown.map(x => x.path).sort(), ['/r/a.js', '/r/b.js']);
  assert.strictEqual(g.calls(), 1);
});

test('a large addition is read from the saved place in blocks, also when a line crosses two of them', async t => {
  const { dir, main } = setup(t);
  const g = countingGrep(dir);
  fs.writeFileSync(main, bigLine() + toolUse('Edit', { file_path: '/r/a.js' }));
  edits.init({ grep: g.bin });
  await edits.scan(main);
  const wide = '/r/' + 'č'.repeat(500) + '.js', half = toolUse('Write', { file_path: '/r/half.js' });
  let more = '';
  for (let i = 0; i < 1200; i++) more += toolUse('Edit', { file_path: wide, new_string: 'x'.repeat(i) });
  fs.appendFileSync(main, more + half.slice(0, 60));
  const grown = await edits.scan(main);
  assert.deepStrictEqual(Object.fromEntries(grown.map(x => [x.path, x.count])), { '/r/a.js': 1, [wide]: 1200 });
  fs.appendFileSync(main, half.slice(60));
  assert.strictEqual((await edits.scan(main)).find(x => x.path === '/r/half.js').count, 1);
  assert.strictEqual(g.calls(), 1);
});

test('when grep fails the file is read in blocks instead', async t => {
  const { main } = setup(t);
  fs.writeFileSync(main, bigLine({ cwd: '/r/a' }) + toolUse('Edit', { file_path: '/r/a.js' }));
  edits.init({ grep: '/nonexistent/grep' });
  assert.deepStrictEqual((await edits.scan(main)).map(x => x.path), ['/r/a.js']);
  assert.deepStrictEqual(await edits.cwdsOf(main), [{ dir: '/r/a', count: 1 }]);
});

test('a persisted entry for a shrunk or missing file is dropped and the file is read again from the start', async t => {
  const { dir, main } = setup(t);
  const file = path.join(dir, 'edits-index.json');
  const gone = path.join(dir, 'gone.jsonl');
  fs.writeFileSync(main, toolUse('Edit', { file_path: '/r/a.js' }) + toolUse('Edit', { file_path: '/r/b.js' }));
  fs.writeFileSync(gone, toolUse('Edit', { file_path: '/r/g.js' }));
  edits.init({ file });
  await edits.scan(main);
  await edits.scan(gone);
  flushCaches();
  assert.deepStrictEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).files).sort(), [gone, main].sort());
  fs.rmSync(gone);
  fs.writeFileSync(main, toolUse('Write', { file_path: '/r/only.js' }));
  edits.init({ file });
  assert.deepStrictEqual((await edits.scan(main)).map(x => x.path), ['/r/only.js']);
});

test('an index file of another version is ignored', async t => {
  const { dir, main } = setup(t);
  const file = path.join(dir, 'edits-index.json');
  fs.writeFileSync(file, JSON.stringify({ v: 99, files: { [main]: { ino: 1, size: 1, mtime: 1, offset: 1, hits: [], cwds: [] } } }));
  fs.writeFileSync(main, toolUse('Edit', { file_path: '/r/a.js' }));
  edits.init({ file });
  assert.deepStrictEqual((await edits.scan(main)).map(x => x.path), ['/r/a.js']);
});

test('a line taken back and replaced by a longer one is not read on from the middle', async t => {
  const { main } = setup(t);
  const keep = toolUse('Edit', { file_path: '/r/kept.js' });
  fs.writeFileSync(main, keep + toolUse('Edit', { file_path: '/r/withdrawn.js' }));
  await edits.scan(main);
  fs.writeFileSync(main, keep + toolUse('Write', { file_path: '/r/real-one.js' }) + toolUse('Write', { file_path: '/r/next.js' }));
  assert.deepStrictEqual((await edits.scan(main)).map(x => x.path).sort(), ['/r/kept.js', '/r/next.js', '/r/real-one.js']);
});
