'use strict';
// lib/poweroff.js with a fake runner: which command it would run, never the real thing.
const test = require('node:test');
const assert = require('node:assert');
const { powerOff, failure, DELAY } = require('../lib/poweroff');

const linux = { skip: process.platform === 'darwin' ? 'the macOS branch uses sudo shutdown' : false };
const NOW = 1765650000000;
// answers: { busctl, 'systemd-run', sudo, journalctl } → { ok, stdout, stderr }; records every call
function fake(answers) {
  const calls = [];
  const exec = async (cmd, args) => { calls.push([cmd, ...args]); return { ok: false, stdout: '', stderr: '', ...(answers[cmd] || {}) }; };
  return { exec, calls };
}

test('logind says yes: a user timer runs systemctl poweroff a few seconds later', linux, async () => {
  const f = fake({ busctl: { ok: true, stdout: 's "yes"\n' }, 'systemd-run': { ok: true } });
  const r = await powerOff(f.exec, NOW);
  assert.deepStrictEqual(r, { ok: true, at: NOW + DELAY * 1000, delay: DELAY, unit: 'beast-poweroff-' + NOW / 1000, user: true });
  assert.strictEqual(f.calls.length, 2);
  assert.deepStrictEqual(f.calls[1], ['systemd-run', '--user', '--on-active=' + DELAY, '--timer-property=AccuracySec=100ms', '--unit=beast-poweroff-' + NOW / 1000, '--description=Beast Code: shut down', 'systemctl', 'poweroff']);
});

test('logind wants a password: the same timer through sudo -n', linux, async () => {
  const f = fake({ busctl: { ok: true, stdout: 's "challenge"\n' }, sudo: { ok: true } });
  const r = await powerOff(f.exec, NOW);
  assert.strictEqual(r.ok, true); assert.strictEqual(r.user, false);
  assert.deepStrictEqual(f.calls[1].slice(0, 4), ['sudo', '-n', 'systemd-run', '--on-active=' + DELAY]);
  assert.deepStrictEqual(f.calls[1].slice(-2), ['systemctl', 'poweroff']);
  assert.ok(!f.calls.some(c => c[0] === 'systemd-run'), 'never the user timer when logind did not say yes');
});

test('no busctl (no systemd): tries sudo, and its failure names CanPowerOff and the sudoers line', linux, async () => {
  const f = fake({ busctl: { ok: false, stderr: 'spawn busctl ENOENT' }, sudo: { ok: false, stderr: 'sudo: a password is required\n' } });
  const r = await powerOff(f.exec, NOW);
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /CanPowerOff: unknown/);
  assert.match(r.error, /a password is required/);
  assert.match(r.error, /NOPASSWD: \/usr\/bin\/systemd-run/);
});

test('logind says no and sudo is refused: not ok, nothing scheduled', linux, async () => {
  const f = fake({ busctl: { ok: true, stdout: 's "no"\n' }, sudo: { ok: false, stderr: '' } });
  const r = await powerOff(f.exec, NOW);
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /CanPowerOff: no/);
});

test('logind says yes but systemd-run fails: its last stderr line', linux, async () => {
  const f = fake({ busctl: { ok: true, stdout: 's "yes"' }, 'systemd-run': { ok: false, stderr: 'warning\nFailed to connect to bus: No medium found\n' } });
  const r = await powerOff(f.exec, NOW);
  assert.deepStrictEqual(r, { ok: false, error: 'systemd-run failed: Failed to connect to bus: No medium found' });
});

test('failure: the reason from the unit log, without systemd\'s own lines', linux, async () => {
  const f = fake({ journalctl: { ok: true, stdout: 'Started Beast Code: shut down.\nCall to PowerOff failed: Access denied\nbeast-poweroff-1.service: Main process exited, code=exited, status=1/FAILURE\nbeast-poweroff-1.service: Failed with result \'exit-code\'.\n' } });
  assert.strictEqual(await failure({ unit: 'beast-poweroff-1', user: true }, f.exec), 'Call to PowerOff failed: Access denied');
  assert.deepStrictEqual(f.calls[0].slice(0, 3), ['journalctl', '--user', '-u']);
  await failure({ unit: 'beast-poweroff-1', user: false }, f.exec);
  assert.deepStrictEqual(f.calls[1].slice(0, 3), ['journalctl', '-u', 'beast-poweroff-1.service'], 'a system unit: the system journal');
});

test('failure: an empty or unreadable log still says the machine is on', linux, async () => {
  const f = fake({ journalctl: { ok: false, stdout: '' } });
  assert.match(await failure({ unit: 'beast-poweroff-9', user: false }, f.exec), /still on .*beast-poweroff-9/);
});
