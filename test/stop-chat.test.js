const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-stop-chat-')));
process.env.BD_TEST = '1';
process.env.BD_MIRROR = tmp;
process.env.XDG_RUNTIME_DIR = tmp;
const bin = path.join(tmp, 'bin'), log = path.join(tmp, 'tmux.log'), pane = path.join(tmp, 'pane'), alive = path.join(tmp, 'alive');
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'tmux'), `#!/bin/sh
echo "$@" >> '${log}'
case "$1" in
  has-session) [ -e '${alive}' ] ;;
  list-panes) cat '${pane}' ;;
  kill-session) rm -f '${alive}' ;;
esac
`, { mode: 0o755 });
process.env.PATH = bin + path.delimiter + process.env.PATH;
const actions = require('../lib/actions');

for (const runner of ['headless-runner.js', 'codex-runner.js', 'api-runner.js']) {
  test(`stopping a chat run by ${runner} ends the runner itself, without Ctrl+C or a forced kill`, async () => {
    fs.writeFileSync(log, '');
    fs.writeFileSync(alive, '');
    const child = spawn('sleep', ['60'], { stdio: 'ignore' });
    const ended = new Promise(resolve => child.on('exit', (code, signal) => { fs.rmSync(alive, { force: true }); resolve(signal); }));
    fs.writeFileSync(pane, `${child.pid} node /opt/beast-dash/bin/${runner} --name claude-x\n`);
    try {
      assert.deepStrictEqual(await actions.stop('claude-x'), { ok: true });
      assert.strictEqual(await ended, 'SIGTERM');
      assert.doesNotMatch(fs.readFileSync(log, 'utf8'), /send-keys|kill-session/);
    } finally { child.kill('SIGKILL'); await ended; }
  });
}
