#!/usr/bin/env node
// Usage: called by run.sh as `node cases.js <image>`; ONLY=<case,case> limits the run.
'use strict';
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const image = process.argv[2];
const { BDCLEAN_RUN: RUN, BDCLEAN_SRC: SRC, BDCLEAN_LOGS: LOGS } = process.env;
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
const OUT = path.join(LOGS, image);
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const ONE_LINER = 'export BD_REPO_URL=/srv/repo.git; curl -fsSL file:///srv/install | bash';
const SUDO = [/\[sudo\] password for [^:]+: /, 'tester'];
const USUAL = [
  SUDO,
  [/Install what is missing\? \[y\/N\] /, 'y'],
  [/Paste code here if prompted > /, 'fake-code'],
  [/agent rules \([^)]*\) (?:to|in) \S+\? \[y\/N\] /, 'n'],
  [/Link [^\n]*\? \[y\/N\] /, 'n'],
  [/Update now\? \[Y\/n\] /, 'y'],
];
const PLAIN = [
  [/computer you sit at\? \([^)]*\) \[\w+\] /, 'own'],
  [/reach the dashboard\? \[[yYnN/]+\] /, 'n'],
  [/one by one\? \([^)]*\) \[\w+\] /, 'minimal'],
  [/Where is your code\? \[[^\]]*\] /, ''],
  [/Add the agent rules to your CLAUDE\.md\? \[[yYnN/]+\] /, 'n'],
  [/Set up voice input on this machine\?[^\n]*\[[yYnN/]+\] /, 'n'],
  [/Build the faster process list and search\?[^\n]*\[[yYnN/]+\] /, 'n'],
  [/Set up HTTPS on your tailnet[^\n]*\[[yYnN/]+\] /, 'n'],
  [/Install now\? \[Y\/n\] /, 'y'],
  [/Answer the questions here instead\? \[Y\/n\] /, 'y'],
];

let box = '', caseName = '', failed = false;
const results = [];
const plainText = s => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, '');
const log = text => fs.appendFileSync(path.join(OUT, `${caseName}.log`), text);

function docker(args, input) {
  const r = spawnSync('docker', args, { encoding: 'utf8', input, timeout: 600000 });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}
function root(script) {
  const r = docker(['exec', box, 'bash', '-c', script]);
  log(`\n# root: ${script}\n${r.out}[${r.code}]\n`);
  return { code: r.code, out: r.out.trim() };
}

function login(command, { user = 'tester', rules = [], tty = true, limit = 420000 } = {}) {
  const args = ['exec', '-i', box, 'ssh', tty ? '-tt' : '-T', '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR', '-i', '/root/key', `${user}@localhost`, command];
  log(`\n# ssh ${user}${tty ? '' : ' (no terminal)'}: ${command}\n`);
  return new Promise(resolve => {
    const child = spawn('docker', args);
    const started = Date.now();
    let out = '', from = 0, late = false;
    const timer = setTimeout(() => { late = true; child.kill('SIGKILL'); }, limit);
    const read = data => {
      log(plainText(String(data)));
      out += plainText(String(data));
      for (;;) {
        const rest = out.slice(from);
        const hit = rules.map(([re, reply]) => ({ m: rest.match(re), reply })).filter(h => h.m).sort((a, b) => a.m.index - b.m.index)[0];
        if (!hit) return;
        from += hit.m.index + hit.m[0].length;
        const reply = typeof hit.reply === 'function' ? hit.reply() : hit.reply;
        log(`<<${reply}>>`);
        child.stdin.write(reply + '\n');
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.stdin.on('error', () => {});
    child.on('close', code => {
      clearTimeout(timer);
      log(`\n[exit ${code}${late ? ', no end in time' : ''}]\n`);
      resolve({ code, out, seconds: Math.round((Date.now() - started) / 1000), tail: out.trim().split('\n').slice(-3).join(' | ') });
    });
  });
}
const user = command => login(command, { tty: false }).then(r => ({ ...r, out: r.out.trim() }));

function check(name, ok, detail = '') {
  const line = `${image.padEnd(10)} ${ok ? 'PASS' : 'FAIL'}    ${caseName}: ${name}${ok || !detail ? '' : ` -> ${detail.replace(/\s+/g, ' ').slice(0, 400)}`}`;
  if (!ok) failed = true;
  results.push(line);
  fs.appendFileSync(path.join(OUT, 'results'), line + '\n');
  console.log(line);
}
const exits = (name, r, code) => check(name, r.code === code, `exit ${r.code}, wanted ${code}: ${r.tail}`);
const note = text => { fs.appendFileSync(path.join(OUT, 'notes'), `${caseName}: ${text}\n`); console.log(`${image.padEnd(10)} note    ${caseName}: ${text}`); };

function start(extra = []) {
  box = `bdclean-${RUN}-${image}-${caseName}`;
  const r = docker(['run', '-d', '--name', box, '--hostname', 'box', '--cgroupns=private', '--security-opt', 'writable-cgroups=true',
    '--tmpfs', '/run', '--tmpfs', '/run/lock', '--tmpfs', '/tmp:exec', '--memory', '2g', '--cpus', '2', '--pids-limit', '2000', '-e', 'container=docker', ...extra, `bdclean-${image}`]);
  if (r.code !== 0) throw new Error(`the container did not start: ${r.out}`);
  ready();
  docker(['cp', path.join(SRC, 'install'), `${box}:/srv/install`]);
  docker(['cp', path.join(SRC, 'repo.git'), `${box}:/srv/repo.git`]);
  root('chown -R tester:tester /srv/repo.git && chmod 644 /srv/install');
}
function ready() {
  const r = root('for i in $(seq 120); do s=$(systemctl is-system-running 2>/dev/null); case $s in running|degraded) [ ! -e /run/nologin ] && exit 0 ;; esac; sleep 0.5; done; systemctl --failed; exit 1');
  if (r.code !== 0) throw new Error(`systemd did not come up: ${r.out}`);
}
function fakeClaude({ signedIn = false, chat = 'apply', answers = ['where=server', 'tailscale=no', 'config=recommended'] } = {}) {
  docker(['cp', path.join(__dirname, 'claude'), `${box}:/srv/claude`]);
  root('install -d -o tester -g tester /home/tester/.local /home/tester/.local/bin /home/tester/.fake-claude && install -m 755 -o tester -g tester /srv/claude /home/tester/.local/bin/claude');
  root(`cd /home/tester/.fake-claude && printf '%s\\n' ${answers.join(' ')} > answers && echo ${chat} > chat ${signedIn ? '&& : > signed-in' : ''} && chown -R tester:tester .`);
}

const untouched = () => root('cd /home/tester; ls -d beast-dash .local/share/beast-dash .config/systemd/user/beast-dash.service .beast-dash.* 2>/dev/null; command -v git tmux node; loginctl show-user tester -p Linger --value 2>/dev/null | grep -x yes').out;
const dashboard = () => root('for i in $(seq 60); do curl -sf -m 5 http://localhost:8787/api/state && exit 0; sleep 1; done; exit 1');
const active = async () => (await user('systemctl --user is-active beast-dash')).out;

const CASES = {
  async preflight() {
    start();
    note(`already on the bare image: ${root('for c in git tmux node python3 tar; do command -v $c >/dev/null && echo -n "$c "; done; true').out || 'none of git tmux node python3 tar'}`);
    exits('no terminal exits 2', await login(ONE_LINER, { tty: false }), 2);
    exits('root over SSH exits 3', await login(ONE_LINER, { user: 'root' }), 3);
    for (const command of ['su - tester', 'su tester', 'sudo -iu tester']) {
      const r = await login(command, { user: 'root', rules: [[/(?:tester@box:[^\n$]*|\[tester@box [^\n\]]*\])\$ /, `${ONE_LINER}; exit $?`], [/Install what is missing\? \[y\/N\] /, 'n']], limit: 90000 });
      exits(`typed after "${command}" from root: exit 3`, r, 3);
    }
    exits('su -c, which drops the terminal: exit 2', await login(`su - tester -c '${ONE_LINER}'`, { user: 'root' }), 2);
    const no = await login(ONE_LINER, { rules: [[/Install what is missing\? \[y\/N\] /, 'n']] });
    exits('"no" to the installs exits 5', no, 5);
    for (const want of ['sudo loginctl enable-linger tester', 'curl -fsSL https://claude.ai/install.sh | bash', 'Run the commands above yourself']) check(`"no" prints: ${want}`, no.out.includes(want), no.tail);
    const left = untouched();
    check('nothing was changed by any of these', !left, left);
  },

  async install() {
    start();
    fakeClaude();
    const r = await login(ONE_LINER, { rules: USUAL });
    exits('bare machine: the one-liner ends with 0', r, 0);
    note(`bare install took ${r.seconds} s`);
    check('the welcome chat ran', r.out.includes('FAKE CHAT'), r.tail);
    check('the closing report was printed', /Your dashboard\n[\s\S]*Still missing\n/.test(r.out), r.tail);
    check('the report gives a tunnel line for a server without Tailscale', r.out.includes('ssh -L 8787:localhost:8787 tester@'), r.tail);
    check('the service is active', await active() === 'active', root('journalctl --no-pager -n 30 | grep -i beast').out);
    const api = dashboard();
    check('curl localhost:8787/api/state answers', api.code === 0, api.out);
    let state = null;
    try { state = JSON.parse(api.out); } catch {}
    check('the first-run card is pending', !!state?.host?.firstRun, JSON.stringify(state?.host?.firstRun));
    check('linger is on', root('loginctl show-user tester -p Linger --value').out === 'yes');
    const listen = root("ss -ltnH | awk '{print $4}' | grep ':8787$'").out;
    check('port 8787 listens on localhost only', listen === '127.0.0.1:8787', listen);
    note(`node: ${root('grep ^ExecStart /home/tester/.config/systemd/user/beast-dash.service; $(sed -n "s/^ExecStart=\\(\\S*\\) .*/\\1/p" /home/tester/.config/systemd/user/beast-dash.service) -v').out.replace(/\n/g, ' ')}`);
    const where = await login('bash -lic "command -v claude; command -v node || echo node-not-on-PATH"');
    note(`new login finds: ${where.out.trim().replace(/\n/g, ' ')}`);

    root('cd /tmp && su tester -c "git -c user.name=t -c user.email=t@localhost --git-dir=/srv/repo.git commit-tree main^{tree} -p main -m newer > new && git --git-dir=/srv/repo.git update-ref refs/heads/main \\$(cat new)"');
    const second = await login(ONE_LINER, { rules: USUAL });
    check('the second run offers the update, not the welcome', second.out.includes('already installed') && second.out.includes('Update now?') && !second.out.includes('FAKE CHAT'), second.tail);
    exits('the update through the one-liner ends with 0', second, 0);
    check('the update pulled the newer commit', root('su tester -c "git -C /home/tester/beast-dash log -1 --format=%s"').out === 'newer');
    check('the service is active after the update', await active() === 'active');

    const hand = await login('bash -lic "cd ~/beast-dash && ./install.sh --update"', { rules: USUAL });
    exits('./install.sh --update typed by hand', hand, 0);
    const hint = r.out.match(/export PATH="[^"]*"/)?.[0];
    if (hint) {
      note(`the install printed: ${hint}`);
      docker(['exec', '-i', box, 'bash', '-c', 'cat >> /home/tester/.bashrc'], `\n${hint}\n`);
    }
    const tool = await login('bash -ic "bd-chat --help"');
    check('bd-chat starts in a new terminal, with the printed PATH line added if there was one', !/node.{0,4}: No such file|command not found/.test(tool.out), tool.tail);

    check('restart: the container stops and starts', docker(['restart', box]).code === 0);
    ready();
    const back = dashboard();
    check('after a restart the dashboard answers with nobody logged in', back.code === 0, root('systemctl status user@$(id -u tester) --no-pager; journalctl -b --no-pager | grep -i beast | tail -20').out);
  },

  async halfway() {
    start();
    fakeClaude({ signedIn: true, answers: ['where=server', 'tailscale=no', 'config=recommended', 'devRoot=/home/tester/locked/code'] });
    root('install -d -m 755 /home/tester/locked');
    const first = await login(ONE_LINER, { rules: [...USUAL, ...PLAIN] });
    exits('a projects folder the dashboard cannot make ends with 1', first, 1);
    check('the service is running all the same', await active() === 'active');
    check('it does not claim that nothing was installed', !first.out.includes('before it installed anything'), 'The welcome stopped before it installed anything. Answer the questions here instead? [Y/n]');
    note(`first run ends: ${first.tail}`);
    note(`welcome.json after it: ${root('cat /home/tester/beast-dash/state/welcome.json 2>/dev/null | tr -d "\\n "').out || 'missing'}`);
    root('chown tester:tester /home/tester/locked');
    const second = await login(ONE_LINER, { rules: [...USUAL, ...PLAIN] });
    check('the second run goes on to the welcome', second.out.includes('FAKE CHAT'), second.out.split('\n').filter(Boolean).slice(0, 4).join(' | '));
    note(`second run: exit ${second.code}, ${second.tail}`);
    check('after the second run the answers are applied', root('grep -c \'"appliedAt": "\' /home/tester/beast-dash/state/welcome.json').code === 0);
  },

  async plain() {
    start();
    fakeClaude();
    root('install -d -o tester -g tester /home/tester/.claude && echo "{ not json" > /home/tester/.claude/settings.json && chown tester:tester /home/tester/.claude/settings.json');
    const r = await login(ONE_LINER, { rules: [SUDO, [/Paste code here if prompted > /, 'wrong'], ...PLAIN, ...USUAL] });
    check('a refused login goes on with the plain questions', r.out.includes('Going on with plain questions'), r.tail);
    exits('plain questions, own computer: ends with 0', r, 0);
    check('the service is active', await active() === 'active');
    check('the dashboard answers', dashboard().code === 0);
    const hooked = root('grep -q claude-hook /home/tester/.claude/settings.json').code === 0;
    check('a settings.json that is not JSON: the hooks are in, or the person is told', hooked || /settings\.json|hooks/i.test(r.out), 'the hooks were skipped and no line on screen or in the report says so');
  },

  async leave() {
    start();
    fakeClaude({ signedIn: true, chat: 'leave' });
    const r = await login(ONE_LINER, { rules: [...USUAL, [/Answer the questions here instead\? \[Y\/n\] /, 'n']] });
    exits('chat left before apply, "no" to plain questions: exit 1', r, 1);
    const again = await login(ONE_LINER, { rules: [...USUAL, [/Answer the questions here instead\? \[Y\/n\] /, 'n']] });
    check('the next run reuses the folder and opens the chat again', again.out.includes('FAKE CHAT'), again.tail);
  },

  async tailnet() {
    if (image !== 'ubuntu24') return;
    start(['--cap-add', 'NET_ADMIN']);
    fakeClaude({ signedIn: true, answers: ['where=server', 'tailscale=yes', 'config=recommended'] });
    const wall = root('DEBIAN_FRONTEND=noninteractive apt-get install -y ufw >/dev/null && ufw allow 22/tcp >/dev/null && ufw --force enable');
    check('ufw is on inside the container', wall.code === 0, wall.out);
    docker(['cp', path.join(__dirname, 'tailscale'), `${box}:/srv/tailscale`]);
    let asked = 0;
    const run = () => {
      asked += 1;
      if (asked === 2) {
        check('the real Tailscale package is installed by the finish step', root('command -v tailscale && dpkg -s tailscale | grep ^Version').code === 0);
        root('mv /usr/bin/tailscale /usr/bin/tailscale.real && install -m 755 /srv/tailscale /usr/bin/tailscale');
      }
      return 'y';
    };
    const r = await login(ONE_LINER, { rules: [[/Run it\? \[y\/N\] /, run], ...USUAL], limit: 600000 });
    exits('server with Tailscale: ends with 0', r, 0);
    check('the finish step offered install, up and ufw', asked === 3, `asked ${asked} times: ${r.tail}`);
    check('the last report gives the tailnet link', r.out.includes('http://100.64.0.1:8787'), r.tail);
    check('the firewall step ran', !r.out.includes('That did not finish'), r.tail);
    const listen = root("ss -ltnH | awk '{print $4}' | grep ':8787$' | sort | tr '\\n' ' '").out;
    check('it listens on localhost and the tailnet address only', listen === '100.64.0.1:8787 127.0.0.1:8787', listen);
  },
};

(async () => {
  for (const [name, run] of Object.entries(CASES)) {
    if (ONLY && !ONLY.includes(name)) continue;
    caseName = name;
    box = '';
    try { await run(); } catch (e) { check('the case ran', false, e.stack); } finally { if (box) docker(['rm', '-f', '-v', box]); }
  }
  process.exit(failed ? 1 : 0);
})();
