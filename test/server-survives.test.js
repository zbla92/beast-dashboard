const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const http = require('node:http');
const zlib = require('node:zlib');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const SKIP = new Set(['.git', '.claude', 'state', 'state-backups', 'node_modules', '.venv', 'target', 'worktrees']);
let tmp, proc, port, boot, log = '';

const freePort = () => new Promise(resolve => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: free } = s.address(); s.close(() => resolve(free)); }); });
const raw = (target, headers = {}) => new Promise((resolve, reject) => {
  const chunks = [];
  const sock = net.connect(port, '127.0.0.1', () => sock.write([`GET ${target} HTTP/1.1`, ...Object.entries({ host: `127.0.0.1:${port}`, connection: 'close', ...headers }).map(([k, v]) => `${k}: ${v}`), '', ''].join('\r\n')));
  sock.setTimeout(5000, () => sock.destroy(new Error('no answer')));
  sock.on('data', d => chunks.push(d)); sock.on('error', reject);
  sock.on('close', () => resolve(+(/^HTTP\/1\.1 (\d+)/.exec(Buffer.concat(chunks).toString()) || [])[1] || 0));
});
const until = async pred => { for (let i = 0; i < 200; i++) { if (pred()) return; await new Promise(r => setTimeout(r, 25)); } throw new Error('timeout; log: ' + log.slice(-500)); };

test.before(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-survives-')));
  const app = path.join(tmp, 'app'), home = path.join(tmp, 'home'), stray = path.join(tmp, 'stray.js');
  fs.cpSync(ROOT, app, { recursive: true, filter: src => !SKIP.has(path.basename(src)) || src === ROOT });
  port = await freePort();
  for (const d of [path.join(home, 'dev'), path.join(app, 'state'), path.join(tmp, 'tmux')]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(app, 'state', 'settings.json'), JSON.stringify({ port, autoExpose: false, devRoot: path.join(home, 'dev') }));
  fs.writeFileSync(stray, "process.on('SIGUSR2', () => { Promise.reject(new Error('stray promise')); setTimeout(() => { throw new Error('stray timer'); }, 0); });\n");
  const env = { ...process.env, BD_TEST: '1', HOME: home, TMUX_TMPDIR: path.join(tmp, 'tmux') };
  for (const k of ['TMUX', 'TMUX_PANE']) delete env[k];
  boot = () => spawn('node', ['-r', stray, 'server.js'], { cwd: app, env, stdio: ['ignore', 'ignore', 'pipe'] });
  proc = boot();
  proc.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 120; i++) { if (await raw('/api/version').then(c => c === 200, () => false)) break; await new Promise(r => setTimeout(r, 250)); }
});
test.after(async () => { if (proc && proc.exitCode === null) await new Promise(r => { proc.once('exit', r); proc.kill('SIGKILL'); }); fs.rmSync(tmp, { recursive: true, force: true }); });

for (const target of ['//', 'http://[', '//evil.example:99999/']) {
  test(`GET ${target} answers 400 and the server keeps running`, async () => {
    assert.strictEqual(await raw(target), 400);
    assert.strictEqual(await raw('/api/version'), 200);
    assert.strictEqual(proc.exitCode, null);
  });
}

test('an unknown Host is refused before the URL is looked at', async () => {
  assert.strictEqual(await raw('//', { host: 'evil.example' }), 403);
  assert.strictEqual(await raw('/api/version'), 200);
});

test('an error nobody caught is logged once and the server keeps running', async () => {
  proc.kill('SIGUSR2');
  await until(() => log.includes('stray promise') && log.includes('stray timer'));
  proc.kill('SIGUSR2');
  assert.strictEqual(await raw('/api/version'), 200);
  assert.strictEqual(proc.exitCode, null);
  assert.strictEqual(log.split('uncaught exception, still running').length, 2);
});

test('gzip event streams closed in the middle of a write leave the server and a later stream working', async () => {
  const open = () => new Promise((resolve, reject) => { http.get({ host: '127.0.0.1', port, path: '/api/events', agent: false, headers: { 'accept-encoding': 'gzip' } }, resolve).on('error', reject); });
  for (let i = 0; i < 20; i++) (await open()).destroy();
  const res = await open();
  assert.strictEqual(res.headers['content-encoding'], 'gzip');
  let text = '';
  res.pipe(zlib.createGunzip()).on('error', () => {}).on('data', d => { text += d; });
  await until(() => text.includes('event: state\n') && text.includes('event: history\n'));
  res.destroy();
  assert.strictEqual(await raw('/api/version'), 200);
  assert.ok(!log.includes('gzip failed'), log);
});

test('a server whose port is taken exits with an error', async t => {
  const second = boot();
  t.after(() => second.kill('SIGKILL'));
  assert.strictEqual(await new Promise(resolve => second.on('exit', resolve)), 1);
  assert.strictEqual(await raw('/api/version'), 200);
});
