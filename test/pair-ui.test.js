const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-pair.js'), 'utf8');
const textOf = n => n == null ? '' : typeof n !== 'object' ? String(n) : n.textContent || n.kids.map(textOf).join('');
const findAll = (n, pred, out = []) => {
  if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids) findAll(k, pred, out); }
  return out;
};
const settle = async () => { for (let i = 0; i < 20; i++) await null; };
const NOW = 1.7e12;
const phone = { id: 'p1', label: 'iPhone · app', kind: 'app', addedAt: NOW, seenAt: NOW, push: true };
const laptop = { id: 'l1', label: 'Mac · Chrome', kind: 'web', addedAt: NOW, seenAt: NOW, push: false };
const caller = { who: 'curl', ip: '100.64.0.9', count: 3, last: NOW };

const boot = ({ answers = {}, sub = null, yes = true, at = 'http://127.0.0.1:8787', hand = false, agent = 'Mozilla/5.0 (iPhone; CPU) Safari/604' } = {}) => {
  const calls = [], shown = [], asked = [], toasts = [], timers = [], drawn = [], copied = [], ticks = new Map(), done = { reloads: 0, cleared: 0 }, clock = { t: NOW };
  const store = Object.defineProperty({ 'bd.draft.a': 'half a message', 'bd.unsent.a|1': '{}', 'bd.theme': 'x' }, 'removeItem', { value: k => { delete store[k]; } });
  const el = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter(k => k != null), value: '', disabled: false, textContent: '', focus() { done.focused = this; }, select() {}, remove() { shown.splice(shown.indexOf(this), 1); },
    get isConnected() { return shown.some(n => findAll(n, k => k === this).length > 0); }, replaceChildren(...els) { this.kids = els; },
    after(...els) { shown.splice(shown.indexOf(this) + 1, 0, ...els); }, querySelector(sel) { return findAll(this, n => (n.attrs.class || '').split(' ').includes(sel.slice(1)))[0]; } });
  const answer = ep => { const a = answers[ep]; if (a instanceof Error) throw a; return typeof a === 'function' ? a() : a; };
  const ctx = {
    FEAT: { qr: { svg: text => { drawn.push(text); return '<svg/>'; } }, preview: { copyText: async text => { copied.push(text); return true; } } }, h: el, ico: () => null, console, Date: class extends Date { static now() { return clock.t; } }, localStorage: store, navigator: { userAgent: agent },
    document: { hidden: false, body: { append: n => shown.push(n) }, addEventListener: (type, f) => { if (type === 'visibilitychange') done.look = f; if (type === 'keydown') done.key = f; }, removeEventListener: () => { done.key = null; } },
    fetch: async (url, opt) => { const ep = url.replace('/api/', ''); calls.push([ep, opt?.body && JSON.parse(opt.body)]); const a = answers[ep]; return { ok: !(a instanceof Error), statusText: 'Bad', json: async () => a instanceof Error ? { error: a.message } : a || {} }; },
    api: async (ep, body) => { calls.push([ep, body]); return answer(ep); }, cutOff: e => e,
    pushStatus: async () => sub, clearDevice: async () => { done.cleared++; },
    toast: (m, kind) => toasts.push([m, kind]), confirmBox: async ({ title, text }) => { asked.push(title + ' ' + text); return yes; },
    setTimeout: (f, ms) => timers.push({ f, ms }), location: Object.assign(new URL(at), { reload: () => { done.reloads++; } }),
    IS_PHONE: hand, matchMedia: () => ({ matches: hand }), day: () => '1 Jan 2027', time: () => '1 Jan, 12:00',
    setInterval: f => { ticks.set(ticks.size + 1, f); return ticks.size; }, clearInterval: id => { if (ticks.has(id)) ticks.set(id, null); },
  };
  vm.runInNewContext(src, ctx);
  const row = (label, hint, control, cls) => el('div', { class: 'sr ' + (cls || '') }, el('b', null, label), el('small', { class: 'sr-h' }, hint), control);
  const open = async () => { shown.push(...ctx.FEAT.pair.rows(row)); await settle(); return shown; };
  const pass = async ms => { clock.t += ms; for (const f of ticks.values()) f?.(); await settle(); };
  return { store, pair: ctx.FEAT.pair, slot: () => el('div'), calls, shown, asked, toasts, timers, drawn, copied, ticks, pass, done, open, answers, look:async () => { done.look(); await settle(); } };
};
const plain = x => JSON.parse(JSON.stringify(x));
const button = (nodes, label) => nodes.flatMap(n => findAll(n, k => k.tag === 'button' && textOf(k) === label))[0];
const devices = over => ({ mode: 'warn', me: 'l1', devices: [laptop, phone], callers: [caller], loosePush: 0, ...over });

test('a refused page asks for a code once, and forgets what it had saved', async () => {
  const p = boot({ answers: { pair: { ok: true } }, sub: { toJSON: () => ({ endpoint: 'e' }) } });
  p.pair.refused(); p.pair.refused();
  assert.deepStrictEqual([p.shown.length, p.done.cleared, p.store], [1, 1, { 'bd.theme': 'x' }]);
  assert.ok(textOf(p.shown[0]).includes('bin/bd-pair'));
  const [form] = findAll(p.shown[0], n => n.tag === 'form'), [input] = findAll(form, n => n.tag === 'input');
  const submit = () => form.attrs.onsubmit({ preventDefault() {} });
  submit();
  assert.deepStrictEqual(p.calls, [], 'an empty code is not sent');
  input.value = 'ABCD-2345'; submit(); submit(); await settle();
  assert.deepStrictEqual(plain(p.calls.map(c => c[0])), ['pair', 'push-subscribe'], 'one try, and push follows the new device');
  assert.deepStrictEqual(plain(p.calls[0][1]), { code: 'ABCD-2345', label: 'iPhone · Safari', kind: 'web' });
  assert.strictEqual(p.done.reloads, 1);
});

test('a wrong code is said on the card and can be tried again', async () => {
  const p = boot({ answers: { pair: new Error('Wrong or expired code') } });
  p.pair.refused();
  const [form] = findAll(p.shown[0], n => n.tag === 'form'), [input] = findAll(form, n => n.tag === 'input');
  input.value = 'x'; form.attrs.onsubmit({ preventDefault() {} }); await settle();
  assert.ok(textOf(p.shown[0]).includes('Wrong or expired code'));
  assert.strictEqual(button(p.shown, 'Pair').disabled, false);
  assert.strictEqual(p.done.reloads, 0);
});

test('a lost live connection asks only when this device is the one refused', async () => {
  for (const [answer, asks] of [[{ mode: 'on', paired: false }, 1], [{ mode: 'on', paired: true }, 0], [{ mode: 'warn', paired: false }, 0], [new Error('down'), 0]]) {
    const p = boot({ answers: { pair: answer } });
    await p.pair.liveDown(); await p.pair.liveDown();
    assert.deepStrictEqual([p.shown.length, p.calls.length], [asks, 1]);
  }
});

test('Settings has the QR code and the paired devices, and nothing else', async () => {
  for (const me of ['l1', null]) {
    const p = boot({ answers: { 'pair/devices': devices({ me }) } });
    const text = (await p.open()).map(textOf);
    assert.deepStrictEqual([text.length, findAll({ kids: p.shown }, n => n.tag === 'button').map(textOf)], [3, ['Show QR code', 'Remove', 'Remove']]);
    assert.ok(text[0].includes('Connect a phone') && text[1].includes('Mac · Chrome') && text[2].includes('iPhone · app'));
    assert.strictEqual(text[1].includes('this device'), me === 'l1');
  }
});

test('removing asks first; removing this device reloads the page', async () => {
  const p = boot({ answers: { 'pair/devices': devices(), 'pair/remove': {} } });
  await p.open();
  await findAll(p.shown[2], n => n.tag === 'button')[0].attrs.onclick(); await settle();
  assert.deepStrictEqual([plain(p.calls.filter(c => c[0] === 'pair/remove')), p.done.reloads], [[['pair/remove', { id: 'p1' }]], 0]);
  await findAll(p.shown[1], n => n.tag === 'button')[0].attrs.onclick(); await settle();
  assert.strictEqual(p.done.reloads, 1);
});

test('removing says that the device still gets in while nothing is refused', async () => {
  for (const [mode, says] of [['warn', 'bin/bd-pair on'], ['on', 'It has to pair again']]) {
    const p = boot({ answers: { 'pair/devices': devices({ mode }) }, yes: false });
    await p.open();
    await findAll(p.shown[2], n => n.tag === 'button')[0].attrs.onclick(); await settle();
    assert.ok(p.asked[0].includes(says), p.asked[0]);
  }
});

test('a second tab opens by itself once the first one is paired', async () => {
  const p = boot({ answers: { pair: { mode: 'on', paired: false } } });
  p.pair.refused();
  await p.look(); assert.strictEqual(p.done.reloads, 0);
  p.answers.pair = { mode: 'on', paired: true };
  await p.look(); assert.strictEqual(p.done.reloads, 1);
});

const made = over => ({ code: 'ABCD-2345', expiresAt: NOW + 300e3, lastsMs: 300e3, address: null, ...over });
const showing = async ({ code = made(), ...opts } = {}) => {
  const p = boot({ answers: { 'pair/devices': devices({ codeUntil: NOW + 300e3 }), 'pair/code': code }, ...opts });
  await p.open();
  const opener = button(p.shown, 'Show QR code');
  opener.attrs.onclick({ currentTarget: opener }); await settle();
  const panel = p.shown.at(-1);
  return { ...p, panel, text: () => textOf(panel), isOpen: () => p.shown.includes(panel) };
};
const HTTPS = 'https://box.tail1.ts.net', LINK = 'beastdash://pair?address=https%3A%2F%2Fbox.tail1.ts.net&code=ABCD-2345';

test('the panel shows a QR code with the address and the code, and both can be copied', async () => {
  const p = await showing({ at: HTTPS });
  assert.deepStrictEqual(p.drawn, [LINK]);
  assert.ok(p.text().includes(HTTPS) && p.text().includes('ABCD-2345') && p.text().includes('5:00'));
  for (const b of findAll(p.panel, n => n.tag === 'button' && textOf(n) === 'Copy')) await b.attrs.onclick();
  assert.deepStrictEqual(p.copied, [HTTPS, 'ABCD-2345']);
  await p.pass(61e3);
  assert.ok(p.text().includes('3:59'));
  assert.ok(!JSON.stringify(p.store).includes('ABCD'), 'nothing is kept');
});

test('a page on localhost or plain http shows the https address the server knows, or says that there is none', async () => {
  for (const at of ['http://127.0.0.1:8787', 'http://localhost:8787', 'https://localhost:8443', 'https://[::1]:8443', 'http://100.64.0.1:8787']) {
    const p = await showing({ at, code: made({ address: HTTPS }) });
    assert.deepStrictEqual(p.drawn, [LINK], at);
    const q = await showing({ at });
    assert.deepStrictEqual(q.drawn, [], at);
    assert.ok(q.text().includes('bin/enable-https.sh') && q.text().includes('ABCD-2345') && !q.text().includes('Address'), at);
  }
});

test('a code leaves the screen when its time is over, and New code makes another', async () => {
  const p = await showing({ at: HTTPS });
  p.answers['pair/devices'].codeUntil = null;
  await p.pass(300e3);
  assert.ok(p.text().includes('expired') && !p.text().includes('ABCD-2345'));
  p.answers['pair/code'] = made({ code: 'WXYZ-6789', expiresAt: NOW + 600e3 });
  p.answers['pair/devices'].codeUntil = NOW + 600e3;
  await button([p.panel], 'New code').attrs.onclick(); await p.pass(1000);
  assert.ok(p.text().includes('WXYZ-6789') && p.text().includes('4:59'));
});

test('a code that another panel replaced is taken off the screen, and the panel says so', async () => {
  for (const [codeUntil, says] of [[NOW + 310e3, 'A newer code was made somewhere else'], [null, 'This code no longer works']]) {
    const p = await showing({ at: HTTPS });
    p.answers['pair/devices'].codeUntil = codeUntil;
    await p.pass(1000);
    assert.ok(p.text().includes(says) && !p.text().includes('ABCD-2345') && button([p.panel], 'New code'));
  }
});

test('the panel says which device was paired, closes, and the list has it', async () => {
  for (const wait of [1000, 300e3]) {
    const p = await showing({ at: HTTPS });
    p.answers['pair/devices'] = devices({ devices: [laptop, phone, { ...phone, id: 'n1', label: 'New phone' }], codeUntil: null });
    await p.pass(wait);
    assert.ok(p.text().includes('New phone is paired.') && !p.text().includes('ABCD-2345'));
    assert.ok(p.shown.some(n => n !== p.panel && textOf(n).includes('New phone')));
    p.timers.at(-1).f();
    assert.deepStrictEqual([p.isOpen(), p.done.key], [false, null]);
  }
});

test('closing the panel stops asking, and a code that cannot be made can be tried again', async () => {
  const p = await showing({ at: HTTPS });
  p.done.key({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  const before = p.calls.length;
  await p.pass(5000);
  assert.deepStrictEqual([p.isOpen(), p.calls.length], [false, before]);
  const q = await showing({ code: new Error('down') });
  assert.ok(q.text().includes('down') && button([q.panel], 'Try again'));
});

test('a panel closed before its code was asked for makes none, so it replaces nobody else’s', async () => {
  const p = boot({ answers: { 'pair/devices': devices(), 'pair/code': made() } });
  await p.open();
  let loaded;
  p.answers['pair/devices'] = () => new Promise(resolve => { loaded = resolve; });
  const opener = button(p.shown, 'Show QR code');
  opener.attrs.onclick({ currentTarget: opener }); await settle();
  p.done.key({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  loaded(devices()); await settle();
  assert.deepStrictEqual([p.calls.filter(c => c[0] === 'pair/code').length, p.ticks.size], [0, 0]);
});

test('with other devices paired, a computer that is not still shows the QR code', async () => {
  const p = boot({ at: HTTPS, answers: { 'pair/devices': devices({ me: null, codeUntil: NOW + 300e3 }), 'pair/code': made() } });
  await p.open();
  const opener = button(p.shown, 'Show QR code');
  opener.attrs.onclick({ currentTarget: opener }); await settle();
  assert.deepStrictEqual(p.drawn, [LINK]);
});

const STORE = 'https://testflight.apple.com/join/wHmVn8dr', PLAY = 'https://beastcode.farmablaz.com/android';

test('without the app the panel shows the TestFlight link and lets go of the code, then makes a new one', async () => {
  const p = await showing({ at: HTTPS });
  button([p.panel], 'No app yet? Get it').attrs.onclick();
  assert.deepStrictEqual(p.drawn, [LINK, STORE]);
  assert.ok(p.text().includes(STORE) && !p.text().includes('ABCD-2345'));
  const asked = p.calls.length;
  await p.pass(301e3);
  assert.deepStrictEqual([p.calls.length, p.text().includes('expired')], [asked, false]);
  await button([p.panel], 'I have the app, connect it').attrs.onclick();
  assert.deepStrictEqual(p.drawn, [LINK, STORE, LINK]);
});

test('the window without the app switches between iPhone and Android', async () => {
  const p = await showing({ at: HTTPS });
  button([p.panel], 'No app yet? Get it').attrs.onclick();
  button([p.panel], 'Android').attrs.onclick();
  assert.deepStrictEqual(p.drawn, [LINK, STORE, PLAY]);
  assert.ok(p.text().includes(PLAY) && !p.text().includes(STORE));
  button([p.panel], 'iPhone').attrs.onclick();
  assert.deepStrictEqual(p.drawn, [LINK, STORE, PLAY, STORE]);
});

test('on the phone itself links take the place of the QR codes', async () => {
  const p = await showing({ at: HTTPS, hand: true });
  const links = () => findAll(p.panel, n => n.tag === 'a').map(n => [textOf(n), n.attrs.href]);
  assert.deepStrictEqual(plain(links()), [['Open in the app', LINK]]);
  button([p.panel], 'No app yet? Get it').attrs.onclick();
  assert.deepStrictEqual(plain(links()), [['Open TestFlight', STORE]]);
  const android = await showing({ at: HTTPS, hand: true, agent: 'Mozilla/5.0 (Linux; Android 16) Chrome/143' });
  button([android.panel], 'No app yet? Get it').attrs.onclick();
  assert.deepStrictEqual(plain(findAll(android.panel, n => n.tag === 'a').map(n => [textOf(n), n.attrs.href])), [['Open Google Play', PLAY]]);
  assert.strictEqual((await showing({ hand: true })).text().includes('Open in the app'), false, 'no address, no link');
});

test('the app is offered only while no phone with the app is paired', async () => {
  for (const [answer, offered] of [[devices(), false], [devices({ devices: [laptop] }), true], [devices({ devices: [] }), true], [new Error('down'), false]]) {
    const p = boot({ at: HTTPS, answers: { 'pair/devices': answer, 'pair/code': made() } });
    const slot = p.slot();
    await p.pair.offer(slot);
    assert.strictEqual(!!button([slot], 'Get the app'), offered);
  }
});

test('Get the app opens on the link, and the offer goes away once the phone is paired', async () => {
  const p = boot({ at: HTTPS, answers: { 'pair/devices': devices({ devices: [laptop], codeUntil: NOW + 300e3 }), 'pair/code': made() } });
  const slot = p.slot();
  await p.pair.offer(slot);
  const get = button([slot], 'Get the app');
  get.attrs.onclick({ currentTarget: get });
  assert.deepStrictEqual([p.drawn, p.calls.filter(c => c[0] === 'pair/code').length], [[STORE], 0]);
  assert.strictEqual(p.pair.panelOpen(), true);
  await button([p.shown.at(-1)], 'I have the app, connect it').attrs.onclick();
  p.answers['pair/devices'] = devices({ codeUntil: null });
  await p.pass(1000);
  assert.ok(textOf(p.shown.at(-1)).includes('iPhone · app is paired'));
  assert.strictEqual(slot.kids.length, 0);
  p.done.key({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert.strictEqual(p.pair.panelOpen(), false);
});
