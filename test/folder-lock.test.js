const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFile } = require('node:child_process');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-lock-')));
process.env.BD_TEST = '1';
process.env.BD_MIRROR = tmp;
process.env.XDG_RUNTIME_DIR = tmp;
const PORT = 8796, socks = path.join(tmp, `beast-dash-test-${PORT}`), log = path.join(tmp, 'tmux.log'), bin = path.join(tmp, 'bin'), home = path.join(tmp, 'home');
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'tmux'), `#!/bin/sh
echo "$@" >> ${JSON.stringify(log)}
case "$1" in
  has-session) exit 1 ;;
  display-message) echo claude-hook-test; exit 0 ;;
  new-session) while [ $# -gt 0 ]; do [ "$1" = "-s" ] && : > ${JSON.stringify(socks)}/"$2".sock; shift; done; exit 0 ;;
esac
exit 0
`, { mode: 0o755 });
for (const d of ['.claude', '.claude-work', '.claude-lab', '.codex-cx', 'dev/work/app', 'dev/other', 'dev/both/app']) fs.mkdirSync(path.join(home, d), { recursive: true });
const PATH0 = process.env.PATH, HOME0 = process.env.HOME; process.env.PATH = bin + ':' + PATH0; process.env.HOME = home;
const settings = require('../lib/settings');
const get = settings.get;
settings.get = () => ({ ...get(), accounts: [{ id: 'work', dir: '~/.claude-work' }, { id: 'lab', dir: '~/.claude-lab' }, { id: 'cx', dir: '~/.codex-cx', provider: 'codex' }], folderAccounts: [{ path: '~/dev/work', account: 'work' }, { path: '~/dev/both', account: 'work', accounts: ['work', 'lab'] }] });
const claude = require('../lib/claude');
const headless = require('../lib/headless');
const actions = require('../lib/actions');
headless.init({ port: PORT, test: true });
test.after(() => { process.env.PATH = PATH0; process.env.HOME = HOME0; settings.get = get; fs.rmSync(tmp, { recursive: true, force: true }); });

const work = path.join(home, 'dev', 'work', 'app'), other = path.join(home, 'dev', 'other');
const present = ['personal', 'work', 'lab'];
const started = name => (() => { try { return fs.readFileSync(log, 'utf8'); } catch { return ''; } })().split('\n').find(l => /^(new-session|respawn-pane)/.test(l) && l.includes(name));
function transcript(account, cwd, sid) {
  const file = headless.transcriptOf(cwd, account, sid);
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '{"type":"user","message":{"content":"hi"}}\n');
  return file;
}

test('hand off in a locked folder goes only to the locked login', () => {
  const rec = { tmux: 'claude-app', cwd: work, account: 'personal' };
  assert.deepStrictEqual(headless.handoffTarget(rec, undefined, present), { to: 'work', lock: 'work' });
  assert.deepStrictEqual(headless.handoffTarget(rec, 'work', present), { to: 'work', lock: 'work' });
  assert.deepStrictEqual(headless.handoffTarget(rec, 'lab', present), { error: 'this folder always uses the work login' });
  assert.deepStrictEqual(headless.handoffTarget({ ...rec, tmux: 'claude-app-work', account: 'work' }, 'personal', present), { error: 'this chat already uses the work login' });
  assert.deepStrictEqual(headless.handoffTarget({ ...rec, cwd: other }, 'lab', present), { to: 'lab', lock: null });
  assert.deepStrictEqual(headless.handoffTarget({ ...rec, cwd: other }, undefined, present), { to: 'work', lock: null });
  assert.deepStrictEqual(headless.handoffTarget({ ...rec, cwd: other }, 'personal', ['personal']), { error: 'no other login to hand off to' });
});

test('hand off never offers a Codex login', () => {
  const rec = { tmux: 'claude-app', cwd: other, account: 'personal' };
  const withCodex = [...present, 'cx'];
  assert.deepStrictEqual(headless.handoffTarget(rec, 'cx', withCodex), { to: 'work', lock: null });
  assert.deepStrictEqual(headless.handoffTarget(rec, undefined, ['personal', 'cx']), { error: 'no other login to hand off to' });
});

test('the handed-off chat starts on the locked login', async () => {
  const r = await headless.startChat(work, 'work', 'Handoff from another Claude Code session in this same folder');
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.account, 'work');
  assert.match(r.name, /-work$/);
  assert.strictEqual(claude.get(r.name).account, 'work');
  assert.match(started(r.name), /--account'?\W+'?work\b/);
});

test('a new chat in a folder with a set of logins keeps an allowed login and falls back to the default', async () => {
  const both = path.join(home, 'dev', 'both', 'app');
  const lab = await headless.startChat(both, 'lab', 'first');
  assert.strictEqual(lab.ok, true, lab.error);
  assert.strictEqual(lab.account, 'lab');
  assert.match(started(lab.name), /--account'?\W+'?lab\b/);
  for (const asked of ['personal', undefined]) {
    const r = await headless.startChat(both, asked, 'second');
    assert.strictEqual(r.ok, true, r.error);
    assert.strictEqual(r.account, 'work', String(asked));
  }
});

test('resume of a conversation kept under another login is refused in a locked folder, nothing is launched', async () => {
  const sid = '33333333-3333-4333-8333-333333333333';
  transcript('personal', work, sid);
  const r = await headless.launch('claude-app-resume', work, 'personal', { start: 'resume', sessionId: sid });
  assert.deepStrictEqual(r, { ok: false, status: 409, error: 'this conversation is on the personal login: hand it off to work first' });
  assert.strictEqual(started('claude-app-resume'), undefined);
  assert.strictEqual(claude.get('claude-app-resume'), null);
});

test('restore of a pre-lock chat is refused and leaves its record as it was', async () => {
  const sid = '44444444-4444-4444-8444-444444444444', file = transcript('personal', work, sid);
  claude.markChat('claude-app-old', { cwd: work, account: 'personal', sessionId: sid, transcriptPath: file });
  const before = { ...claude.get('claude-app-old') };
  const r = await actions.restoreClaude(claude.get('claude-app-old'));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.error, 'this conversation is on the personal login: hand it off to work first');
  assert.deepStrictEqual(claude.get('claude-app-old'), before);
  assert.strictEqual(started('claude-app-old'), undefined);
});

test('restart of a pre-lock chat is refused and leaves its record as it was', async () => {
  const sid = '55555555-5555-4555-8555-555555555555', file = transcript('personal', work, sid);
  claude.markChat('claude-app-restart', { cwd: work, account: 'personal', sessionId: sid, transcriptPath: file });
  const before = { ...claude.get('claude-app-restart') };
  const r = await headless.restartChat('claude-app-restart', claude.get('claude-app-restart'));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.error, 'this conversation is on the personal login: hand it off to work first');
  assert.deepStrictEqual(claude.get('claude-app-restart'), before);
});

test('a conversation already under the locked login resumes there and the record names that login', async () => {
  const sid = '66666666-6666-4666-8666-666666666666', file = transcript('work', work, sid);
  const r = await headless.launch('claude-app-work', work, 'personal', { start: 'resume', sessionId: sid });
  assert.strictEqual(r.ok, true, r.error);
  assert.deepStrictEqual([r.account, claude.get('claude-app-work').account, claude.get('claude-app-work').transcriptPath], ['work', 'work', file]);
});

test('hand off in a folder with a set of logins stays inside the set', () => {
  const both = path.join(home, 'dev', 'both', 'app'), rec = { tmux: 'claude-app', cwd: both, account: 'work' };
  assert.deepStrictEqual(headless.handoffTarget(rec, 'lab', present), { to: 'lab', lock: null });
  assert.deepStrictEqual(headless.handoffTarget(rec, undefined, present), { to: 'lab', lock: null });
  assert.deepStrictEqual(headless.handoffTarget(rec, 'personal', present), { error: 'this folder only allows the work, lab logins' });
  assert.deepStrictEqual(headless.handoffTarget({ ...rec, account: 'lab', tmux: 'claude-app-lab' }, undefined, present), { to: 'work', lock: null });
});

test('a conversation under a non-default login of the set resumes there', async () => {
  const both = path.join(home, 'dev', 'both', 'app'), sid = '77777777-7777-4777-8777-777777777777', file = transcript('lab', both, sid);
  const r = await headless.launch('claude-app-lab-resume', both, 'lab', { start: 'resume', sessionId: sid });
  assert.strictEqual(r.ok, true, r.error);
  assert.deepStrictEqual([r.account, claude.get('claude-app-lab-resume').account, claude.get('claude-app-lab-resume').transcriptPath], ['lab', 'lab', file]);
});

test('a conversation under a login outside the set is refused and nothing is launched', async () => {
  const both = path.join(home, 'dev', 'both', 'app'), sid = '88888888-8888-4888-8888-888888888888';
  transcript('personal', both, sid);
  const r = await headless.launch('claude-app-outside', both, 'personal', { start: 'resume', sessionId: sid });
  assert.deepStrictEqual(r, { ok: false, status: 409, error: 'this conversation is on the personal login: hand it off to work first' });
  assert.strictEqual(started('claude-app-outside'), undefined);
});

test('restart of a chat under a login outside the set is refused', async () => {
  const both = path.join(home, 'dev', 'both', 'app'), sid = '99999999-9999-4999-8999-999999999999', file = transcript('personal', both, sid);
  claude.markChat('claude-app-outside-restart', { cwd: both, account: 'personal', sessionId: sid, transcriptPath: file });
  const r = await headless.restartChat('claude-app-outside-restart', claude.get('claude-app-outside-restart'));
  assert.deepStrictEqual([r.ok, r.error], [false, 'this conversation is on the personal login: hand it off to work first']);
});

test('a chat on a Codex login starts the Codex runner on that login directory, a Claude login keeps the Claude runner', async () => {
  const codex = await headless.startChat(other, 'cx', 'first');
  assert.strictEqual(codex.ok, true, codex.error);
  assert.match(started(codex.name), /codex-runner\.js/);
  assert.match(started(codex.name), new RegExp(`--codex-home\\W+${path.join(home, '.codex-cx').replace(/\./g, '\\.')}`));
  const lab = await headless.startChat(other, 'lab', 'first');
  assert.match(started(lab.name), /headless-runner\.js/);
});

test('a bot, whose deny rules are Claude settings, is never started on a Codex login', async () => {
  const runner = { settings: '/bot/.bd/settings.json' };
  const refused = { ok: false, status: 409, error: 'a bot runs on a Claude login, not on a Codex login' };
  assert.deepStrictEqual(await headless.launch('claude-bot-on-codex', other, 'cx', { start: 'new', runner }), refused);
  assert.deepStrictEqual(await headless.respawn('claude-bot-on-codex', other, 'cx', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', null, runner), refused);
  assert.strictEqual(started('claude-bot-on-codex'), undefined);
  assert.strictEqual((await headless.launch('claude-bot-on-lab', other, 'lab', { start: 'new', runner })).ok, true);
});

test('the Codex runner gets the plan question flag like the Claude runner, only with Plans on', async t => {
  const was = settings.get;
  t.after(() => { settings.get = was; });
  const off = await headless.startChat(other, 'cx', 'first');
  assert.doesNotMatch(started(off.name), /--plan-ask/);
  settings.get = () => ({ ...was(), plans: true });
  const on = await headless.startChat(other, 'cx', 'first');
  assert.match(started(on.name), /--plan-ask\W+on/);
});

test('the hook names an extra login by its folder and the server keeps it', async t => {
  const got = [];
  const srv = http.createServer((req, res) => { got.push(req.headers); req.resume(); req.on('end', () => res.end('{}')); });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  t.after(() => srv.close());
  const hook = path.join(__dirname, '..', 'bin', 'claude-hook.sh');
  for (const dir of [path.join(home, '.claude-work'), path.join(home, '.claude-work') + '/', path.join(home, '.claude-other')]) {
    await new Promise(ok => execFile('bash', [hook], { env: { ...process.env, BEAST_DASH_PORT: String(srv.address().port), TMUX_PANE: '%1', CLAUDE_CONFIG_DIR: dir } }, ok).stdin.end('{"hook_event_name":"Stop"}'));
  }
  assert.deepStrictEqual(got.map(h => h['x-claude-account']), ['work', 'work', 'other']);
  claude.onHook({ ...got[0], 'x-ts': '1' }, { hook_event_name: 'Stop' });
  assert.strictEqual(claude.get('claude-hook-test').account, 'work');
  claude.onHook({ ...got[2], 'x-ts': '2' }, { hook_event_name: 'Stop' });
  assert.strictEqual(claude.get('claude-hook-test').account, 'company');
});
