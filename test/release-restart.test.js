'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { freePort } = require('./helpers');

const ROOT = path.join(__dirname, '..');
const SKIP = new Set(['.git', '.claude', 'state', 'state-backups', 'node_modules', '.venv', 'target', 'worktrees']);

const decide = paths => execFileSync('bash', [path.join(ROOT, 'bin', 'release.sh'), 'restarts'], { input: paths.map(p => p + '\n').join(''), env: { ...process.env, HOME: os.tmpdir() }, encoding: 'utf8' }).trim();

test('a release of only web files, docs and tests leaves the server running', () => {
  for (const paths of [['public/app.js', 'public/f-cards.css', 'public/icons/a.svg', 'package.json'], ['docs/guide/whats-new.md', 'README.md', 'package.json'], ['test/x.test.js', 'test/fixtures/app-contract.json']]) {
    assert.strictEqual(decide(paths), 'no restart', paths.join(' '));
  }
});

test('anything the server has loaded, or a path nobody listed, restarts it', () => {
  for (const p of ['server.js', 'lib/util.js', 'bin/headless-runner.js', 'public/shared-chat.js', 'public/key-shapes.js', 'app-update.json', 'install.sh', 'mac/x.md', 'something-new', 'lib/package.json']) {
    assert.strictEqual(decide(['public/app.js', p, 'package.json']), 'restart', p);
  }
  assert.strictEqual(decide([]), 'restart');
});

test('it compares with the commit the running server started from, not with the last pull', t => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-live-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const commit = (at, file) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), String(at));
    const env = { ...process.env, GIT_AUTHOR_DATE: `${at} +0000`, GIT_COMMITTER_DATE: `${at} +0000` };
    for (const args of [['add', '.'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', file]]) execFileSync('git', args, { cwd: repo, env });
  };
  execFileSync('git', ['init', '-q', repo]);
  commit(1790000000, 'server.js');
  commit(1790000100, 'lib/a.js');
  commit(1790000200, 'public/app.js');
  const at = started => execFileSync('bash', [path.join(ROOT, 'bin', 'release.sh'), 'restarts', repo, String(started)], { env: { ...process.env, HOME: os.tmpdir() }, encoding: 'utf8' }).trim();
  assert.strictEqual(at(1790000150000), 'no restart');
  assert.strictEqual(at(1790000050000), 'restart');
  assert.strictEqual(at(1790000250000), 'restart');
  assert.strictEqual(at(''), 'restart');
  assert.strictEqual(at('undefined'), 'restart');
});

test('every file of public/ that the server requires restarts it', () => {
  const sources = ['server.js', ...fs.readdirSync(path.join(ROOT, 'lib'), { recursive: true }).filter(f => f.endsWith('.js')).map(f => path.join('lib', f))];
  const required = new Set(sources.flatMap(f => [...fs.readFileSync(path.join(ROOT, f), 'utf8').matchAll(/require\('(?:\.\.?\/)+(public\/[\w.-]+?)(?:\.js)?'\)/g)].map(m => m[1] + '.js')));
  assert.ok(required.size);
  for (const p of required) assert.strictEqual(decide([p]), 'restart', p);
});

test('a running server takes the new version from package.json, and new web files, without a restart', async t => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-version-')));
  const app = path.join(tmp, 'app'), home = path.join(tmp, 'home'), release = path.join(tmp, 'release.json');
  fs.cpSync(ROOT, app, { recursive: true, filter: src => !SKIP.has(path.basename(src)) || src === ROOT });
  const port = await freePort(), base = `http://127.0.0.1:${port}/api/`;
  for (const d of [path.join(home, 'dev'), path.join(app, 'state'), path.join(tmp, 'tmux')]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(app, 'state', 'settings.json'), JSON.stringify({ port, autoExpose: false, devRoot: path.join(home, 'dev'), seenVersion: '1.0.0', firstRun: { chat: false, phone: false } }));
  fs.writeFileSync(release, JSON.stringify({ tag_name: 'v999.0.0', body: 'New.' }));
  const env = { ...process.env, BD_TEST: '1', HOME: home, TMUX_TMPDIR: path.join(tmp, 'tmux'), BD_FAKE_RELEASE: release };
  for (const k of ['TMUX', 'TMUX_PANE']) delete env[k];
  let log = '';
  const proc = spawn('node', ['server.js'], { cwd: app, env, stdio: ['ignore', 'ignore', 'pipe'] });
  proc.stderr.on('data', d => { log += d; });
  t.after(async () => { if (proc.exitCode === null) await new Promise(r => { proc.once('exit', r); proc.kill('SIGKILL'); }); fs.rmSync(tmp, { recursive: true, force: true }); });
  const get = async (p, body) => (await fetch(base + p, body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  let update = null;
  for (let i = 0; i < 400 && !update; i++) {
    update = await get('state').then(s => s.host.update, () => null);
    if (!update) await new Promise(r => setTimeout(r, 25));
  }
  assert.ok(update, log.slice(-500));
  const before = (await get('state')).host.version, web = (await get('version')).v;

  const pkg = path.join(app, 'package.json');
  fs.writeFileSync(pkg, fs.readFileSync(pkg, 'utf8').replace(`"version": "${before}"`, '"version": "999.0.0"'));
  const host = (await get('state')).host;
  assert.deepStrictEqual([host.version, host.update], ['999.0.0', null]);
  assert.strictEqual((await get('diagnostics')).dashboard.version, '999.0.0');
  assert.strictEqual((await get('whats-new')).version, '999.0.0');
  assert.strictEqual((await get('whats-new/seen', {})).seen, '999.0.0');
  assert.strictEqual((await get('first-run/finish', {})).ok, true);
  assert.strictEqual((await get('whats-new')).seen, '999.0.0');
  assert.strictEqual((await get('version')).v, web);

  fs.appendFileSync(path.join(app, 'public', 'app.js'), '\nwindow.released = 999;\n');
  const next = (await get('version')).v;
  assert.notStrictEqual(next, web);
  assert.match(await (await fetch(`http://127.0.0.1:${port}/f-all.js?v=${next}`)).text(), /window\.released = 999;/);

  fs.rmSync(pkg);
  assert.strictEqual((await get('state')).host.version, '999.0.0');
  assert.strictEqual(execFileSync('node', ['-e', "console.log(require('./lib/headless').oldCodexRunner({ provider: 'codex', app: '1.2.3' }))"], { cwd: app, env, encoding: 'utf8' }).trim(), 'true');
});
