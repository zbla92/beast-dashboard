const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const KILL = 'kill-' + 'server';
const unsafe = line => line.includes(KILL) && !/\btmux['"`]?[\s,[]+(.*[\s'"`])?-[SL]\b/.test(line.slice(0, line.indexOf(KILL)));
const starts = line => /spawn\(.*['"]server\.js['"]/.test(line) || /\b(node|\$NODE)"? server\.js.*>/.test(line);
const ownTmux = text => /['"]tmux['"]\), [`'"]#!/.test(text) || (/\bTMUX_TMPDIR[:=]/.test(text) && (!/\.\.\.process\.env/.test(text) || /delete env\[k\]/.test(text) && /'TMUX', 'TMUX_PANE'/.test(text)) && (!/^#!.*sh\n/.test(text) || /env -i|unset TMUX TMUX_PANE/.test(text)));
const files = ['test', 'bin', 'lib'].flatMap(dir => fs.readdirSync(path.join(ROOT, dir), { recursive: true }).map(f => path.join(dir, f))).concat('server.js')
  .filter(f => fs.statSync(path.join(ROOT, f), { throwIfNoEntry: false })?.isFile()).map(f => [f, fs.readFileSync(path.join(ROOT, f), 'utf8')]);

test('the check sees a kill without its own socket and passes one with it', () => {
  for (const line of [`tmux ${KILL}`, `TMUX_TMPDIR="$TMP" tmux ${KILL}`, `run('tmux', ['${KILL}'], { env })`, `tmux('${KILL}')`, `[ -S "$sock" ] && tmux ${KILL}`]) assert.ok(unsafe(line), line);
  for (const line of [`tmux -S "$sock" ${KILL}`, `tmux -L test ${KILL}`, `run('tmux', ['-S', sock, '${KILL}'])`]) assert.ok(!unsafe(line), line);
});

test('nothing kills a tmux server without naming its socket', () => {
  const found = files.flatMap(([f, text]) => text.split('\n').flatMap((line, i) => unsafe(line) ? [`${f}:${i + 1}`] : []));
  assert.deepStrictEqual(found, []);
});

test('the check sees a server started on the default tmux server', () => {
  const js = "proc = spawn('node', ['server.js'], { env });", clear = "for (const k of ['TMUX', 'TMUX_PANE']) delete env[k];";
  assert.ok(starts(js));
  assert.ok(starts('(cd "$TMP" && exec node server.js > "$TMP/server.log" 2>&1) &'));
  for (const text of [js, `const env = { ...process.env, TMUX_TMPDIR: run };\n${js}`, '#!/bin/sh\nTMUX_TMPDIR="$T" node server.js > log']) assert.ok(!ownTmux(text), text);
  for (const text of [`const env = { ...process.env, TMUX_TMPDIR: run };\n${clear}\n${js}`, "fs.writeFileSync(path.join(bin, 'tmux'), '#!/bin/sh\\nexit 0');", '#!/bin/sh\nunset TMUX TMUX_PANE\nTMUX_TMPDIR="$T" node server.js > log']) assert.ok(ownTmux(text), text);
});

test('every script and test that starts the server gives it its own tmux', () => {
  const found = files.filter(([f, text]) => f !== 'test/tmux-guard.test.js' && text.split('\n').some(starts));
  assert.ok(found.length >= 9, String(found.map(([f]) => f)));
  assert.deepStrictEqual(found.filter(([, text]) => !ownTmux(text)).map(([f]) => f), []);
});
