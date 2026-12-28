const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

const node = (tag, attrs, kids) => {
  const n = { tag, attrs: attrs || {}, kids: kids.flat(Infinity).filter(k => k != null && k !== false), classList: { add() {}, remove() {}, toggle() {}, contains: () => false } };
  n.replaceChildren = (...k) => { if (k.some(x => x == null || x === false)) throw new Error('replaceChildren got ' + k.find(x => x == null || x === false)); n.kids = k.flat(Infinity).filter(x => x != null && x !== false); };
  n.focus = () => {};
  if (tag === 'input' || tag === 'textarea') n.value = '';
  return n;
};
const text = n => typeof n === 'string' || typeof n === 'number' ? String(n) : n == null ? '' : (n.kids || []).map(text).join(' ');
const walk = (n, fn) => { if (n && typeof n === 'object') { fn(n); (n.kids || []).forEach(k => walk(k, fn)); } };
const find = (n, pred) => { const out = []; walk(n, x => { if (pred(x)) out.push(x); }); return out; };
const cls = (n, c) => new RegExp('(^| )' + c + '( |$)').test(n.attrs.class || '');

const build = (list, extra = {}) => {
  const els = { '#bots': node('main', {}, []), '#bots-count': node('span', {}, []), '#modal': node('div', {}, []) };
  const sandbox = {
    FEAT: {}, calls: [], els, opened: null, toasts: [],
    h: (tag, attrs, ...kids) => node(tag, attrs, kids),
    ico: n => ({ tag: 'svg', attrs: { n }, kids: [] }),
    $: s => els[s],
    acctIds: () => ['personal', 'company', 'cx'], isCodexLogin: a => a === 'cx', acctSuffix: () => '(?:-company)', acctOfName: n => n.endsWith('-company') ? 'company' : 'personal', acct: a => a, UI: { view: 'bots' }, S: { runtime: { sessions: [] } }, IS_PHONE: true, window: {},
    plural: (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`,
    api: async (p, body) => {
      sandbox.calls.push([p, body]);
      if (p === 'specialists') return { ok: true, specialists: list };
      if (p === 'specialist') return { ok: true, specialist: { name: body.name } };
      return { ok: true, thread: { tmux: 'claude-spec-' + p.split('/')[1] } };
    },
    toast: (m, k) => sandbox.toasts.push([m, k]), openTerm(n) { sandbox.opened = n; },
    document: { hidden: true }, setInterval: () => 0,
  };
  Object.assign(sandbox, extra);
  vm.createContext(sandbox);
  vm.runInContext(read('f-bots.js'), sandbox);
  return sandbox;
};

const B = (name, o = {}) => ({ name, title: name, description: 'does ' + name, active: 0, recentCalls: [], thread: null, iconColor: '#4f7cff', iconGlyph: null, ...o });
const settle = () => new Promise(r => setImmediate(r));
const botRows = sb => find(sb.els['#bots'], n => cls(n, 'bt-row') && !cls(n, 'bt-new'));

test('rows are sorted by name and the count follows the list', async () => {
  const sb = build([B('writer'), B('db'), B('editor')]);
  await settle();
  assert.deepStrictEqual(botRows(sb).map(c => text(find(c, n => cls(n, 'bt-nm'))[0])), ['db', 'editor', 'writer']);
  assert.strictEqual(find(sb.els['#bots'], n => cls(n, 'bt-new')).length, 1);
  assert.strictEqual(sb.els['#bots-count'].textContent, 3);
  assert.strictEqual(sb.FEAT.bots.all().length, 3);
});

test('open calls and the state dot show on the row', async () => {
  const sb = build([B('a', { active: 2, thread: { state: 'working' } }), B('b', { recentCalls: [{ state: 'waiting' }] }), B('c'), { name: 'd', error: 'bad json' }]);
  await settle();
  const rows = botRows(sb);
  assert.match(text(rows[0]), /2 open calls/);
  assert.match(text(rows[2]), /does c/);
  assert.deepStrictEqual(rows.map(c => find(c, n => cls(n, 'bt-dot'))[0].attrs.class), ['bt-dot st-working', 'bt-dot st-waiting', 'bt-dot st-idle', 'bt-dot st-error']);
});

test('a row shows the pinned model and effort, calls in 7 days, median duration, last call and a red dot for a failed last call', async () => {
  const now = Date.now();
  const run = (id, o) => ({ runId: id, mode: 'run', state: 'done', startedAt: now - 3600e3, endedAt: now - 3600e3 + 10000, ...o });
  const runs = [run('r1', { state: 'error', startedAt: now - 60e3, endedAt: now - 50e3 }), run('r2', { endedAt: now - 3600e3 + 20000 }), run('r3', { endedAt: now - 3600e3 + 30000 }), run('r5', {}), run('r4', { startedAt: now - 9 * 86400e3, endedAt: now - 9 * 86400e3 + 1000 })];
  const sb = build([B('writer', { model: 'opus', effort: 'xhigh' })], { durTxt: ms => Math.round(ms / 1000) + 's', ago: () => '1m', api: async p => p === 'specialists' ? { ok: true, specialists: [B('writer', { model: 'opus', effort: 'xhigh' })] } : { ok: true, runs } });
  await settle();
  const [r] = botRows(sb);
  assert.match(text(find(r, n => cls(n, 'bt-pin'))[0]), /opus · xhigh/);
  assert.deepStrictEqual(find(r, n => cls(n, 'bt-stat')).map(n => text(n.kids[0])), ['4', '20s', '1m ago']);
  assert.strictEqual(find(r, n => cls(n, 'bt-dot'))[0].attrs.class, 'bt-dot st-error');
});

test('a bot that runs as a subagent is a row like any other, with its numbers', async () => {
  const now = Date.now();
  const list = [B('db', { retired: 'subagent' })];
  const runs = [{ runId: 'agent-a1', mode: 'run', kind: 'subagent', state: 'done', startedAt: now - 60e3, endedAt: now - 40e3 }];
  const sb = build(list, { durTxt: ms => ms / 1000 + 's', ago: () => '1m', api: async p => p === 'specialists' ? { ok: true, specialists: list } : { ok: true, runs } });
  await settle();
  const [r] = botRows(sb);
  assert.match(text(r), /does db/);
  assert.deepStrictEqual(find(r, n => cls(n, 'bt-stat')).map(n => text(n.kids[0])), ['1', '20s', '1m ago']);
  assert.strictEqual(typeof r.attrs.onclick, 'function');
});

test('opening a bot opens its detail on the Calls tab and clears its new runs', async () => {
  const opened = [], dismissed = [];
  const sb = build([B('db')], { FEAT: { botSettings: { open: (...a) => opened.push(a) }, specialists: { unseenRuns: () => [{ runId: 'x', specialist: 'db' }, { runId: 'y', specialist: 'other' }], dismissRun: id => dismissed.push(id) } } });
  await settle();
  botRows(sb)[0].attrs.onclick();
  assert.deepStrictEqual(opened, [['db', 'calls', null]]);
  assert.deepStrictEqual(dismissed, ['x']);
});

test('the fallback tile uses the glyph or the first letter, coloured from iconColor', async () => {
  const sb = build([B('mailer', { iconGlyph: '@', iconColor: '#ff0000' }), B('zed')]);
  await settle();
  const tiles = find(sb.els['#bots'], n => cls(n, 'bt-tile') && !cls(n, 'bt-plus'));
  assert.strictEqual(text(tiles[0]), '@');
  assert.match(tiles[0].attrs.style, /#ff0000/);
  assert.strictEqual(text(tiles[1]), 'Z');
});

test('BOT_ICON.tile is used when present', async () => {
  const mark = { tag: 'span', attrs: { class: 'mine' }, kids: [] };
  const sb = build([B('a')], { window: { BOT_ICON: { tile: () => mark } } });
  await settle();
  assert.strictEqual(find(sb.els['#bots'], n => n === mark).length, 1);
});

test('openChat posts to the chat endpoint and opens the thread session', async () => {
  const sb = build([B('db')]);
  await sb.FEAT.bots.openChat('db');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sb.calls.find(c => c[0] === 'specialist/db/chat'))), ['specialist/db/chat', {}]);
  assert.strictEqual(sb.opened, 'claude-spec-db');
});

test('one sentence makes the name, the title and the description', async () => {
  const sb = build([B('invoices'), B('checks-invoices'), B('checks-invoices-2')]);
  await settle();
  const body = v => JSON.parse(JSON.stringify(sb.FEAT.bots.createBody(v)));
  assert.deepStrictEqual(body('  It checks the invoices\n for me '), { name: 'checks-invoices-3', template: 'blank', title: 'Checks invoices', description: 'It checks the invoices for me' });
  assert.deepStrictEqual([body('Prüft Rechnungen täglich').name, body('Prüft Rechnungen täglich').title], ['pruft-rechnungen-taglich', 'Prüft Rechnungen täglich']);
  assert.strictEqual(body('Reads the company').name, 'reads');
  assert.strictEqual(body('run').name, 'bot');
  assert.strictEqual(body('привет').name, 'bot');
  assert.strictEqual(body('привет').title, 'Bot');
  const long = body('internationalization ' + 'x'.repeat(40)).name;
  assert.ok(long.length <= 29 && /^internationalization-x+$/.test(long), long);
});

test('create asks one question and then opens the bot on Knowledge', async () => {
  const opened = [];
  const sb = build([], { FEAT: { botSettings: { open: (...a) => opened.push(a) } } });
  sb.FEAT.bots.create();
  const box = sb.els['#modal'].kids[0];
  assert.deepStrictEqual(find(box, n => ['input', 'select', 'textarea'].includes(n.tag)).map(n => n.tag), ['textarea']);
  const [job] = find(box, n => n.tag === 'textarea');
  const go = find(box, n => cls(n, 'ns-send'))[0];
  assert.strictEqual(go.disabled, true);
  job.value = 'Drafts replies to customers'; job.oninput();
  assert.strictEqual(go.disabled, false);
  assert.match(find(box, n => cls(n, 'bt-named'))[0].textContent, /drafts-replies-customers/);
  await go.onclick(); await settle();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sb.calls.find(c => c[0] === 'specialist'))), ['specialist', { name: 'drafts-replies-customers', template: 'blank', title: 'Drafts replies customers', description: 'Drafts replies to customers' }]);
  assert.deepStrictEqual(opened, [['drafts-replies-customers', 'knowledge', null]]);
});

test('a refused send removes its local echo from the transcript', () => {
  const appSrc = read('app.js');
  assert.match(appSrc, /conv\.append\(echo\)/);
  assert.match(appSrc, /await deliver\(pm\); if \(!PENDING\[name\]\.includes\(pm\)\) echo\.remove\(\);/);
});
