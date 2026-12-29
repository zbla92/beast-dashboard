const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const KILL = 'kill-' + 'server';
const unsafe = line => line.includes(KILL) && !/\btmux['"`]?[\s,[]+(.*[\s'"`])?-[SL]\b/.test(line.slice(0, line.indexOf(KILL)));

test('the check sees a kill without its own socket and passes one with it', () => {
  for (const line of [`tmux ${KILL}`, `TMUX_TMPDIR="$TMP" tmux ${KILL}`, `run('tmux', ['${KILL}'], { env })`, `tmux('${KILL}')`, `[ -S "$sock" ] && tmux ${KILL}`]) assert.ok(unsafe(line), line);
  for (const line of [`tmux -S "$sock" ${KILL}`, `tmux -L test ${KILL}`, `run('tmux', ['-S', sock, '${KILL}'])`]) assert.ok(!unsafe(line), line);
});

test('nothing kills a tmux server without naming its socket', () => {
  const files = ['test', 'bin', 'lib'].flatMap(dir => fs.readdirSync(path.join(ROOT, dir), { recursive: true }).map(f => path.join(dir, f))).concat('server.js');
  const found = files.filter(f => fs.statSync(path.join(ROOT, f), { throwIfNoEntry: false })?.isFile())
    .flatMap(f => fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').flatMap((line, i) => unsafe(line) ? [`${f}:${i + 1}`] : []));
  assert.deepStrictEqual(found, []);
});
