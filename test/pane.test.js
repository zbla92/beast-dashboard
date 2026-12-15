const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-pane-')));
process.env.BD_TEST = '1';
process.env.BD_MIRROR = tmp;
process.env.XDG_RUNTIME_DIR = tmp;
const bin = path.join(tmp, 'bin'), log = path.join(tmp, 'tmux.log');
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'tmux'), `#!/bin/sh
echo "$@" >> '${log}'
case "$1" in
  has-session) [ "$3" = "=bd_known" ] ;;
  capture-pane) printf 'line one\\nline two\\n\\n\\n' ;;
esac
`, { mode: 0o755 });
process.env.PATH = bin + path.delimiter + process.env.PATH;
const actions = require('../lib/actions');

test('paneText refuses a name with anything outside letters, digits, dot, dash and underscore before touching tmux', async () => {
  for (const name of ['', 'a b', '../x', 'a;b', 'a$(id)', '=x', 'a:b']) assert.strictEqual(await actions.paneText(name), null, JSON.stringify(name));
  assert.strictEqual(fs.existsSync(log), false);
});

test('paneText returns null for a session that does not exist', async () => {
  assert.strictEqual(await actions.paneText('bd_missing'), null);
});

test('paneText captures the joined scrollback of an exact session name and trims trailing blank lines', async () => {
  assert.strictEqual(await actions.paneText('bd_known'), 'line one\nline two');
  assert.ok(fs.readFileSync(log, 'utf8').split('\n').includes('capture-pane -p -J -S -500 -t =bd_known:'));
});
