const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-railflat.js'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const pathsLine = app.match(/^const withoutLeadingPaths = .*$/m)[0];
const words = app.match(/^const plural = .*$/m)[0] + '\n' + app.slice(app.indexOf('const STATUS_WORDS'), app.indexOf('// which Claude on a project'));

const boot = () => {
  const FEAT = {};
  const ctx = {
    FEAT,
    isNewChat: name => /^claude-chat-/.test(name),
    chatTitle: cl => cl.label || cl.title || 'New chat',
    instOf: it => it.inst || { wt: null, n: null },
    home: p => p.replace('/home/me/', '~/'),
    ago: ts => ts + 'm',
    orgGroups: list => [{ org: '', items: list.filter(x => !x.org) }, { org: 'acme', items: list.filter(x => x.org) }],
    h: (tag, attrs, ...kids) => ({ tag, attrs, kids }),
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

test('a link at the start of a title is left out when words follow it', () => {
  assert.strictEqual(names(item('claude-a', { title: 'https://app.example.com/t/1 read this' })).name, 'read this');
  assert.strictEqual(names(item('claude-a', { title: '/tmp/a.png /tmp/b.png fix this' })).name, 'fix this');
  assert.strictEqual(names(item('claude-a', { title: 'https://app.example.com/t/thread-1' })).name, 'thread-1');
});

test('dev servers show their script and port, shells their folder', () => {
  assert.deepStrictEqual(names(item('bd_x', null, { label: 'dev', ports: [{ port: 3000 }] }), 'dev'), { name: 'proj', where: 'dev :3000' });
  assert.deepStrictEqual(names(item('sh', null, { cwd: '/home/me/x' }), 'other'), { name: 'sh', where: '~/x' });
});

test('the right side says what to do, or how long it has been', () => {
  const { status } = boot();
  const says = (key, since, more) => status(item('a', { since, status: { key, agents: 0, commands: 0, queued: 0, ...more } }));
  assert.deepStrictEqual([...says('permission', 1).kids], ['Allow']);
  assert.deepStrictEqual([...says('question', 1).kids], ['Answer']);
  assert.deepStrictEqual([...says('error', 1).kids], ['Failed']);
  assert.deepStrictEqual([...says('agents', 1, { agents: 2 }).kids], ['2 agents']);
  assert.deepStrictEqual([...says('command', 1, { commands: 1 }).kids], ['Command']);
  assert.deepStrictEqual([...says('working', 4).kids], ['Working 4m']);
  assert.deepStrictEqual([...says('working').kids], ['Working']);
  assert.deepStrictEqual([...says('idle', 4).kids], ['4m']);
  assert.deepStrictEqual([...says('ended', 4).kids], ['Ended']);
  assert.strictEqual(says('unknown', 4), null);
  assert.strictEqual(status(item('a', { state: 'working', since: 4 })), null);
  assert.strictEqual(status(item('a', null)), null);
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

test('every ring starts at its own point and keeps it when the list is drawn again', () => {
  const L = boot(), start = n => L.icon(item(n), 'claude').kids[1].attrs.style;
  const all = ['claude-chat-261222-0013', 'claude-chat-261222-0014', 'claude-chat-261217-1456', 'claude-shop'].map(start);
  assert.strictEqual(new Set(all).size, 4);
  assert.ok(all.every(s => /^animation-delay:-(0|1)(\.\d+)?s$/.test(s)));
  assert.strictEqual(start('claude-shop'), all[3]);
});
