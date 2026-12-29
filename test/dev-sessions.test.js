'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-dev-sessions-')));
process.env.BD_TEST = '1';
process.env.BD_PROBE = 'node';
const app = path.join(tmp, 'app'), bin = path.join(tmp, 'bin'), log = path.join(tmp, 'tmux.log'), alive = path.join(tmp, 'alive'), shop = path.join(tmp, 'dev', 'shop');
for (const d of [bin, shop, path.join(app, 'state')]) fs.mkdirSync(d, { recursive: true });
fs.cpSync(path.join(__dirname, '..', 'lib'), path.join(app, 'lib'), { recursive: true });
fs.writeFileSync(path.join(bin, 'tmux'), `#!/bin/sh
echo "$@" >> '${log}'
case "$1" in
  has-session) [ -e '${alive}' ] ;;
  list-panes) case "$2" in -a) printf 'bd_shop__web\\t999999999\\t1700000000\\t${shop}\\tnode\\t0\\t1700000100\\n' ;; esac ;;
  send-keys) rm -f '${alive}' ;;
esac
`, { mode: 0o755 });
for (const c of ['docker', 'ss']) fs.writeFileSync(path.join(bin, c), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
process.env.PATH = bin + path.delimiter + process.env.PATH;
const runs = path.join(app, 'state', 'runs.json');
const old = JSON.stringify({
  bd_shop__web: { project: 'shop', name: 'web', cmd: 'npm run dev', startedAt: 1700000000000, endedAt: null, exitCode: null },
  bd_shop__gone: { project: 'shop', name: 'gone', cmd: 'npm start', startedAt: 1700000000000, endedAt: null, exitCode: null },
});
fs.writeFileSync(runs, old);
const actions = require(path.join(app, 'lib', 'actions')), rt = require(path.join(app, 'lib', 'runtime'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('a dev server session from an older version still shows under its project, next to its old records', async () => {
  const snap = await rt.snapshot([{ id: 'shop', path: shop }]);
  assert.deepStrictEqual(snap.sessions.map(s => [s.name, s.managed, s.project, s.label, s.startedAt]), [['bd_shop__web', true, 'shop', 'web', 1700000000000]]);
  assert.strictEqual(fs.readFileSync(runs, 'utf8'), old);
});

test('a dev server session from an older version still stops with Ctrl+C', async () => {
  fs.writeFileSync(alive, '');
  assert.deepStrictEqual(await actions.stop('bd_shop__web'), { ok: true });
  assert.match(fs.readFileSync(log, 'utf8'), /send-keys -t bd_shop__web C-c/);
});
