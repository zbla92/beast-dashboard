const test = require('node:test');
const assert = require('node:assert');
const { pushCommand, pushLanded, textOf } = require('../lib/pushed');
const { createCiWatch } = require('../lib/ciwatch');

const SHA = 'a'.repeat(40);
const MIN = 60e3;

const landed = ['To github.com:org/repo.git', '   1a2b3c4..5d6e7f8  main -> main'].join('\n');

function rig(overrides = {}) {
  const clock = { t: 1e12 };
  const calls = [];
  const sent = [];
  const failed = [];
  const state = { runs: [], jobs: [], log: 'one\ntwo', fail: null };
  const exec = async (cmd, args, opts) => {
    calls.push({ cmd, args, cwd: opts.cwd });
    if (cmd === 'git') return { ok: true, stdout: SHA + '\n', stderr: '', code: 0 };
    if (state.fail) return { ok: false, stdout: '', stderr: '', code: state.fail };
    if (args[1] === 'list') return { ok: true, stdout: JSON.stringify(state.runs), stderr: '', code: 0 };
    if (args.includes('--log-failed')) return { ok: true, stdout: state.log, stderr: '', code: 0 };
    return { ok: true, stdout: JSON.stringify({ jobs: state.jobs }), stderr: '', code: 0 };
  };
  const ci = createCiWatch({ exec, now: () => clock.t, mode: () => 'notify', send: async (session, text) => { sent.push({ session, text }); return { ok: true }; }, onFail: r => failed.push(r), ...overrides });
  const advance = async ms => { clock.t += ms; await ci.poll(); };
  return { ci, clock, calls, sent, failed, state, advance };
}

const run = (status, conclusion, extra = {}) => ({ databaseId: 7, status, conclusion, workflowName: 'build', url: 'https://example.test/run/7', ...extra });

test('a push command is recognised, a dry run or a status is not', () => {
  for (const c of ['git push', 'git push origin main', 'git -C /tmp/x push -u origin b', 'cd x && git commit -m a && git push', 'GIT_SSH_COMMAND=ssh git push --force-with-lease', 'git -c k=v push', 'git --git-dir x push']) assert.equal(pushCommand(c), true, c);
  for (const c of ['git push --dry-run', 'git status', 'echo git push', 'git pull', 'git log --grep push', null, 5]) assert.equal(pushCommand(c), false, String(c));
});

test('only a push that moved a ref counts', () => {
  assert.equal(pushLanded(landed), true);
  assert.equal(pushLanded(' * [new branch]      feature -> feature'), true);
  assert.equal(pushLanded(' + 1a2b3c4...5d6e7f8 main -> main (forced update)'), true);
  assert.equal(pushLanded('Everything up-to-date'), false);
  assert.equal(pushLanded([' ! [rejected]        main -> main (fetch first)', "error: failed to push some refs to 'github.com:org/repo.git'"].join('\n')), false);
  assert.equal(pushLanded(landed + '\n ! [remote rejected] other -> other (hook declined)'), false);
  assert.equal(pushLanded('fatal: unable to access'), false);
  assert.equal(pushLanded(undefined), false);
});

test('tool result text is read from a string or from text blocks', () => {
  assert.equal(textOf('a'), 'a');
  assert.equal(textOf([{ type: 'text', text: 'a' }, { type: 'image' }, { type: 'text', text: 'b' }]), 'a\nb');
  assert.equal(textOf(null), '');
});

test('a run in progress stays running and is polled again', async () => {
  const t = rig();
  assert.equal(await t.ci.watch({ session: 'chat', dir: '/w' }), true);
  assert.equal(t.ci.armed(), true);
  t.state.runs = [run('in_progress', null)];
  await t.advance(20e3);
  assert.equal(t.ci.list()[0].state, 'running');
  assert.equal(t.ci.armed(), true);
  assert.equal(t.calls.at(-1).cwd, '/w');
  assert.deepEqual(t.calls.at(-1).args.slice(0, 4), ['run', 'list', '--commit', SHA]);
});

test('success is reported as passed and stops polling', async () => {
  const t = rig();
  await t.ci.watch({ session: 'chat', dir: '/w' });
  t.state.runs = [run('completed', 'success')];
  await t.advance(20e3);
  const [r] = t.ci.list();
  assert.equal(r.state, 'passed');
  assert.equal(r.sha, SHA.slice(0, 7));
  assert.equal(t.ci.armed(), false);
  assert.equal(t.failed.length, 0);
});

test('a failure names the failing job and its link and calls onFail once', async () => {
  const t = rig();
  await t.ci.watch({ session: 'chat', dir: '/w' });
  t.state.runs = [run('completed', 'success', { databaseId: 6 }), run('completed', 'failure')];
  t.state.jobs = [{ name: 'lint', conclusion: 'success', databaseId: 1, url: 'https://example.test/job/1' }, { name: 'unit tests', conclusion: 'failure', databaseId: 2, url: 'https://example.test/job/2' }];
  await t.advance(20e3);
  const [r] = t.ci.list();
  assert.equal(r.state, 'failed');
  assert.equal(r.job, 'unit tests');
  assert.equal(r.url, 'https://example.test/job/2');
  assert.equal(t.failed.length, 1);
  assert.equal(t.sent.length, 0);
  await t.advance(MIN);
  assert.equal(t.failed.length, 1);
});

test('send to session carries the job name and the last 40 log lines', async () => {
  const t = rig();
  await t.ci.watch({ session: 'chat', dir: '/w' });
  t.state.runs = [run('completed', 'failure')];
  t.state.jobs = [{ name: 'unit tests', conclusion: 'failure', databaseId: 2, url: 'https://example.test/job/2' }];
  t.state.log = Array.from({ length: 100 }, (_, i) => `\x1b[31mline ${i}\x1b[0m`).join('\n');
  await t.advance(20e3);
  const r = await t.ci.send(t.ci.list()[0].id);
  assert.equal(r.ok, true);
  assert.equal(t.sent[0].session, 'chat');
  assert.match(t.sent[0].text, /job unit tests in build/);
  const lines = t.sent[0].text.split('\n').filter(l => l.startsWith('line '));
  assert.equal(lines.length, 40);
  assert.equal(lines.at(-1), 'line 99');
  assert.ok(!t.sent[0].text.includes('\x1b'));
  assert.ok(t.calls.at(-1).args.includes('--job'));
  assert.equal(t.ci.list()[0].sent, true);
  assert.equal((await t.ci.send('nope')).ok, false);
});

test('the three modes: off watches nothing, notify tells me, session also sends', async () => {
  const off = rig({ mode: () => 'off' });
  assert.equal(await off.ci.watch({ session: 'chat', dir: '/w' }), false);
  assert.equal(off.calls.length, 0);
  assert.equal(off.ci.armed(), false);

  const tell = rig();
  await tell.ci.watch({ session: 'chat', dir: '/w' });
  tell.state.runs = [run('completed', 'failure')];
  await tell.advance(20e3);
  assert.equal(tell.failed.length, 1);
  assert.equal(tell.sent.length, 0);

  const auto = rig({ mode: () => 'session' });
  await auto.ci.watch({ session: 'chat', dir: '/w' });
  auto.state.runs = [run('completed', 'failure')];
  await auto.advance(20e3);
  assert.equal(auto.failed.length, 1);
  assert.equal(auto.sent.length, 1);
  assert.equal(auto.sent[0].session, 'chat');
});

test('a run with no chat is still watched and cannot be sent', async () => {
  const t = rig({ mode: () => 'session' });
  await t.ci.watch({ session: null, dir: '/w' });
  t.state.runs = [run('completed', 'failure')];
  await t.advance(20e3);
  assert.equal(t.sent.length, 0);
  assert.equal((await t.ci.send(t.ci.list()[0].id)).ok, false);
});

test('a missing gh command or an unsafe one disables quietly', async () => {
  const missing = rig();
  await missing.ci.watch({ session: 'chat', dir: '/w' });
  missing.state.fail = 'ENOENT';
  await missing.advance(20e3);
  assert.deepEqual(missing.ci.list(), []);
  assert.equal(missing.ci.armed(), false);
  assert.equal(missing.failed.length, 0);

  for (const command of ['gh run; rm x', '$(x)', '', 'a b', undefined]) {
    const t = rig({ command: () => command });
    assert.equal(await t.ci.watch({ session: 'chat', dir: '/w' }), false, String(command));
    assert.equal(t.calls.length, 0);
  }
});

test('a repo without runs or without GitHub is dropped quietly', async () => {
  const none = rig();
  await none.ci.watch({ session: 'chat', dir: '/w' });
  await none.advance(20e3);
  assert.equal(none.ci.list().length, 1);
  await none.advance(3 * MIN);
  assert.deepEqual(none.ci.list(), []);
  assert.equal(none.ci.armed(), false);

  const broken = rig();
  await broken.ci.watch({ session: 'chat', dir: '/w' });
  broken.state.fail = 1;
  await broken.advance(20e3);
  await broken.advance(2 * MIN);
  await broken.advance(5 * MIN);
  assert.deepEqual(broken.ci.list(), []);
});

test('polls back off while a run drags on and after errors', async () => {
  const t = rig();
  const lists = () => t.calls.filter(c => c.args[1] === 'list').length;
  await t.ci.watch({ session: 'chat', dir: '/w' });
  t.state.runs = [run('queued', null)];
  await t.advance(20e3);
  assert.equal(lists(), 1);
  await t.advance(59e3);
  assert.equal(lists(), 1);
  await t.advance(1e3);
  assert.equal(lists(), 2);
  t.state.fail = 1;
  await t.advance(MIN);
  assert.equal(lists(), 3);
  await t.advance(MIN);
  assert.equal(lists(), 3);
  await t.advance(MIN);
  assert.equal(lists(), 4);
  t.state.fail = null;
  await t.advance(4 * MIN);
  const early = lists();
  await t.advance(11 * MIN);
  const late = lists();
  await t.advance(MIN);
  assert.equal(lists(), late);
  await t.advance(MIN);
  assert.equal(lists(), late + 1);
  assert.ok(late > early);
});

test('a run still pending after 60 minutes is dropped', async () => {
  const t = rig();
  await t.ci.watch({ session: 'chat', dir: '/w' });
  t.state.runs = [run('in_progress', null)];
  for (let i = 0; i < 20; i++) await t.advance(5 * MIN);
  assert.deepEqual(t.ci.list(), []);
  assert.equal(t.ci.armed(), false);
  const polled = t.calls.length;
  await t.advance(10 * MIN);
  assert.equal(t.calls.length, polled);
});

test('nothing runs when nothing is pending', async () => {
  const t = rig();
  await t.ci.poll();
  assert.equal(t.calls.length, 0);
  assert.equal(t.ci.armed(), false);
  await t.ci.watch({ session: 'chat', dir: '/w' });
  t.state.runs = [run('completed', 'success')];
  await t.advance(20e3);
  const done = t.calls.length;
  await t.advance(10 * MIN);
  assert.equal(t.calls.length, done);
  assert.equal(t.ci.armed(), false);
});

test('pushing the same commit again does not start a second watch', async () => {
  const t = rig();
  assert.equal(await t.ci.watch({ session: 'chat', dir: '/w' }), true);
  assert.equal(await t.ci.watch({ session: 'chat', dir: '/w' }), false);
  assert.equal(t.ci.list().length, 1);
});

test('finished runs are dropped from the list after an hour', async () => {
  const t = rig();
  await t.ci.watch({ session: 'chat', dir: '/w' });
  t.state.runs = [run('completed', 'success')];
  await t.advance(20e3);
  assert.equal(t.ci.list().length, 1);
  await t.advance(61 * MIN);
  await t.ci.watch({ session: 'chat', dir: '/other' });
  assert.equal(t.ci.list().length, 1);
  assert.equal(t.ci.list()[0].state, 'running');
});

test('a long run of options does not stall the push check', () => {
  const started = Date.now();
  assert.equal(pushCommand('git ' + '-x '.repeat(35) + 'y z push'), false);
  assert.equal(pushCommand('git ' + '-x '.repeat(35) + 'push'), true);
  assert.ok(Date.now() - started < 200);
});

test('overlapping polls report a failure once', async () => {
  const gate = {};
  const hold = new Promise(resolve => { gate.release = resolve; });
  const t = rig({ exec: async (cmd, args) => {
    if (cmd === 'git') return { ok: true, stdout: SHA + '\n', stderr: '', code: 0 };
    if (args[1] === 'list') { await hold; return { ok: true, stdout: JSON.stringify([run('completed', 'failure')]), stderr: '', code: 0 }; }
    return { ok: true, stdout: JSON.stringify({ jobs: [] }), stderr: '', code: 0 };
  }, mode: () => 'session' });
  await t.ci.watch({ session: 'chat', dir: '/w' });
  t.clock.t += 20e3;
  const first = t.ci.poll();
  await t.ci.watch({ session: 'chat', dir: '/other' });
  const second = t.ci.poll();
  gate.release();
  await Promise.all([first, second]);
  assert.equal(t.failed.length, 1);
  assert.equal(t.sent.length, 1);
});

test('the commit that was pushed is watched, not the folder head', async () => {
  const t = rig();
  const exec = t.calls;
  await t.ci.watch({ session: 'chat', dir: '/w', out: landed });
  assert.ok(exec.at(-1).args.includes('5d6e7f8^{commit}'));
  await t.ci.watch({ session: 'chat', dir: '/x', out: ' * [new branch]      feature -> feature' });
  assert.ok(exec.at(-1).args.includes('HEAD'));
});

test('a pushed commit that does not resolve here is not watched', async () => {
  const t = rig({ exec: async () => ({ ok: false, stdout: '', stderr: '', code: 1 }) });
  assert.equal(await t.ci.watch({ session: 'chat', dir: '/w', out: landed }), false);
  assert.deepEqual(t.ci.list(), []);
});

test('a failure is sent to the chat once', async () => {
  const t = rig();
  await t.ci.watch({ session: 'chat', dir: '/w' });
  t.state.runs = [run('completed', 'failure')];
  await t.advance(20e3);
  const id = t.ci.list()[0].id;
  assert.equal((await t.ci.send(id)).ok, true);
  const again = await t.ci.send(id);
  assert.deepEqual([again.ok, again.status], [false, 409]);
  assert.equal(t.sent.length, 1);
});

test('only a bare command name or an absolute path is used', async () => {
  for (const command of ['./gh', '../gh', 'bin/gh']) {
    const t = rig({ command: () => command });
    assert.equal(await t.ci.watch({ session: 'chat', dir: '/w' }), false, command);
  }
  for (const command of ['gh', '/usr/bin/gh']) {
    const t = rig({ command: () => command });
    assert.equal(await t.ci.watch({ session: 'chat', dir: '/w' }), true, command);
  }
});
