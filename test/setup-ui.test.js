'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const pub = path.join(__dirname, '..', 'public');
const read = f => fs.readFileSync(path.join(pub, f), 'utf8');
const app = read('app.js');
const hSrc = app.slice(app.indexOf('const h = '), app.indexOf('\n};', app.indexOf('const h = ')) + 3);

class El {
  constructor(tag) { this.tag = tag; this.nodeType = 1; this.children = []; this.attrs = {}; this.handlers = {}; this.className = ''; this.innerHTML = ''; this.style = {}; this.disabled = false; this.value = ''; this.checked = false; }
  addEventListener(type, fn) { this.handlers[type] = fn; }
  setAttribute(k, v) { this.attrs[k] = v; }
  append(...k) { this.children.push(...k); }
  appendChild(k) { this.children.push(k); return k; }
  replaceChildren(...k) { this.children = k; }
  get classList() { return { add: c => { this.className += ' ' + c; } }; }
  classes() { return this.className.split(/\s+/); }
  all() { return this.children.flatMap(c => c instanceof El ? [c, ...c.all()] : []); }
  text() { return this.children.map(c => c instanceof El ? c.text() : String(c)).join('') + this.innerHTML; }
  find(cls) { return this.all().filter(e => e.classes().includes(cls)); }
  button(label) { return this.all().find(e => e.tag === 'button' && e.text() === label); }
  buttons(label) { return this.all().filter(e => e.tag === 'button' && e.text() === label); }
  fire(type, over = {}) { return this.handlers[type]({ target: this, currentTarget: this, ...over }); }
}

const item = (group, title, action) => ({ group, title, why: `why ${title}`, action });
const doneScan = () => ({
  state: 'done', at: 1, version: '4.3.0', error: null, summary: 'Two things are worth a look.',
  items: [item('add', 'Turn on plans', 'feature:plans:on'), item('could', 'Add the code rules', 'rules:code:install'), item('skip', 'You already clear often', null)],
});
const setupData = (scan = doneScan()) => ({
  features: [
    { id: 'plans', label: 'Plans', on: false }, { id: 'pastedGuard', label: 'Upload guard', on: true },
    { id: 'autoResume', label: 'Continue after a usage limit', on: false }, { id: 'autoRestore', label: 'Bring chats back after a reboot', on: false },
    { id: 'claudeAutoUpdate', label: 'Update Claude Code automatically', on: false }, { id: 'chatAutoUpgrade', label: 'Move chats to a new Claude Code', on: false },
  ],
  rules: [
    { login: 'personal', file: '/home/u/.claude/CLAUDE.md', error: null, sets: { dashboard: 'current', context: 'absent', code: 'outdated', prefs: 'broken' } },
    { login: 'work', file: '/home/u/.claude-work/CLAUDE.md', error: 'not valid UTF-8', sets: null },
  ],
  codex: [],
  prefs: { clearAfter: 'step', maxSubagents: 0, subagentModel: 'sonnet', planAsk: 'on' },
  scan,
});
const codexLogins = () => [
  { login: 'cx', dir: '/home/u/.codex-cx', links: { agents: 'absent', skills: 'current' } },
  { login: 'cy', dir: '/home/u/.codex-cy', links: { agents: 'conflict', skills: 'outdated' } },
];

const boot = (data, calls, page = {}) => {
  const HELP_LIVE = {};
  const toasts = [];
  const opened = [];
  const sections = [];
  const body = { classList: { contains: c => c === 'recording' && !!page.recording } };
  const document = { body, createElement: t => new El(t), createTextNode: s => String(s) };
  const ctx = vm.createContext({
    document, HELP_LIVE, FEAT: { help: { open: (id, onClose) => opened.push({ id, onClose }) }, pair: { offer: async el => { el.offered = true; } }, mac: { offer: async el => { el.offered = true; } } }, S: { setupScan: null, host: page.host },
    location: { search: page.search || '' }, OVERLAY_OPEN: { modal: () => !!page.modal, palette: () => false },
    $: (sel, el) => (el ? el.find(sel.slice(1))[0] : page.switches?.[sel]) || null, ico: () => new El('svg'), settingsModal: id => sections.push(id),
    toast: (msg, kind) => toasts.push([msg, kind]),
    api: async (p, body) => {
      calls.push(JSON.parse(JSON.stringify([p, body ?? null])));
      if (p.startsWith('whats-new')) return structuredClone(data.whatsNew);
      if (p === 'setup') {
        if (!data.current) throw new Error(data.fail);
        return structuredClone(data.current);
      }
      if (data.fail) throw Object.assign(new Error(data.fail), { status: 409 });
      return { ...structuredClone(data.current), log: data.log || [] };
    },
  });
  vm.runInContext(hSrc + '\nHELP_LIVE["whats-new"] = async body => { $(".hp-wn", body) || body.appendChild(h("div", { class: "hp-wn" })); };\n' + read('f-setup.js'), ctx);
  return { HELP_LIVE, FEAT: ctx.FEAT, S: ctx.S, toasts, opened, sections };
};

const render = async (current = setupData(), extra = {}, page = {}) => {
  const calls = [];
  const data = { current, ...extra };
  const env = boot(data, calls, page);
  const body = new El('div');
  await env.FEAT.setup.mount(body);
  return { body, calls, data, env };
};

test('the page has no switches of its own', async () => {
  const { body } = await render();
  assert.equal(body.all().filter(e => e.tag === 'input').length, 0);
  assert.doesNotMatch(body.text(), /Continue after a usage limit|Bring chats back/);
});

test('every feature the scan can turn on has one switch in Settings, under the same name', () => {
  const { FEATURES } = require('../lib/setup');
  const modal = app.slice(app.indexOf('function settingsModal('), app.indexOf('// ---------- views: home'));
  for (const f of FEATURES) {
    const rows = modal.split('\n').filter(l => l.includes(`'data-f': '${f.id}'`));
    assert.equal(rows.length, 1, f.id);
    assert.ok(rows[0].includes(`row('${f.label}'`), `${f.id}: ${f.label}`);
  }
});

test('a feature turned on by a scan item also flips its switch in the open Settings', async () => {
  const box = { checked: false };
  const { body } = await render(setupData(), {}, { switches: { '#modal input[data-f="plans"]': box } });
  await body.find('su-item')[0].button('Turn on Plans').fire('click');
  assert.equal(box.checked, true);
});

test('Settings gets the page as a section, and the palette opens it', async () => {
  const { env } = await render();
  const pane = env.FEAT.setup.pane();
  assert.equal(pane.attrs['data-sec'], 'setup');
  assert.equal(pane.attrs['data-title'], 'How Claude works');
  assert.equal(pane.find('su-page').length, 1);
  env.FEAT.setup.paletteItems()[0].run();
  assert.deepStrictEqual(env.sections, ['setup']);
});

test('a login with an error shows it and no states', async () => {
  const { body } = await render();
  const logins = body.find('su-login');
  assert.equal(logins.length, 2);
  assert.match(logins[0].text(), /personal/);
  assert.equal(logins[0].find('su-st').length, 4);
  assert.match(logins[1].text(), /work.*not valid UTF-8/);
  assert.equal(logins[1].find('su-st').length, 0);
});

test('rules buttons follow the states and send install or remove', async () => {
  const { body, calls } = await render();
  const sets = body.find('su-card')[2];
  const rowOf = label => sets.find('sr').find(r => r.find('sr-k')[0].text() === label);
  assert.ok(!rowOf('Dashboard').button('Add') && !rowOf('Dashboard').button('Update'));
  assert.ok(rowOf('Dashboard').button('Remove'));
  assert.ok(rowOf('Context').button('Add') && !rowOf('Context').button('Remove'));
  assert.ok(rowOf('Code').button('Update') && rowOf('Code').button('Remove'));
  assert.equal(rowOf('Preferences').all().filter(e => e.tag === 'button').length, 0);
  assert.match(rowOf('Preferences').text(), /Broken in personal: fix the markers by hand/);
  await rowOf('Context').button('Add').fire('click');
  await rowOf('Dashboard').button('Remove').fire('click');
  assert.deepStrictEqual(calls.filter(c => c[0] === 'setup/apply').map(c => c[1].action), ['rules:context:install', 'rules:dashboard:remove']);
});

test('with no Codex login the page has no Codex section', async () => {
  const { body } = await render();
  assert.equal(body.all().filter(e => e.tag === 'h4' && e.text() === 'Codex logins').length, 0);
});

test('Codex logins show their link states, with Add or Update and Remove sending the links actions', async () => {
  const { body, calls } = await render({ ...setupData(), codex: codexLogins() });
  const logins = body.find('su-login').slice(2);
  assert.equal(logins.length, 2);
  assert.match(logins[0].text(), /cx.*\/home\/u\/\.codex-cx/);
  assert.deepEqual(logins[0].find('su-st').map(e => e.text()), ['AGENTS.md: not linked', 'Skills: linked']);
  assert.deepEqual(logins[1].find('su-st').map(e => e.text()), ['AGENTS.md: a real file is there', 'Skills: points elsewhere']);
  assert.ok(logins[1].find('su-st')[0].classes().includes('conflict'));
  const row = body.find('sr').find(r => r.find('sr-k')[0].text() === 'Rules and skills');
  assert.ok(row.button('Add') && row.button('Remove') && !row.button('Update'));
  await row.button('Add').fire('click');
  await row.button('Remove').fire('click');
  assert.deepStrictEqual(calls.filter(c => c[0] === 'setup/apply').map(c => c[1].action), ['links:codex:install', 'links:codex:remove']);
});

test('a scan item for the Codex links gets its own button label', async () => {
  const scan = { ...doneScan(), items: [item('add', 'Link Codex', 'links:codex:install')] };
  const { body } = await render({ ...setupData(scan), codex: codexLogins() });
  assert.ok(body.find('su-item')[0].button('Link Codex rules and skills'));
});

test('the four knobs show their values and send pref actions', async () => {
  const { body, calls } = await render();
  const prefs = body.find('su-card')[3];
  const on = prefs.find('segb').filter(b => b.classes().includes('on')).map(b => b.text());
  assert.deepStrictEqual(on, ['After each step', 'Sonnet', 'On']);
  assert.match(prefs.text(), /Ask before a large request whether to make a plan/);
  await prefs.button('After each phase').fire('click');
  await prefs.button('Same as chat').fire('click');
  await prefs.button('Off').fire('click');
  const select = prefs.all().find(e => e.tag === 'select');
  assert.equal(select.children.length, 9);
  await select.fire('change', { target: Object.assign(select, { value: '3' }) });
  assert.deepStrictEqual(calls.filter(c => c[0] === 'setup/apply').map(c => c[1].action),
    ['pref:clearAfter:phase', 'pref:subagentModel:inherit', 'pref:planAsk:off', 'pref:maxSubagents:3']);
});

test('a done scan lists the groups, one line each, and buttons only where there is an action', async () => {
  const { body, calls } = await render();
  const scan = body.find('su-scan')[0];
  assert.match(scan.text(), /Two things are worth a look\./);
  assert.deepStrictEqual(scan.find('su-gh').map(g => g.text()), ['Add', 'Could add', 'Not needed']);
  const items = scan.find('su-item');
  assert.equal(items.length, 3);
  assert.match(items[0].text(), /Turn on plans.*why Turn on plans/);
  assert.deepStrictEqual(items.map(i => i.all().filter(e => e.tag === 'button').map(b => b.text())), [['Turn on Plans'], ['Add Code rules'], []]);
  await items[1].button('Add Code rules').fire('click');
  assert.deepStrictEqual(calls.at(-1), ['setup/apply', { action: 'rules:code:install' }]);
});

test('a scan item button says what its action does, whatever the title claims', async () => {
  const items = [item('add', 'Keep the upload guard', 'feature:pastedGuard:off'), item('add', 'Dashboard rules', 'rules:dashboard:remove'),
    item('could', 'Fewer subagents', 'pref:maxSubagents:3'), item('could', 'Clear less', 'pref:clearAfter:phase')];
  const { body } = await render(setupData({ ...doneScan(), items }));
  assert.deepStrictEqual(body.find('su-item').map(i => i.all().filter(e => e.tag === 'button').map(b => b.text())),
    [['Turn off Upload guard'], ['Remove Dashboard rules'], ['Subagents at a time: 3'], ['Clear the context: After each phase']]);
});

test('a scan item that is already in effect shows Done instead of its button', async () => {
  const items = [item('add', 'Plans', 'feature:plans:on'), item('could', 'Context', 'rules:context:install'), item('could', 'Dashboard', 'rules:dashboard:remove'),
    item('could', 'Clear', 'pref:clearAfter:phase'), item('could', 'Fewer', 'pref:maxSubagents:3'), item('add', 'Codex', 'links:codex:install')];
  const { body, data } = await render({ ...setupData({ ...doneScan(), items }), codex: codexLogins() });
  const left = () => body.find('su-item').map(i => i.find('badge').map(b => b.text()).join() || 'button');
  assert.deepStrictEqual(left(), Array(6).fill('button'));
  data.current.features[0].on = true;
  await body.find('su-item')[0].button('Turn on Plans').fire('click');
  assert.deepStrictEqual(left(), ['✓ Done', ...Array(5).fill('button')]);
  Object.assign(data.current.rules[0].sets, { context: 'current', dashboard: 'absent' });
  Object.assign(data.current.prefs, { clearAfter: 'phase', maxSubagents: 3 });
  data.current.codex = [{ login: 'cx', dir: '/home/u/.codex-cx', links: { agents: 'current', skills: 'conflict' } }];
  await body.find('su-item')[2].button('Add Context rules').fire('click');
  assert.deepStrictEqual(left(), Array(6).fill('✓ Done'));
});

test('a running scan shows its state and disables Scan again', async () => {
  const { body } = await render(setupData({ ...doneScan(), state: 'running', items: [] }));
  assert.match(body.find('su-scan')[0].text(), /looking at your setup/);
  assert.equal(body.find('su-scanbox')[0].button('Scan again').attrs.disabled, '');
});

test('a failed scan shows its error', async () => {
  const { body } = await render(setupData({ ...doneScan(), state: 'failed', error: 'timed out', items: [] }));
  assert.match(body.find('hp-err').map(e => e.text()).join(), /The scan failed: timed out/);
});

test('Scan again posts to setup/scan and a 409 becomes a toast', async () => {
  const { body, calls, env, data } = await render();
  await body.find('su-scanbox')[0].button('Scan again').fire('click');
  assert.deepStrictEqual(calls.at(-1), ['setup/scan', {}]);
  data.fail = 'a scan is already running';
  await body.find('su-scanbox')[0].button('Scan again').fire('click');
  assert.deepStrictEqual(env.toasts, [['a scan is already running', 'err']]);
});

test('apply failures toast and leave the page rendered', async () => {
  const { body, env, data } = await render();
  data.fail = 'boom';
  await body.find('su-item')[0].button('Turn on Plans').fire('click');
  assert.deepStrictEqual(env.toasts, [['boom', 'err']]);
  assert.equal(body.find('su-item').length, 3);
});

test('Add, Update and Remove say what changed and on how many logins, and nothing when nothing did', async () => {
  const login = (name, code) => ({ login: name, file: `/${name}`, error: null, sets: { dashboard: 'current', context: 'absent', code, prefs: 'current' } });
  const withRules = (...codes) => ({ ...setupData(), rules: codes.map((c, i) => login('l' + i, c)) });
  const say = async (before, after, set, label) => {
    const { body, env, data } = await render(before);
    data.current = after;
    const row = body.find('sr').find(r => r.find('sr-k')[0].text() === set);
    await row.button(label).fire('click');
    return env.toasts;
  };
  assert.deepStrictEqual(await say(withRules('outdated', 'outdated', 'current'), withRules('current', 'current', 'current'), 'Code', 'Update'), [['Code rules updated on 2 logins', 'ok']]);
  assert.deepStrictEqual(await say(withRules('absent'), withRules('current'), 'Code', 'Add'), [['Code rules added', 'ok']]);
  assert.deepStrictEqual(await say(withRules('current'), withRules('absent'), 'Code', 'Remove'), [['Code rules removed', 'ok']]);
  assert.deepStrictEqual(await say(withRules('outdated'), withRules('outdated'), 'Code', 'Update'), []);
  const linked = { ...setupData(), codex: [{ login: 'cx', dir: '/cx', links: { agents: 'current', skills: 'current' } }] };
  assert.deepStrictEqual(await say({ ...setupData(), codex: codexLogins() }, linked, 'Rules and skills', 'Add'), [['Codex rules and skills added', 'ok']]);
});

test('apply shows the lines about rules it left alone, skipped or could not write', async () => {
  const { body, env, data } = await render();
  data.log = ['wrote /x', 'left alone /y: the code rules markers are missing or doubled, fix them by hand', 'skip /z: not valid JSON', 'warning: could not write /w: EACCES'];
  await body.find('su-item')[0].button('Turn on Plans').fire('click');
  assert.deepStrictEqual(env.toasts, [['left alone /y: the code rules markers are missing or doubled, fix them by hand', undefined], ['skip /z: not valid JSON', undefined], ['warning: could not write /w: EACCES', undefined]]);
});

test('a load failure shows a message on the page', async () => {
  const calls = [];
  const env = boot({ current: null, fail: 'down' }, calls);
  const body = new El('div');
  await env.FEAT.setup.mount(body);
  assert.match(body.find('hp-err')[0].text(), /Could not load this page/);
});

test('showing the page again reuses its containers', async () => {
  const { body, env } = await render();
  await env.FEAT.setup.mount(body);
  assert.equal(body.find('su-scan-slot').length, 1);
  assert.equal(body.find('su-page').length, 1);
  assert.equal(body.find('su-scanbox').length, 1);
});

test('What\'s new gets the phone app and the scan block before its own list, once', async () => {
  const calls = [];
  const env = boot({ current: setupData() }, calls);
  const body = new El('div');
  await env.HELP_LIVE['whats-new'](body);
  await env.HELP_LIVE['whats-new'](body);
  assert.deepStrictEqual(body.children.map(c => c.className), ['pr-offer-slot', 'mc-offer-slot', 'su-scan-slot', 'hp-wn']);
  assert.ok(body.children[0].offered);
  assert.equal(body.find('su-scanbox').length, 1);
});

test('a changed scan state in the push refetches the setup', async () => {
  const calls = [];
  const env = boot({ current: setupData() }, calls);
  await env.FEAT.setup.mount(new El('div'));
  const before = calls.length;
  env.FEAT.setup.onState();
  assert.equal(calls.length, before + 1);
  env.FEAT.setup.onState();
  assert.equal(calls.length, before + 1);
  env.S.setupScan = { state: 'done', at: 2, version: '4.3.0' };
  env.FEAT.setup.onState();
  assert.equal(calls.length, before + 2);
});

const settle = () => new Promise(r => setTimeout(r, 0));
const idleScan = () => ({ state: 'idle', at: null, version: null, error: null, summary: null, items: [] });
const autoBoot = async (page = {}, over = {}) => {
  const calls = [];
  const data = { current: setupData(idleScan()), whatsNew: { version: '4.3.0', pending: true }, ...over };
  const env = boot(data, calls, { host: { version: '4.3.0', test: false }, ...page });
  env.FEAT.setup.onState();
  await settle();
  return { env, calls, paths: () => calls.map(c => c[0]) };
};

test('after an update Help opens on What\'s new, the scan starts, and closing marks it seen', async () => {
  const { env, calls, paths } = await autoBoot();
  assert.deepStrictEqual(env.opened.map(o => o.id), ['whats-new']);
  assert.deepStrictEqual(paths(), ['whats-new', 'setup', 'setup/scan']);
  env.opened[0].onClose();
  await settle();
  assert.deepStrictEqual(calls.at(-1), ['whats-new/seen', {}]);
});

test('it opens once per load', async () => {
  const { env, paths } = await autoBoot();
  env.FEAT.setup.onState();
  await settle();
  assert.equal(paths().filter(p => p === 'whats-new').length, 1);
  assert.equal(env.opened.length, 1);
});

test('a scan already made for this version, or one running, is not started again', async () => {
  for (const scan of [doneScan(), { ...idleScan(), state: 'running', version: '4.2.1' }]) {
    const { env, paths } = await autoBoot({}, { current: setupData(scan) });
    assert.equal(env.opened.length, 1);
    assert.deepStrictEqual(paths(), ['whats-new', 'setup']);
  }
});

test('nothing opens when nothing is pending', async () => {
  const { env, paths } = await autoBoot({}, { whatsNew: { version: '4.3.0', pending: false } });
  assert.equal(env.opened.length, 0);
  assert.deepStrictEqual(paths(), ['whats-new']);
});

test('a version already seen is not asked for', async () => {
  const calls = [];
  const env = boot({ current: setupData(idleScan()) }, calls, { host: { version: '4.3.0', test: false } });
  env.S.settings = { seenVersion: '4.3.0' };
  env.FEAT.setup.onState();
  await settle();
  assert.deepStrictEqual(calls, []);
});

test('a test copy never opens it, and nothing is asked before the first state', async () => {
  const copy = await autoBoot({ host: { version: '4.3.0', test: true } });
  assert.deepStrictEqual(copy.paths(), []);
  const early = await autoBoot({ host: undefined });
  assert.deepStrictEqual(early.paths(), []);
  early.env.S.host = { version: '4.3.0', test: false };
  early.env.FEAT.setup.onState();
  await settle();
  assert.equal(early.env.opened.length, 1);
});

test('it stays shut over a dialog, a recording or a deep link', async () => {
  for (const page of [{ modal: true }, { recording: true }, { search: '?help=plans' }]) {
    const { env, paths } = await autoBoot(page);
    assert.equal(env.opened.length, 0);
    assert.deepStrictEqual(paths(), ['whats-new']);
  }
});
