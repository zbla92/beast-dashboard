const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-macsetup-'));
const at = (...p) => path.join(root, ...p);
for (const d of ['bin', 'mac']) fs.mkdirSync(at(d));
const REAL_PATH = process.env.PATH;
const tool = (dir, name, body) => fs.writeFileSync(at(dir, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
tool('bin', 'ssh', `[ "$1" = -G ] && { printf 'hostname mac.example\\nport %s\\nidentityfile ~/.ssh/id_rsa\\nidentityfile ~/.ssh/id_ed25519\\n' "$(cat "${root}/port" 2>/dev/null || echo 22)"; exit 0; }
echo "$*" >> "${root}/ssh.log"
[ -f "${root}/ssh-fail" ] && { cat "${root}/ssh-fail" >&2; exit 255; }
exec env PATH="${root}/mac:${REAL_PATH}" /bin/bash -c "$(sed 's#^export .*##')"`);
process.env.PATH = at('bin') + path.delimiter + REAL_PATH;
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const { createMacSetup } = require('../lib/macsetup');
const DENIED = 'me@mac: Permission denied (publickey,password).';

function setup({ platform = 'linux', host = '', mac = {}, fails = null, lookMs, peers = [], started = { ok: true, name: 'claude-chat-1', sent: true } } = {}) {
  const has = { uname: 'echo Darwin', id: 'echo me', scutil: 'echo "My Mac"', stat: 'echo me', 'xcode-select': 'exit 0', git: 'echo git version 2.50', xcodebuild: '[ "$1" = -version ] && echo "Xcode 27.3"; exit 0', ...mac };
  for (const [name, body] of Object.entries(has)) tool('mac', name, body);
  fs.rmSync(at('ssh-fail'), { force: true });
  if (fails) fs.writeFileSync(at('ssh-fail'), fails);
  fs.rmSync(at('home'), { recursive: true, force: true }); fs.mkdirSync(at('home'));
  process.env.HOME = at('home');
  const state = { mac: { host, dir: 'beast-mac' } }, saved = [], chats = [];
  const s = createMacSetup({ platform, lookMs, settings: { get: () => state }, save: v => { saved.push(v); state.mac = v; }, peers: async () => peers, startChat: async (account, prompt) => { chats.push([account, prompt]); return started; } });
  return { ...s, saved, chats };
}
const failing = r => r.checks.filter(c => !c.ok).map(c => c.id);

test('a Mac that has everything is saved, and the folder setting stays', async () => {
  const s = setup();
  const r = await s.connect(' me@mac ');
  assert.deepStrictEqual([r.ok, r.name, failing(r)], [true, 'My Mac', []]);
  assert.deepStrictEqual(s.saved, [{ host: 'me@mac', dir: 'beast-mac' }]);
  assert.deepStrictEqual(s.info(), { available: true, host: 'me@mac' });
  assert.match(fs.readFileSync(at('ssh.log'), 'utf8'), /StrictHostKeyChecking=accept-new.*BatchMode=yes.*me@mac/);
  s.disconnect();
  assert.deepStrictEqual(s.info(), { available: true, host: '' });
});

test('without git it is not connected, and each missing thing says how to fix it', async () => {
  const s = setup({ mac: { 'xcode-select': 'exit 2', git: 'echo asked >&2; exit 1', stat: 'echo root' } });
  const r = await s.connect('me@mac');
  assert.deepStrictEqual([r.ok, failing(r), s.saved], [false, ['git', 'xcode', 'gui'], []]);
  assert.match(r.checks[1].text, /xcode-select --install/);
});

test('Xcode without an accepted license, or none at all, still connects and says so', async () => {
  const license = await setup({ mac: { xcodebuild: '[ "$1" = -version ] && { echo "Xcode 27.3"; exit 0; }; exit 69' } }).connect('me@mac');
  assert.deepStrictEqual([license.ok, failing(license)], [true, ['xcode']]);
  assert.match(license.checks[2].text, /license accept/);
  const blocked = await setup({ mac: { xcodebuild: 'exit 69', git: 'exit 69' } }).connect('me@mac');
  assert.strictEqual(blocked.ok, false);
  for (const c of blocked.checks.slice(1, 3)) assert.match(c.text, /license accept/);
  const tools = await setup({ mac: { xcodebuild: 'exit 1' } }).connect('me@mac');
  assert.deepStrictEqual([tools.ok, failing(tools)], [true, ['xcode']]);
});

test('a Mac that refuses gets a command with the public key, made here only when there is none', async () => {
  const s = setup({ fails: DENIED });
  const first = await s.connect('me@mac');
  assert.deepStrictEqual([first.ok, first.state, s.saved], [false, 'key', []]);
  const pub = fs.readFileSync(at('home', '.ssh', 'id_ed25519.pub'), 'utf8').split(' ')[1];
  assert.ok(first.command.includes(pub));
  assert.ok(!JSON.stringify(first).includes('PRIVATE'));
  assert.strictEqual((await s.connect('me@mac')).command, first.command, 'the same key again');
  execFileSync('/bin/sh', ['-c', first.command], { env: { HOME: at('home'), PATH: REAL_PATH } });
  const line = fs.readFileSync(at('home', '.ssh', 'authorized_keys'), 'utf8').trim();
  assert.strictEqual(line, `ssh-ed25519 ${pub} beast-dash`);
});

test('a key with a passphrase, or only its public half, is neither offered nor replaced, and no other is made', async () => {
  for (const [name, left] of [['id_ed25519', null], ['id_rsa', null], ['id_ed25519', 'id_ed25519.pub']]) {
    const s = setup({ fails: DENIED }), dir = at('home', '.ssh');
    fs.mkdirSync(dir);
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', 'secret phrase', '-f', path.join(dir, name)]);
    if (left) fs.rmSync(path.join(dir, name));
    const all = () => fs.readdirSync(dir).map(f => [f, fs.readFileSync(path.join(dir, f), 'utf8')]);
    const before = all();
    const r = await s.connect('me@mac');
    assert.deepStrictEqual([r.state, r.command], ['key', undefined]);
    assert.match(r.error, /passphrase/);
    assert.deepStrictEqual(all(), before);
  }
});

test('a Mac that is disconnected during a test stays disconnected', async () => {
  const s = setup({ host: 'me@mac', mac: { git: 'sleep 0.3; echo git version 2.50' } });
  const running = s.connect('me@mac');
  s.disconnect();
  assert.strictEqual((await running).state, 'stopped');
  assert.strictEqual(s.info().host, '');
});

test('a Mac that hangs is given up on, and the next test can start', async () => {
  const s = setup({ mac: { xcodebuild: 'exec sleep 5' }, lookMs: 400 });
  assert.strictEqual((await s.connect('me@mac')).state, 'slow');
  assert.deepStrictEqual(s.saved, []);
  assert.strictEqual((await s.connect('')).state, 'host');
});

test('a sleeping Mac, a changed identity, another system and a bad address are told apart', async () => {
  const of = async (o, host = 'me@mac') => { const s = setup(o), r = await s.connect(host); assert.deepStrictEqual([r.ok, s.saved], [false, []]); return r; };
  assert.strictEqual((await of({ fails: 'ssh: connect to host mac port 22: Operation timed out' })).state, 'offline');
  const changed = await of({ fails: '@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @\nHost key verification failed.' });
  assert.strictEqual(changed.state, 'changed');
  assert.ok(changed.error.endsWith("ssh-keygen -R 'mac.example'"));
  fs.writeFileSync(at('port'), '2222');
  assert.ok((await of({ fails: 'Host key verification failed.' })).error.endsWith("ssh-keygen -R '[mac.example]:2222'"));
  assert.strictEqual((await of({ mac: { uname: 'echo Linux' } })).state, 'other');
  for (const bad of ['', '-oProxyCommand=x', 'me@mac; rm', 'a b', null, { x: 1 }]) assert.strictEqual((await of({}, bad)).state, 'host');
});

test('a failed test keeps the Mac that is connected, and two tests do not run at once', async () => {
  const s = setup({ host: 'me@old', fails: DENIED });
  const [a, b] = await Promise.all([s.connect('me@mac'), s.connect('me@mac')]);
  assert.deepStrictEqual([a.state, b.state], ['key', 'busy']);
  assert.strictEqual(s.info().host, 'me@old');
});

test('the agent is told which Macs there are, and only its chat may connect one', async () => {
  const s = setup({ peers: [{ name: 'my-mac', ip: '100.64.0.2', os: 'macOS', online: true }, { name: 'my-phone', ip: '100.64.0.3', os: 'iOS', online: true }] });
  assert.strictEqual((await s.ask('work')).name, 'claude-chat-1');
  const [[account, prompt]] = s.chats;
  assert.strictEqual(account, 'work');
  assert.match(prompt, /^- my-mac \(100\.64\.0\.2\), online$/m);
  assert.match(prompt, /bd-mac connect <user@host>/);
  assert.doesNotMatch(prompt, /my-phone/);
  assert.deepStrictEqual(['claude-chat-1', 'claude-chat-2', undefined].map(s.mayConnect), [true, false, false]);
  const failed = setup({ host: 'me@mac', started: { ok: false, error: 'no login' } });
  assert.strictEqual((await failed.ask()).ok, false);
  assert.match(failed.chats[0][1], /^Check the Mac that is connected to this machine \(me@mac\)/);
  assert.strictEqual(failed.mayConnect(undefined), false);
});

test('a dashboard that runs on a Mac does not offer it', async () => {
  const s = setup({ platform: 'darwin' });
  assert.deepStrictEqual(s.info(), { available: false, host: '' });
  assert.strictEqual((await s.connect('me@mac')).state, 'here');
});
