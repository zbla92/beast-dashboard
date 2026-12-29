'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { sshArgs, unreachable, start } = require('./macsync');
const { checkMac } = require('./settings');

// The first connection has to accept the host key of the Mac: bd-mac runs ssh in BatchMode, which cannot ask. A changed key is still refused.
const FIRST = ['-o', 'StrictHostKeyChecking=accept-new'];
// Without the developer tools git and xcodebuild open an install window on the Mac, so xcode-select is asked first.
const LOOK = `export LC_ALL=C PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
echo "bd:os=$(uname -s)"
echo "bd:user=$(id -un)"
echo "bd:name=$(scutil --get ComputerName 2>/dev/null)"
if [ "$(uname -s)" = Darwin ]; then
  echo "bd:console=$(stat -f %Su /dev/console 2>/dev/null)"
  if xcode-select -p >/dev/null 2>&1; then
    echo "bd:git=$(git --version 2>/dev/null)"
    echo "bd:xcode=$(xcodebuild -version 2>/dev/null | head -1)"
    xcodebuild -license check >/dev/null 2>&1; echo "bd:license=$?"
  fi
fi
echo "bd:end=1"`;
const UNACCEPTED = '69', LOOK_MS = 60000;

const quote = s => `'${s.replace(/'/g, `'\\''`)}'`;
const valuesOf = out => Object.fromEntries([...out.toString('utf8').matchAll(/^bd:(\w+)=(.*)$/gm)].map(m => [m[1], m[2].trim()]));
const refusal = (state, error, more) => ({ ok: false, state, error, ...more });

function checksOf(v) {
  const accept = 'Accept the Xcode license, run on the Mac: sudo xcodebuild -license accept', closed = v.license === UNACCEPTED;
  const xcode = closed ? accept : !v.xcode ? 'Install Xcode from the App Store, open it once, then run on the Mac: sudo xcode-select -s /Applications/Xcode.app' : null;
  return [
    { id: 'ssh', ok: true, label: 'Connection', text: `signed in as ${v.user}` },
    { id: 'git', ok: !!v.git, label: 'git', text: v.git ? v.git.replace(/^git version /, '') : closed ? accept : 'Install the developer tools, run on the Mac: xcode-select --install' },
    { id: 'xcode', ok: !xcode, label: 'Xcode', text: xcode || v.xcode },
    { id: 'gui', ok: v.console === v.user, label: 'Screen', text: v.console === v.user ? 'someone is logged in, so signing works' : `Log in as ${v.user} on the screen of the Mac. Builds work without it, signing and upload do not` },
  ];
}

function askPrompt({ host, macs }) {
  return [
    `${host ? `Check the Mac that is connected to this machine (${host}) and repair what does not work` : 'Connect my Mac to this machine'}, so that every chat here can build, test and sign on it. Do it yourself and ask me only for what you cannot do from here. I do not want to look up or type an address or a user name.`,
    '',
    'Write to me in short, plain sentences, in the language I use with you. Start with one or two sentences on what you are going to do.',
    '',
    ...(macs.length ? ['Macs on my Tailscale network:', ...macs.map(m => `- ${m.name} (${m.ip}), ${m.online ? 'online' : 'offline'}`)] : ['Tailscale shows no Mac. Look in ~/.ssh/config, ~/.ssh/known_hosts and on the local network (avahi-browse -rt _ssh._tcp).']),
    '',
    '1. Pick the Mac. Ask me which one only if several fit.',
    '2. Find the user name on it: ~/.ssh/config first, then my user name on this machine as a first guess. Do not try a list of names.',
    '3. Run `bd-mac connect <user@host>`. It signs in, checks the Mac and connects it. This is the only way to connect it: do not edit the settings of the dashboard.',
    '4. If the Mac does not let you in, the command prints one line. Give it to me in a code block, to paste in Terminal on the Mac. It lets this machine in and copies my user name there, so I only have to paste that back here. Then connect again with that name.',
    '5. If the Mac does not answer, it is asleep or Remote Login is off. Tell me to wake it and to turn on System Settings → General → Sharing → Remote Login, and wait for my answer.',
    '6. When it is connected, look at its sleep settings: `bd-mac run --no-sync -- pmset -g custom`. A Mac that falls asleep on power does not answer while I am away. The fix is System Settings → Battery → Options → Prevent automatic sleeping on power adapter when the display is off.',
    '',
    'Change nothing else on the Mac and install nothing there unless I say yes.',
    '',
    'At the end say in the first line whether everything is set up or not. Then give a short list: connection, git, Xcode, logged-in user (needed for signing), sleep. For each one say whether it is ready, and if not, the exact thing I have to do. After I did it, run `bd-mac connect` again and tell me the new result.',
  ].join('\n');
}

function createMacSetup(o) {
  const available = (o.platform || process.platform) !== 'darwin';
  const granted = new Set();
  let busy = false, round = 0;

  const info = () => ({ available, host: (o.settings.get().mac || {}).host || '' });

  async function confOf(mac, key) {
    const conf = await start('ssh', ['-G', mac.host]);
    return [...conf.out.toString('utf8').matchAll(/^(\w+) (.+)$/gm)].filter(m => m[1] === key).map(m => m[2]);
  }

  async function publicKey(mac) {
    const files = (await confOf(mac, 'identityfile')).map(f => f.replace(/^~(?=\/)/, os.homedir()));
    for (const f of files) {
      const r = await start('ssh-keygen', ['-y', '-P', '', '-f', f]);
      if (r.ok) return keyLine(r.out);
    }
    const file = files.find(f => f.endsWith('/id_ed25519'));
    if (!file || files.some(f => fs.existsSync(f) || fs.existsSync(f + '.pub'))) return null;
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const made = await start('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'beast-dash', '-f', file]);
    return made.ok ? keyLine((await start('ssh-keygen', ['-y', '-P', '', '-f', file])).out) : null;
  }
  const keyLine = out => out.toString('utf8').trim().split(' ').slice(0, 2).join(' ') + ' beast-dash';

  async function changed(mac) {
    const [[alias], [name = mac.host.split('@').pop()], [port = '22']] = [await confOf(mac, 'hostkeyalias'), await confOf(mac, 'hostname'), await confOf(mac, 'port')];
    return refusal('changed', `The Mac shows another identity than before. If you reinstalled it, run on this machine: ssh-keygen -R ${quote(alias || (port === '22' ? name : `[${name}]:${port}`))}`);
  }

  async function refused(mac) {
    const key = await publicKey(mac);
    if (!key) return refusal('key', 'The Mac did not let this machine in, and a chat cannot use the ssh key here: it has a passphrase or its private half is not on this machine. Name a key without a passphrase for this Mac in ~/.ssh/config.');
    return refusal('key', 'The Mac answers, but it does not know this machine yet.', { command: `mkdir -p ~/.ssh && chmod 700 ~/.ssh && printf '\\n%s\\n' ${quote(key)} >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys` });
  }

  async function look(host) {
    const mac = { ...o.settings.get().mac, host };
    const bad = checkMac({ mac });
    if (!host || bad) return refusal('host', 'Write it as user@host, without spaces.');
    const r = await start('ssh', [...FIRST, ...sshArgs(mac), '/bin/sh'], { input: `${LOOK}\n`, timeout: o.lookMs || LOOK_MS });
    const v = valuesOf(r.out);
    if (!v.end && r.code === null) return refusal('slow', 'The Mac took too long to answer. Look at its screen: it may be waiting for you, or approve this machine in Tailscale.');
    if (!v.os) {
      if (/identification has changed|host key verification failed/i.test(r.err)) return changed(mac);
      if (/permission denied/i.test(r.err)) return refused(mac);
      const why = unreachable(r.err, r.code);
      return refusal('offline', 'The Mac does not answer. Is it awake, is Remote Login on, and is it on the same network or tailnet?', { detail: why ? why.error : r.err.split('\n').pop() });
    }
    if (v.os !== 'Darwin') return refusal('other', `That machine runs ${v.os}, not macOS.`);
    const checks = checksOf(v);
    return { ok: checks.find(c => c.id === 'git').ok, state: 'answers', name: v.name || host, checks };
  }

  async function connect(host) {
    if (!available) return refusal('here', 'This dashboard already runs on a Mac.');
    if (busy) return refusal('busy', 'A test is already running, try again in a moment.');
    busy = true;
    const mine = ++round;
    try {
      const r = await look(typeof host === 'string' ? host.trim() : '');
      if (mine !== round) return refusal('stopped', 'The Mac was disconnected while the test was running.');
      if (r.ok) o.save({ ...o.settings.get().mac, host: host.trim() });
      return r;
    } finally { busy = false; }
  }

  function disconnect() {
    round++;
    o.save({ ...o.settings.get().mac, host: '' });
    return { ok: true };
  }

  async function ask(account) {
    if (!available) return refusal('here', 'This dashboard already runs on a Mac.');
    const macs = (await o.peers()).filter(p => p.os === 'macOS');
    const prompt = askPrompt({ host: info().host, macs });
    const r = await o.startChat(account, prompt);
    if (r.ok) granted.add(r.name);
    return { ...r, prompt };
  }

  return { info, connect, disconnect, ask, mayConnect: session => granted.has(session) };
}

module.exports = { createMacSetup };
