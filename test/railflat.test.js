const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const SHARED_CHAT = require('../public/shared-chat.js');
const fixture = require('./fixtures/signals-state.json');

const src = ['f-signal.js', 'f-railflat.js'].map(f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8')).join('\n');
const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const pathsLine = app.match(/^const withoutLeadingPaths = .*$/m)[0];
const words = app.match(/^const plural = .*$/m)[0] + '\n' + app.slice(app.indexOf('const STATUS_WORDS'), app.indexOf('// which Claude on a project'));

const boot = () => {
  const FEAT = {};
  const ctx = {
    FEAT, SHARED_CHAT, signalOf: SHARED_CHAT.signalOf, TERM: {}, setTimeout: () => 1, clearTimeout() {},
    document: { addEventListener() {}, querySelectorAll: () => [] },
    isNewChat: name => /^claude-chat-/.test(name),
    chatTitle: cl => cl.label || cl.title || 'New chat',
    instOf: it => it.inst || { wt: null, n: null },
    home: p => p.replace('/home/me/', '~/'),
    rowAge: ts => ts ? ts + 'm' : '',
    orgGroups: list => [{ org: '', items: list.filter(x => !x.org) }, { org: 'acme', items: list.filter(x => x.org) }],
    h: (tag, attrs, ...kids) => ({ tag, attrs, kids: kids.flat().filter(Boolean) }),
    avatar: pid => pid,
  };
  vm.runInNewContext(pathsLine + '; this.withoutLeadingPaths = withoutLeadingPaths;\n' + words + '\n' + src, ctx);
  return FEAT.railflat;
};

const item = (name, claude, more) => ({ name, claude, pid: 'p', project: 'proj', ...more });
const names = (it, kind = 'claude') => ({ ...boot().names(it, kind) });

test('strip drops a title equal to the project name', () => {
  assert.strictEqual(boot().strip('beast', 'Beast'), '');
});

test('strip removes the project prefix before whitespace or a separator', () => {
  const { strip } = boot();
  assert.strictEqual(strip('beast', 'beast fixes'), 'fixes');
  assert.strictEqual(strip('beast', 'beast: fixes'), 'fixes');
  assert.strictEqual(strip('beast', 'beast - fixes'), 'fixes');
  assert.strictEqual(strip('beast', 'beast | fixes'), 'fixes');
});

test('strip leaves hyphenated words and other titles alone', () => {
  const { strip } = boot();
  assert.strictEqual(strip('beast', 'beast-dashboard fixes'), 'beast-dashboard fixes');
  assert.strictEqual(strip('beast', 'beasts'), 'beasts');
  assert.strictEqual(strip('beast', 'other'), 'other');
});

test('a row is named after its chat, with the project beside it', () => {
  assert.deepStrictEqual(names(item('claude-a', { label: 'Report' })), { name: 'Report', where: 'proj' });
  assert.deepStrictEqual(names(item('claude-a', { title: 'proj: Scaling' }, { inst: { wt: null, n: 2 } })), { name: 'Scaling', where: 'proj · #2' });
});

test('a chat without a title of its own is named after the project, told apart by its number or worktree', () => {
  assert.deepStrictEqual(names(item('claude-a', { label: 'proj' })), { name: 'proj', where: '' });
  assert.deepStrictEqual(names(item('claude-a', {}, { inst: { wt: null, n: 2 } })), { name: 'proj', where: '#2' });
  assert.deepStrictEqual(names(item('claude-a', {}, { inst: { wt: { name: 'login' }, n: null } })), { name: 'proj', where: 'login' });
});

test('a chat outside every project keeps its title and says no project', () => {
  assert.deepStrictEqual(names(item('claude-chat-1', { title: 'Chat' }, { pid: null, project: 'me' })), { name: 'Chat', where: '' });
});

const find = (el, cls) => !el?.attrs ? null : el.attrs.class?.split(' ').includes(cls) ? el : el.kids.map(k => find(k, cls)).find(Boolean) || null;
const glyph = mark => find(mark, 'rwk') ? 'dots' : find(mark, 'sgl')?.attrs.class.match(/g-(\w+)/)[1] || '';
const word = mark => find(mark, 'sgw')?.kids[0] || '';

test('a chat that works while a card waits says Needs you', () => {
  const it = (key, needs) => item('a', { state: 'working', status: { key, needs, since: 4 } });
  const mark = boot().status(it('working', true))[1];
  assert.deepStrictEqual([glyph(mark), word(mark), find(mark, 'sgt')], ['bang', 'Needs you', null]);
  assert.match(boot().css(it('working', true), 'claude', false), / sig-you sig-tag sig-bold$/);
  assert.match(boot().css(it('working', false), 'claude', false), / sig-working$/);
  assert.strictEqual(word(boot().status(it('permission', true))[1]), 'Allow');
});

test('every signal has its own mark in the rail, and only a working chat has the dots', () => {
  const looks = {
    'needs you: allow': ['bang', 'Allow'], 'needs you: answer': ['bang', 'Answer'], 'needs you: sudo password': ['bang', 'Needs you'],
    failed: ['tri', 'Failed'], 'failed, read': ['triOpen', 'Failed'], limit: ['bars', 'Limit'],
    question: ['ask', 'Question'], 'question, read': ['askOpen', 'Question'], done: ['check', 'Done'],
    'working, hot CPU': ['dots', ''], 'working, under a minute': ['dots', ''], 'working, compacting': ['dots', ''],
    quiet: ['dash', 'Quiet'], 'no signal': ['dash', 'No signal'], 'background, several kinds': ['ring', '3 tasks'],
    rest: ['', ''], 'rest, a server burns CPU': ['', ''], 'rest, never used': ['', ''], 'question, read and snoozed': ['askOpen', 'Question'],
  };
  assert.deepStrictEqual(fixture.map(f => f.label).sort(), Object.keys(looks).sort());
  for (const { label, claude, load } of fixture) {
    const { css, status } = boot(), it = item('a', claude, { load }), sig = SHARED_CHAT.signalOf(claude);
    const classes = css(it, 'claude', false).split(' '), [chip, mark] = status(it);
    assert.deepStrictEqual([glyph(mark), word(mark)], looks[label], label);
    assert.deepStrictEqual(['sig-tag', 'sig-bold', 'sig-read', 'sig-dim'].map(c => classes.includes(c)), [sig.tag, sig.bold, !sig.fill, sig.dim], label);
    assert.deepStrictEqual(chip ? [chip.attrs.class, chip.kids.at(-1)] : null, load?.chip ? [load.hot ? 'sgc hot' : 'sgc', `${load.pct}%`] : null, label);
    assert.strictEqual(find(mark, 'sgt')?.attrs['data-since'] || null, ['working', 'quiet', 'rest'].includes(sig.id) ? sig.since : null, label);
  }
});

test('the dots stay for a moment when the next signal is a pause, and not when the chat is done', () => {
  const { css } = boot();
  const now = key => css(item('a', { status: { key, agents: 1 }, lastMessage: 'x' }), 'claude', false);
  assert.match(now('working'), /sig-working/);
  assert.match(now('agents'), /sig-working/);
  assert.match(now('done'), /sig-done/);
});

test('a group says how many need you, are done and work, and nothing when it is quiet', () => {
  const { title } = boot();
  const all = fixture.map((f, i) => item('c' + i, f.claude));
  const [name, sum] = title({ title: 'acme', items: all });
  assert.strictEqual(name, 'acme');
  assert.deepStrictEqual(sum.kids.map(k => k.attrs['aria-label']), ['5 need you', '1 done', '3 working']);
  assert.strictEqual(title({ title: 'acme', items: [item('a', { status: { key: 'idle' } })] })[1], null);
});

test('a link at the start of a title is left out when words follow it', () => {
  assert.strictEqual(names(item('claude-a', { title: 'https://app.example.com/t/1 read this' })).name, 'read this');
  assert.strictEqual(names(item('claude-a', { title: '/tmp/a.png /tmp/b.png fix this' })).name, 'fix this');
  assert.strictEqual(names(item('claude-a', { title: 'https://app.example.com/t/thread-1' })).name, 'thread-1');
});

test('an open chat is named as its row is', () => {
  const ctx = {
    FEAT: { railflat: boot() }, byId: () => ({ p: { name: 'proj' } }),
  };
  const title = vm.runInNewContext([app.match(/^const isClaudeSession = .*$/m)[0], app.match(/^const sessTitle = .*$/m)[0], 'sessTitle'].join('\n'), ctx);
  const of = (claude, more) => title({ name: 'claude-a', project: 'p', claude, ...more });
  assert.strictEqual(of({ title: 'proj: Scaling' }), 'Scaling');
  assert.strictEqual(of({ label: 'Report', title: 'Scaling' }), 'Report');
  assert.strictEqual(of({}), 'proj');
  assert.strictEqual(of(null, { rename: 'Mine' }), 'Mine');
  assert.strictEqual(title({ name: 'bd_x', project: 'p' }), 'proj');
  assert.strictEqual(title({ name: 'sh' }), 'sh');
});

test('dev servers show their script and port, shells their folder', () => {
  assert.deepStrictEqual(names(item('bd_x', null, { label: 'dev', ports: [{ port: 3000 }] }), 'dev'), { name: 'proj', where: 'dev :3000' });
  assert.deepStrictEqual(names(item('sh', null, { cwd: '/home/me/x' }), 'other'), { name: 'sh', where: '~/x' });
});

test('a chat of an older server keeps the meaning it has today', () => {
  const says = cl => word(boot().status(item('a', cl))[1]);
  const old = (key, more) => ({ state: 'x', since: 4, status: { key, agents: 0, commands: 0, queued: 0, ...more } });
  assert.deepStrictEqual([says(old('permission')), says(old('question')), says(old('error')), says(old('done')), says(old('limit')), says(old('agents', { agents: 2 }))], ['Allow', 'Answer', 'Failed', 'Done', 'Limit', '2 agents']);
  assert.strictEqual(glyph(boot().status(item('a', old('working')))[1]), 'dots');
  assert.strictEqual(boot().status(item('a', { status: { key: 'unknown' } }))[1], null);
  assert.strictEqual(boot().status(item('a', null)), null);
});

test('sections: one per company, then dev servers and shells, none of them empty', () => {
  const list = boot().sections({ claude: [item('a', {}), item('b', {}, { org: 'acme' })], dev: [item('d', null)], other: [] });
  assert.deepStrictEqual([...list].map(s => [s.title, s.kind, s.items.length]), [['', 'claude', 1], ['acme', 'claude', 1], ['Dev servers', 'dev', 1]]);
});

test('active is what works now or worked in the last 24 hours, inactive is the rest, all is everything', () => {
  const { shown } = boot();
  const hoursAgo = n => Date.now() - n * 3600e3;
  const S3 = {
    claude: [
      item('today', { state: 'needs-you', workedAt: hoursAgo(23) }),
      item('old', { state: 'idle', workedAt: hoursAgo(25), since: hoursAgo(1), lastEventAt: hoursAgo(1) }),
      item('long-turn', { state: 'working', workedAt: hoursAgo(30) }),
      item('long-agents', { state: 'needs-you', workedAt: hoursAgo(30), status: { key: 'agents' } }),
      item('no-hooks', { state: 'unknown', workedAt: 0 }, { activity: hoursAgo(2) }),
    ],
    dev: [item('dev-new', null, { activity: hoursAgo(1) }), item('dev-old', null, { activity: hoursAgo(48) })],
    other: [item('shell', null, { activity: null })],
  };
  const list = show => { const s = shown(S3, show); return [...s.claude, ...s.dev, ...s.other].map(it => it.name); };
  assert.deepStrictEqual(list('active'), ['today', 'long-turn', 'long-agents', 'no-hooks', 'dev-new']);
  assert.deepStrictEqual(list('inactive'), ['old', 'dev-old', 'shell']);
  assert.strictEqual(shown(S3, 'all'), S3);
});

