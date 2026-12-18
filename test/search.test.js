const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-search-'));
process.env.HOME = HOME;
process.env.BD_COMPANY_DIR = path.join(HOME, '.claude-company');
const { search } = require('../lib/search');
test.after(() => fs.rmSync(HOME, { recursive: true, force: true }));

const hasRg = (() => { try { execFileSync('rg', ['--version']); return true; } catch { return false; } })();
const TOOLS = [['rg', undefined, hasRg ? false : 'ripgrep is not installed'], ['grep', 'grep', false]];
const line = (text, n) => JSON.stringify({ type: 'user', cwd: '/w/demo', timestamp: `2026-01-01T00:00:0${n}.000Z`, message: { role: 'user', content: text } });
function write(login, rel, lines) {
  const f = path.join(HOME, login, 'projects', rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, lines.join('\n') + '\n');
}
write('.claude', '-w-demo/one.jsonl', [line('nothing here', 1), line('the Walrus sings', 2)]);
write('.claude', '-w-demo/notes.txt', [line('the walrus is not a transcript', 1)]);
write('.claude', '-w-demo/.ignore', ['*.jsonl']);
write('.claude', '.hidden/two.jsonl', [line('a hidden walrus', 3)]);
write('.claude', '-w-demo/one/subagents/agent-1.jsonl', [line('a walrus only a subagent saw', 8)]);
write('.claude-company', '-w-demo/three.jsonl', ['{"type":"attachment","data":"\0"}', line('walrus after a NUL byte', 4)]);
write('.claude-company', '-w-demo/four.jsonl', [line('a.b [c', 5), line('aXb', 6)]);
for (let i = 0; i < 45; i++) {
  write('.claude', `-w-many/p${i}.jsonl`, [line('a pelican', 7)]);
  fs.utimesSync(path.join(HOME, '.claude', 'projects', '-w-many', `p${i}.jsonl`), 1e9 + i, 1e9 + i);
}

async function using(tool, fn) {
  if (tool === undefined) delete process.env.BD_SEARCH; else process.env.BD_SEARCH = tool;
  try { return await fn(); } finally { delete process.env.BD_SEARCH; }
}

for (const [name, tool, skip] of TOOLS) {
  test(`${name}: hits from every login, hidden folders and a file with a NUL byte`, { skip }, () => using(tool, async () => {
    const r = await search('walrus');
    assert.deepStrictEqual(r.hits.map(h => [h.account, h.sessionId]), [['company', 'three'], ['personal', 'two'], ['personal', 'one']]);
    assert.strictEqual(r.files, 3);
    assert.deepStrictEqual([r.hits[2].role, r.hits[2].cwd, r.hits[2].snippet], ['user', '/w/demo', 'the Walrus sings']);
  }));

  test(`${name}: the query is plain text, not a pattern or a flag`, { skip }, () => using(tool, async () => {
    assert.deepStrictEqual((await search('a.b')).hits.map(h => h.snippet), ['a.b [c']);
    assert.deepStrictEqual((await search('--version')).hits, []);
  }));

  test(`${name}: with more matches than it reads, the newest transcripts win`, { skip }, () => using(tool, async () => {
    const r = await search('pelican');
    assert.strictEqual(r.files, 40);
    assert.deepStrictEqual(new Set(r.hits.map(h => h.sessionId)), new Set(Array.from({ length: 40 }, (_, i) => `p${i + 5}`)));
  }));

  test(`${name}: an aborted search returns empty`, { skip }, () => using(tool, async () => {
    const ctl = new AbortController(); const p = search('walrus', { signal: ctl.signal }); ctl.abort();
    assert.deepStrictEqual(await p, { q: 'walrus', hits: [], files: 0 });
  }));
}

test('a ripgrep that cannot run falls back to grep', async () => {
  const bin = path.join(HOME, 'bin'), before = process.env.PATH;
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'rg'), '#!/bin/sh\nexit 127\n', { mode: 0o755 });
  delete require.cache[require.resolve('../lib/search')];
  process.env.PATH = bin + path.delimiter + before;
  try {
    const fresh = require('../lib/search');
    assert.strictEqual((await fresh.search('walrus')).hits.length, 3);
    fs.rmSync(path.join(bin, 'rg'));
    assert.strictEqual((await fresh.search('walrus')).hits.length, 3);
  } finally { process.env.PATH = before; }
});

test('a query under 3 characters is refused', async () => {
  assert.deepStrictEqual(await search(' ab '), { hits: [], error: 'type at least 3 characters' });
});
