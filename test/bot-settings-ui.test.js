const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { walk } = require('./helpers');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-bot-settings.js'), 'utf8');

const node = (tag, attrs, kids) => {
  const n = { tag, attrs: attrs || {}, kids: kids.flat(Infinity).filter(k => k != null && k !== false), nodeType: 1, hiddenSet: new Set() };
  n.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  n.querySelector = () => null;
  n.replaceChildren = (...k) => { if (k.some(x => x == null || x === false)) throw new Error('replaceChildren got ' + k.find(x => x == null || x === false)); n.kids = k.flat(Infinity).filter(x => x != null && x !== false); };
  n.append = (...k) => { n.kids.push(...k); };
  n.setAttribute = () => {};
  n.focus = () => {};
  if (n.attrs.value !== undefined) n.value = n.attrs.value;
  else if (tag === 'input' || tag === 'textarea') n.value = '';
  return n;
};
const text = n => typeof n === 'string' || typeof n === 'number' ? String(n) : n == null ? '' : (n.kids || []).map(text).join(' ');
const find = (n, pred) => { const out = []; walk(n, x => { if (pred(x)) out.push(x); }); return out; };
const section = (box, id) => find(box, n => n.attrs['data-section'] === id && /bs-sec/.test(n.attrs.class))[0];
const buttonByText = (root, label) => find(root, n => n.tag === 'button' && text(n).trim() === label)[0];
const press = n => (n.onclick || n.attrs.onclick)();
const settle = async () => { for (const _ of Array(8)) await new Promise(r => setImmediate(r)); };

const profile = (o = {}) => ({ name: 'db', title: 'Db', description: 'reads the db', icon: 'auto', color: null, provider: 'claude', model: 'sonnet', effort: null, account: 'personal', permissionMode: 'dontAsk', use: 'skill', updatedAt: 'T1', instructions: 'be brief', iconKey: 'database', iconGlyph: null, iconColor: '#123456', ...o });

const build = (p, extra = {}, askedInChat = false) => {
  const calls = [];
  const modal = node('div', {}, []);
  const sandbox = {
    FEAT: {}, calls, modal, toasts: [], shown: null, TERM: {}, closeTermPanel() {},
    h: (tag, attrs, ...kids) => node(tag, attrs, kids),
    ico: n => ({ nodeType: 1, tag: 'svg', attrs: { n }, kids: [] }),
    acctIds: () => ['personal', 'company', 'cx'], isCodexLogin: a => a === 'cx', acctSuffix: () => '(?:-company)', acctOfName: n => n.endsWith('-company') ? 'company' : 'personal', $: () => modal, acct: a => a, window: { BOT_ICON: { tile: () => ({ nodeType: 1, tag: 'span', attrs: { class: 'bot-tile' }, kids: [] }), svg: k => ({ nodeType: 1, tag: 'svg', attrs: { k }, kids: [] }) } }, IS_PHONE: false, mdLite: t => t, durTxt: ms => ms / 1000 + 's', ago: () => '1m',
    toast(m, k) { sandbox.toasts.push([m, k]); },
    loadShared: p => sandbox.api(p),
    document: { addEventListener() {}, removeEventListener() {} },
    api: async (path, body) => {
      calls.push([path, body]);
      if (path === 'specialists') return { ok: true, iconKeys: ['database', 'chat', 'mail'], palette: ['#4f7cff', '#64748b'] };
      if (path === 'specialist/db') return { ok: true, specialist: p };
      if (path === 'specialist/db/teach') return { ok: true, state: 'done', text: 'Noted: use the replica.' };
      if (path === 'specialist/db/accesses' && !body) return { ok: true, usedByRuns: true, askedInChat, accesses: [{ name: 'DB_URL', note: 'replica', bytes: 12, updatedAt: 'x' }] };
      if (path.startsWith('specialist/db/train/history')) return { ok: true, more: false, commits: [
        { id: 'a'.repeat(40), short: 'aaaaaaa', message: 'Use the replica', source: 'chat', at: 1762850040000, undone: false, files: [{ path: 'knowledge/replica.md', change: 'added' }] },
        { id: 'b'.repeat(40), short: 'bbbbbbb', message: 'Starting point', source: 'start', at: 1762850000000, undone: false, files: [] },
        { id: 'c'.repeat(40), short: 'ccccccc', message: 'Dashboard preamble', source: 'preamble', at: 1762850001000, undone: false, files: [] }] };
      return { ok: true };
    },
  };
  modal.replaceChildren = (...k) => { sandbox.shown = k[0]; };
  Object.assign(sandbox, extra);
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  return sandbox;
};

const opened = async (p, sec, extra, askedInChat) => {
  const sb = build(p, extra, askedInChat);
  await sb.FEAT.botSettings.open('db', sec);
  await settle();
  return sb;
};
const posts = sb => JSON.parse(JSON.stringify(sb.calls.filter(([, b]) => b)));
const updates = sb => posts(sb).filter(([p]) => p === 'specialist/db');

test('credential values are never rendered or prefilled and the list shows names and notes only', async () => {
  const sb = await opened(profile(), 'access');
  const pane = section(sb.shown, 'access');
  const inputs = find(pane, n => n.tag === 'input');
  const value = inputs.find(n => n.attrs.type === 'password');
  assert.ok(value);
  assert.strictEqual(value.value, '');
  assert.strictEqual(value.attrs.value, undefined);
  assert.match(text(pane), /DB_URL/);
  assert.match(text(pane), /replica/);
  assert.match(text(pane), /stay on this machine/);
  assert.match(text(pane), /never committed/);
  assert.ok(!JSON.stringify(sb.shown, (k, v) => typeof v === 'function' ? undefined : v).includes('"value":"s3cret'));
});

test('replace prefills the name and note but never the value', async () => {
  const sb = await opened(profile(), 'access');
  const pane = section(sb.shown, 'access');
  const inputs = find(pane, n => n.tag === 'input');
  press(buttonByText(pane, 'Replace'));
  assert.strictEqual(inputs[0].value, 'DB_URL');
  assert.strictEqual(inputs[2].value, 'replica');
  assert.strictEqual(inputs[1].value, '');
});

test('saving a credential posts it and clears the value input', async () => {
  const sb = await opened(profile(), 'access');
  const pane = section(sb.shown, 'access');
  const [name, value, note] = find(pane, n => n.tag === 'input');
  name.value = 'API_KEY'; value.value = 's3cret-value-1'; note.value = 'main';
  press(buttonByText(pane, 'Save'));
  await settle();
  assert.deepStrictEqual(posts(sb).find(([p]) => p === 'specialist/db/accesses'), ['specialist/db/accesses', { name: 'API_KEY', value: 's3cret-value-1', note: 'main' }]);
  assert.strictEqual(value.value, '');
  assert.strictEqual(name.value, '');
  assert.strictEqual(note.value, '');
});

test('a bad credential name or empty value is refused before any request', async () => {
  const sb = await opened(profile(), 'access');
  const pane = section(sb.shown, 'access');
  const [name, value] = find(pane, n => n.tag === 'input');
  name.value = 'bad name'; value.value = 'x';
  press(buttonByText(pane, 'Save'));
  await settle();
  assert.strictEqual(posts(sb).length, 0);
});

test('where bots ask in the chat, the Access tab only shows and removes', async () => {
  const sb = await opened(profile(), 'access', {}, true);
  const pane = section(sb.shown, 'access');
  assert.match(text(pane), /DB_URL/);
  assert.match(text(pane), /asks for it on a card in the chat/);
  assert.ok(!buttonByText(pane, 'Replace') && buttonByText(pane, 'Remove'));
});

test('removing a credential asks first and posts the delete', async () => {
  const sb = await opened(profile(), 'access');
  const pane = section(sb.shown, 'access');
  press(buttonByText(pane, 'Remove'));
  press(buttonByText(pane, 'Remove'));
  await settle();
  assert.ok(posts(sb).some(([p]) => p === 'specialist/db/accesses/DB_URL/delete'));
});

test('Settings sends only the changed fields with ifUpdatedAt', async () => {
  const sb = await opened(profile(), 'settings');
  const pane = section(sb.shown, 'settings');
  const [, title] = find(pane, n => n.tag === 'input');
  title.value = 'Database';
  press(buttonByText(pane, 'Save'));
  await settle();
  assert.deepStrictEqual(updates(sb)[0], ['specialist/db', { title: 'Database', ifUpdatedAt: 'T1' }]);
});

test('picking an icon sends its key and Auto sends auto; a swatch sends its colour and Auto clears it', async () => {
  const sb = await opened(profile({ icon: 'chat', color: '#4f7cff' }), 'settings');
  const pane = section(sb.shown, 'settings');
  press(find(pane, n => n.attrs['data-icon'] === 'mail')[0]);
  press(find(pane, n => n.attrs['data-color'] === '#64748b')[0]);
  press(buttonByText(pane, 'Save'));
  await settle();
  assert.deepStrictEqual(updates(sb)[0][1], { icon: 'mail', color: '#64748b', ifUpdatedAt: 'T1' });
  const sb2 = await opened(profile({ icon: 'chat', color: '#4f7cff' }), 'settings');
  const pane2 = section(sb2.shown, 'settings');
  press(find(pane2, n => n.attrs['data-icon'] === 'auto')[0]);
  press(find(pane2, n => n.attrs['data-color'] === 'auto')[0]);
  press(buttonByText(pane2, 'Save'));
  await settle();
  assert.deepStrictEqual(updates(sb2)[0][1], { icon: 'auto', color: null, ifUpdatedAt: 'T1' });
});

test('icon choices draw every key from the server with BOT_ICON', async () => {
  const sb = await opened(profile(), 'settings');
  const drawn = find(section(sb.shown, 'settings'), n => n.tag === 'svg' && n.attrs.k).map(n => n.attrs.k);
  assert.deepStrictEqual(drawn, ['database', 'chat', 'mail']);
});

test('Settings sends provider with a model id when switching to OpenAI', async () => {
  const sb = await opened(profile(), 'settings');
  const pane = section(sb.shown, 'settings');
  const [provider] = find(pane, n => n.tag === 'select');
  const id = find(pane, n => n.attrs.maxlength === 128)[0];
  provider.value = 'openai'; provider.onchange();
  id.value = 'gpt-5';
  press(buttonByText(pane, 'Save'));
  await settle();
  assert.deepStrictEqual(updates(sb)[0][1], { provider: 'openai', model: 'gpt-5', ifUpdatedAt: 'T1' });
});

test('Settings sends effort and account changes for a Claude bot', async () => {
  const sb = await opened(profile(), 'settings');
  const pane = section(sb.shown, 'settings');
  const [, model, effort, account] = find(pane, n => n.tag === 'select');
  assert.deepStrictEqual(find(account, n => n.tag === 'option').map(o => o.attrs.value), ['personal', 'company']);
  model.value = 'opus'; effort.value = 'high'; account.value = 'company';
  press(buttonByText(pane, 'Save'));
  await settle();
  assert.deepStrictEqual(updates(sb)[0][1], { model: 'opus', effort: 'high', account: 'company', ifUpdatedAt: 'T1' });
});

test('Settings sends the permission mode for a Claude bot and has no instructions editor', async () => {
  const sb = await opened(profile(), 'settings');
  const pane = section(sb.shown, 'settings');
  assert.strictEqual(find(pane, n => n.tag === 'textarea').length, 0);
  const [,,,, perm, ...rest] = find(pane, n => n.tag === 'select');
  assert.strictEqual(rest.length, 0);
  assert.doesNotMatch(text(pane), /Skill|Both/);
  perm.value = 'plan';
  press(buttonByText(pane, 'Save'));
  await settle();
  assert.deepStrictEqual(updates(sb)[0][1], { permissionMode: 'plan', ifUpdatedAt: 'T1' });
});

test('one Save sends everything that changed together', async () => {
  const sb = await opened(profile(), 'settings');
  const pane = section(sb.shown, 'settings');
  const [, title] = find(pane, n => n.tag === 'input');
  const [, model] = find(pane, n => n.tag === 'select');
  title.value = 'Database'; model.value = 'opus';
  press(buttonByText(pane, 'Save'));
  await settle();
  assert.strictEqual(updates(sb).length, 1);
  assert.deepStrictEqual(updates(sb)[0][1], { title: 'Database', model: 'opus', ifUpdatedAt: 'T1' });
});

test('the instructions editor exists only for openai and xai bots and sends the new text', async () => {
  for (const provider of ['openai', 'xai']) {
    const sb = await opened(profile({ provider, model: 'gpt-5', use: 'agent' }), 'knowledge');
    const pane = section(sb.shown, 'knowledge');
    const [ins] = find(pane, n => n.tag === 'textarea');
    assert.ok(ins);
    assert.strictEqual(ins.value, 'be brief');
    assert.strictEqual(buttonByText(pane, 'Teach'), undefined);
    ins.value = 'be very brief';
    press(buttonByText(pane, 'Save'));
    await settle();
    assert.deepStrictEqual(updates(sb)[0][1], { instructions: 'be very brief', ifUpdatedAt: 'T1' });
  }
});

test('archive asks first, then ends an idle chat and archives', async () => {
  const sb = await opened(profile(), 'settings');
  const pane = section(sb.shown, 'settings');
  press(buttonByText(pane, 'Archive bot'));
  assert.strictEqual(posts(sb).length, 0);
  press(buttonByText(pane, 'Archive'));
  await settle();
  assert.deepStrictEqual(posts(sb)[0], ['specialist/db/archive', { endChat: true }]);
});

test('archive closes the open chat panel of this bot and leaves another chat alone', async () => {
  const closed = [];
  const mine = await opened(profile(), 'settings', { TERM: { active: 'claude-spec-db' }, closeTermPanel: () => closed.push('x') });
  press(buttonByText(section(mine.shown, 'settings'), 'Archive bot'));
  press(buttonByText(section(mine.shown, 'settings'), 'Archive'));
  await settle();
  assert.strictEqual(closed.length, 1);
  const other = await opened(profile(), 'settings', { TERM: { active: 'claude-spec-db-2' }, closeTermPanel: () => closed.push('y') });
  press(buttonByText(section(other.shown, 'settings'), 'Archive bot'));
  press(buttonByText(section(other.shown, 'settings'), 'Archive'));
  await settle();
  assert.strictEqual(closed.length, 1);
});

test('Knowledge lists learned changes without start and preamble commits and undoes one', async () => {
  const sb = await opened(profile(), 'knowledge');
  const pane = section(sb.shown, 'knowledge');
  assert.match(text(pane), /Use the replica/);
  assert.match(text(pane), /knowledge\/replica\.md/);
  assert.doesNotMatch(text(pane), /Starting point|preamble/);
  press(buttonByText(pane, 'Undo'));
  press(buttonByText(pane, 'Undo'));
  await settle();
  assert.deepStrictEqual(posts(sb).find(([p]) => p.endsWith('/train/undo')), ['specialist/db/train/undo', { commit: 'a'.repeat(40) }]);
});

test('an undo refusal shows as a readable message', async () => {
  const sb = await opened(profile(), 'knowledge');
  const prior = sb.api;
  sb.api = async (p, b) => { if (p.endsWith('/train/undo')) throw Object.assign(new Error('the bot is busy'), { status: 409 }); return prior(p, b); };
  const pane = section(sb.shown, 'knowledge');
  press(buttonByText(pane, 'Undo'));
  press(buttonByText(pane, 'Undo'));
  await settle();
  assert.match(text(pane), /working right now/);
});

test('the bot screen has three tabs; the settings are behind the gear', async () => {
  const sb = await opened(profile(), 'calls');
  assert.deepStrictEqual(find(sb.shown, n => n.attrs.role === 'tab').map(text), ['Calls', 'Knowledge', 'Access']);
  assert.strictEqual(find(sb.shown, n => /bs-gear/.test(n.attrs.class)).length, 1);
});

test('Chat in the header opens the chat of any bot', async () => {
  const chats = [];
  for (const o of [{}, { retired: 'subagent' }, { provider: 'openai', model: 'gpt-5' }]) {
    const sb = await opened(profile(o), 'calls', { FEAT: { bots: { openChat: n => chats.push(n) } } });
    press(buttonByText(sb.shown, 'Chat'));
  }
  assert.deepStrictEqual(chats, ['db', 'db', 'db']);
});

test('a call made as a subagent opens its answer in place', async () => {
  const opens = [];
  const run = { runId: 'agent-a1', agentId: 'a1', specialist: 'db', mode: 'run', kind: 'subagent', state: 'done', task: 'count signups', startedAt: 1000, endedAt: 21000 };
  const sb = build(profile({ retired: 'subagent' }), { FEAT: { specialists: { openRun: r => opens.push(r), callTitle: r => r.task, calledFrom: () => 'called from a closed chat' } } });
  const prior = sb.api;
  sb.api = async (p, b) => p === 'specialist/db?runs=50' ? { ok: true, runs: [run] } : p === 'specialist/db/agent/a1' ? { ok: true, prompt: 'x', result: '12 signups' } : prior(p, b);
  await sb.FEAT.botSettings.open('db', 'calls');
  await settle();
  const pane = section(sb.shown, 'calls');
  const answers = () => find(pane, n => /bs-answer/.test(n.attrs.class)).map(n => n.attrs.html);
  assert.deepStrictEqual(answers(), []);
  press(find(pane, n => n.attrs['data-run'] === 'agent-a1')[0]);
  await settle();
  assert.deepStrictEqual(answers(), ['12 signups']);
  press(find(pane, n => n.attrs['data-run'] === 'agent-a1')[0]);
  assert.deepStrictEqual(answers(), []);
  assert.deepStrictEqual(opens, []);
  await sb.FEAT.botSettings.open('db', 'calls', 'agent-a1');
  await settle();
  assert.strictEqual(find(section(sb.shown, 'calls'), n => /bs-answer/.test(n.attrs.class)).length, 1);
});

test('a bot that runs from its agent file has no teach box', async () => {
  const sb = await opened(profile({ retired: 'subagent' }), 'knowledge');
  const pane = section(sb.shown, 'knowledge');
  assert.strictEqual(find(pane, n => n.tag === 'textarea').length, 0);
  assert.match(text(pane), /agent file/);
});

test('a saved credential value goes only in the request body: not to storage, the console or a URL', async () => {
  const writes = [];
  const record = (...a) => writes.push(a);
  const storage = { getItem: () => null, setItem: record, removeItem() {} };
  const sb = await opened(profile(), 'access', {
    localStorage: storage, sessionStorage: storage,
    console: { log: record, info: record, warn: record, error: record, debug: record },
    history: { pushState: record, replaceState: record },
    location: new Proxy({}, { set: (_, k, v) => { record(k, v); return true; } }),
  });
  sb.window.open = record;
  const pane = section(sb.shown, 'access');
  const [name, value] = find(pane, n => n.tag === 'input');
  name.value = 'API_KEY'; value.value = 's3cret/value 1';
  press(buttonByText(pane, 'Save'));
  await settle();
  assert.strictEqual(posts(sb).length, 1);
  assert.deepStrictEqual(writes, []);
  const elsewhere = JSON.stringify([sb.calls.map(([p]) => p), find(sb.shown, () => true).map(n => n.attrs)]);
  assert.ok(!elsewhere.includes('s3cret'), elsewhere);
});

test('Teach posts the text to the teach endpoint and shows the reply', async () => {
  const sb = await opened(profile(), 'knowledge');
  const pane = section(sb.shown, 'knowledge');
  find(pane, n => n.tag === 'textarea')[0].value = ' remember the replica ';
  press(buttonByText(pane, 'Teach'));
  await settle();
  assert.deepStrictEqual(posts(sb).find(([p]) => p === 'specialist/db/teach'), ['specialist/db/teach', { text: 'remember the replica', wait: true, timeoutSec: 120 }]);
  assert.match(text(pane), /Noted: use the replica/);
  assert.strictEqual(sb.calls.filter(([p]) => p.startsWith('specialist/db/train/history')).length, 2);
});
