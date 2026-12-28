'use strict';
// "Shut down" button: power the machine off from the dashboard. Nothing turns it back on from the network: someone
// presses the power key (a laptop: you, when you open it). Runs only when the user presses the button
// (settings.shutdownButton, off by default).
// Linux: when logind lets this user power off without a password (a desktop login, or a polkit rule: CanPowerOff =
// "yes"), a transient user timer runs `systemctl poweroff` a few seconds later, so the HTTP answer goes out first.
// Otherwise the same timer through sudo, with the sudoers line of the Sleep button (systemd-run).
// If the dashboard is still alive well after that, the shutdown did not happen: failure() reads why from the unit.
const { run } = require('./util');

const DELAY = 4;          // seconds between the answer and the poweroff
const CHECK_AFTER = 25;   // seconds after the poweroff time: still running → it failed

async function powerOff(exec = run, now = Date.now()) {
  if (process.platform === 'darwin') return require('./mac/power').powerOff(DELAY);
  const unit = 'beast-poweroff-' + Math.floor(now / 1000);
  const args = ['--on-active=' + DELAY, '--timer-property=AccuracySec=100ms', '--unit=' + unit, '--description=Beast Code: shut down', 'systemctl', 'poweroff'];
  const can = await exec('busctl', ['call', 'org.freedesktop.login1', '/org/freedesktop/login1', 'org.freedesktop.login1.Manager', 'CanPowerOff'], { timeout: 5000 });
  const user = can.ok && /"yes"/.test(can.stdout);
  const r = user ? await exec('systemd-run', ['--user', ...args], { timeout: 8000 }) : await exec('sudo', ['-n', 'systemd-run', ...args], { timeout: 8000 });
  if (!r.ok) {
    const why = (r.stderr || '').trim().split('\n').pop();
    return { ok: false, error: user ? 'systemd-run failed: ' + (why || 'no reason given')
      : `logind wants a password for poweroff (CanPowerOff: ${(can.stdout.match(/"(\w[\w-]*)"/) || [])[1] || 'unknown'}) and sudo failed: ${why || 'no sudo?'} — add to sudoers: ${process.env.USER || 'youruser'} ALL=(root) NOPASSWD: /usr/bin/systemd-run` };
  }
  return { ok: true, at: now + DELAY * 1000, delay: DELAY, unit, user };
}

// Called CHECK_AFTER seconds past the poweroff time by a dashboard that is, evidently, still running.
async function failure(p, exec = run) {
  if (process.platform === 'darwin') return 'the Mac is still on — is the sudoers line for /sbin/shutdown there?';
  const sc = p.user ? ['--user'] : [];
  const log = await exec('journalctl', [...sc, '-u', p.unit + '.service', '-n', '5', '-o', 'cat', '--no-pager'], { timeout: 5000 });
  const line = (log.stdout || '').split('\n').map(l => l.trim()).filter(l => l && !/^(Started|Finished|Stopped) |: Deactivated successfully|: Main process exited|: Failed with result/.test(l)).pop();
  return line || 'the machine is still on (no reason in the log of ' + p.unit + ')';
}

module.exports = { powerOff, failure, DELAY, CHECK_AFTER };
