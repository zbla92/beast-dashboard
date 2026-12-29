const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFile } = require('node:child_process');

const root = path.join(__dirname, '..');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-gaps-')));
const bin = path.join(tmp, 'fakebin'), answer = path.join(tmp, 'answer');
for (const part of ['lib', 'public/shared-chat.js']) fs.cpSync(path.join(root, part), path.join(tmp, part), { recursive: true });
fs.mkdirSync(path.join(tmp, 'state')); fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'tmux'), `#!/bin/sh\n[ "$1" = display-message ] && { echo claude-gap; exit 0; }\n. ${JSON.stringify(answer)}\n`, { mode: 0o755 });
const PATH0 = process.env.PATH; process.env.PATH = bin + ':' + PATH0;
test.after(() => { process.env.PATH = PATH0; fs.rmSync(tmp, { recursive: true, force: true }); });

const rt = require(path.join(tmp, 'lib', 'runtime.js'));
const claude = require(path.join(tmp, 'lib', 'claude.js'));
const says = sh => fs.writeFileSync(answer, sh + '\n');
const names = async () => (await rt.tmuxSessions()).map(s => s.name);

test('tmux that fails to answer once does not make every session disappear', async () => {
  says('echo "server too busy" >&2; exit 1');
  await assert.rejects(rt.tmuxSessions(), /did not answer/);
  says("printf 'claude-a\\t1\\t1\\t/tmp\\tnode\\t0\\t1\\nclaude-b\\t2\\t1\\t/tmp\\tnode\\t0\\t1\\n'");
  assert.deepStrictEqual(await names(), ['claude-a', 'claude-b']);
  says('echo "server too busy" >&2; exit 1');
  assert.deepStrictEqual(await names(), ['claude-a', 'claude-b']);
  says('kill -9 $$');
  assert.deepStrictEqual(await names(), ['claude-a', 'claude-b']);
});

test('tmux without a server really has no sessions', async () => {
  for (const line of ['no server running on /tmp/tmux-1000/default', 'error connecting to /tmp/tmux-1000/default (No such file or directory)', 'error connecting to /tmp/tmux-1000/default (Connection refused)']) {
    says("printf 'claude-a\\t1\\t1\\t/tmp\\tnode\\t0\\t1\\n'"); assert.deepStrictEqual(await names(), ['claude-a']);
    says(`echo "${line}" >&2; exit 1`); assert.deepStrictEqual(await names(), [], line);
  }
});

test('a session event of the last half second is on disk after a flush', () => {
  const file = path.join(tmp, 'state', 'claude-sessions.json');
  claude.onHook({ 'x-tmux-session': 'claude-gap', 'x-ts': String(Date.now()) }, { hook_event_name: 'Stop' });
  assert.ok(!fs.existsSync(file));
  claude.flush();
  assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8'))['claude-gap'].lastEvent, 'Stop');
});

const freePort = () => new Promise(ok => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const hook = (port, event) => new Promise(ok => execFile('bash', [path.join(root, 'bin', 'claude-hook.sh')], { env: { ...process.env, BEAST_DASH_PORT: String(port), TMUX_PANE: '%1' } }, ok).stdin.end(JSON.stringify({ hook_event_name: event })));

test('an event sent while the dashboard restarts arrives once it is back, exactly once', async t => {
  const port = await freePort(), got = [];
  const sent = hook(port, 'Stop');
  await new Promise(r => setTimeout(r, 700));
  const srv = http.createServer((req, res) => { got.push(req.headers); req.resume(); req.on('end', () => res.end('{}')); });
  await new Promise(ok => srv.listen(port, '127.0.0.1', ok));
  t.after(() => srv.close());
  await sent;
  assert.strictEqual(got.length, 1);
  assert.ok(Date.now() - +got[0]['x-ts'] >= 700, 'keeps the time it happened');
});

test('the end of a session does not wait for a dashboard that is down', async () => {
  const port = await freePort(), t0 = Date.now();
  await hook(port, 'SessionEnd');
  assert.ok(Date.now() - t0 < 900);
});
