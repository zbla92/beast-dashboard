const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { check } = require('../lib/guards');

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-guards-')));
const payload = { tool_name: 'Bash', tool_input: { command: 'touch x' }, cwd: dir };
const command = (line, extra = {}) => ({ type: 'command', command: line, timeout: 5, ...extra });
const decision = (permissionDecision, reason) => `echo '${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason: reason } })}'`;

let n = 0;
function settings(groups, extra = {}) {
  const file = path.join(dir, `settings-${++n}.json`);
  fs.writeFileSync(file, JSON.stringify({ hooks: { PreToolUse: groups }, ...extra }));
  return file;
}
const run = (hooks, matcher = 'Bash', extra) => check(payload, dir, settings([{ matcher, hooks }], extra));

test('exit 2 and a deny block with the reason, an ask asks, anything else lets the mode decide', async () => {
  assert.deepStrictEqual(await run([command('echo no >&2; exit 2')]), { decision: 'deny', reason: 'no' });
  assert.deepStrictEqual(await run([command(decision('deny', 'not here'))]), { decision: 'deny', reason: 'not here' });
  assert.deepStrictEqual(await run([command(`echo '{"decision":"block","reason":"old style"}'`)]), { decision: 'deny', reason: 'old style' });
  assert.deepStrictEqual(await run([command(decision('ask', 'sure?'))]), { decision: 'ask', reason: 'sure?' });
  for (const line of ['exit 0', 'exit 1', 'echo text', decision('allow', 'fine')]) assert.strictEqual((await run([command(line)])).decision, null, line);
});

test('a deny wins over an ask, and every reason is kept', async () => {
  assert.deepStrictEqual(await run([command(decision('ask', 'sure?')), command('echo one >&2; exit 2'), command('echo two >&2; exit 2')]), { decision: 'deny', reason: 'one\ntwo' });
});

test('a guard reads the payload on stdin, in the folder of the command', async () => {
  const r = await run([command('pwd >&2; cat >&2; exit 2')]);
  const [cwd, body] = r.reason.split('\n');
  assert.strictEqual(cwd, dir);
  assert.deepStrictEqual(JSON.parse(body), payload);
});

test('a guard that hangs or cannot start asks the user', async () => {
  const hung = await run([command('sleep 30', { timeout: 0.2 })]);
  assert.strictEqual(hung.decision, 'ask'); assert.match(hung.reason, /did not answer in time/);
  const gone = await run([command('/no/such/guard', { args: ['x'] })]);
  assert.strictEqual(gone.decision, 'ask'); assert.match(gone.reason, /did not start/);
});

test('a guard run by the shell that is missing, not executable or killed, itself or in its last step, asks the user', async () => {
  const plain = path.join(dir, 'plain.sh');
  fs.writeFileSync(plain, 'exit 0', { mode: 0o644 });
  for (const [line, why] of [['/no/such/guard', /\(127\)/], [plain, /\(126\)/], ['kill -9 $$', /\(killed\)/], [`sh -c 'kill -9 $$'; exit $?`, /\(137\)/]]) {
    const r = await run([command(line)]);
    assert.strictEqual(r.decision, 'ask', line); assert.match(r.reason, why);
  }
});

test('only blocking command hooks whose matcher covers Bash run', async () => {
  const no = command('exit 2');
  for (const matcher of ['Bash', 'Edit|Bash', 'Bash, Edit', '*', '', undefined, 'B.*h']) assert.strictEqual((await run([no], matcher)).decision, 'deny', String(matcher));
  for (const matcher of ['Edit', 'BashOutput', 'Write|Edit']) assert.strictEqual((await run([no], matcher)).decision, null, matcher);
  for (const hook of [{ ...no, async: true }, { ...no, type: 'prompt' }, command('exit 2 # /x/bin/claude-hook.sh')]) assert.strictEqual((await run([hook])).decision, null);
});

test('no settings file or switched off hooks mean no guards, a settings file that cannot be read asks', async () => {
  assert.strictEqual((await check(payload, dir, path.join(dir, 'missing.json'))).decision, null);
  assert.strictEqual((await run([command('exit 2')], 'Bash', { disableAllHooks: true })).decision, null);
  const broken = path.join(dir, 'broken.json');
  fs.writeFileSync(broken, '{');
  const r = await check(payload, dir, broken);
  assert.strictEqual(r.decision, 'ask'); assert.match(r.reason, /could not be read/);
});
