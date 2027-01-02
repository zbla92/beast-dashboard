'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const pulls = require('../lib/pulls');

const MINUTE = 60000;
const data = extra => ({ ok: true, stdout: JSON.stringify({ title: 'Add a card', author: 'ann', state: 'open', draft: false, merged: false, ...extra }), stderr: '' });
const failed = (stderr, code = 1) => ({ ok: false, code, stdout: '', stderr });

const missing = failed('gh: Not Found (HTTP 404)');
const other = (login, state = 'success') => ({ login, active: false, state });

function setup(reply, logins = []) {
  const calls = [], auth = [], clock = { ms: 1e12 };
  pulls.init({ now: () => clock.ms, ask: async (args, token) => {
    if (args[0] === 'auth') {
      auth.push(args.join(' '));
      return { ok: true, stderr: '', stdout: args[1] === 'token' ? `token-${args[5]}\n` : JSON.stringify({ hosts: { 'github.com': [{ login: 'main', active: true, state: 'success' }, ...logins] } }) };
    }
    calls.push(args);
    return reply(calls.length, args, token);
  } });
  return { calls, auth, clock };
}

test('gh is asked to read one pull request on github.com and nothing else', async () => {
  const { calls } = setup(() => data());
  assert.deepStrictEqual(await pulls.get('acme/shop.js', '12'), { status: 200, pull: { repo: 'acme/shop.js', number: 12, title: 'Add a card', author: 'ann', state: 'open' } });
  assert.deepStrictEqual(calls, [['api', '--hostname', 'github.com', '--method', 'GET', 'repos/acme/shop.js/pulls/12', '--jq', '{title, author: .user.login, state, draft, merged}']]);
});

test('anything that is not a repo and a number never reaches gh', async () => {
  const { calls } = setup(() => data());
  for (const [repo, number] of [['acme', '1'], ['acme/..', '1'], ['acme/.', '1'], ['../user', '1'], ['-X/a', '1'], ['a/b/c', '1'], ['a/b?x=1', '1'], ['a/b#c', '1'], ['a/b c', '1'], ['a/{owner}', '1'], ['a/b\n', '1'], ['a/b', '0'], ['a/b', '1/merge'], ['a/b', '-1'], ['a/b', '1\n'], ['a/b', ''], ['', '']]) {
    assert.strictEqual((await pulls.get(repo, number)).status, 400, JSON.stringify([repo, number]));
  }
  assert.strictEqual(calls.length, 0);
});

test('the four states, a deleted author and hidden characters in a title', async () => {
  const replies = [data({ draft: true }), data({ state: 'closed' }), data({ state: 'closed', merged: true }), data({ state: 'closed', draft: true }), data({ author: null, title: 'a\u202eb' })];
  setup(n => replies[n - 1]);
  const got = [];
  for (const n of [1, 2, 3, 4, 5]) got.push((await pulls.get('a/b', String(n))).pull);
  assert.deepStrictEqual(got.map(p => p.state), ['draft', 'closed', 'merged', 'closed', 'open']);
  assert.strictEqual(got[4].author, null);
  assert.ok(!got[4].title.includes('\u202e'));
});

test('an answer is kept, an open one shortly and a merged one for a day', async () => {
  const { calls, clock } = setup((n, args) => data(args[5].endsWith('/2') ? { state: 'closed', merged: true } : {}));
  await Promise.all([pulls.get('a/b', '1'), pulls.get('A/B', '1'), pulls.get('a/b', '2')]);
  assert.strictEqual(calls.length, 2);
  clock.ms += 3 * MINUTE;
  await pulls.get('a/b', '1'); await pulls.get('a/b', '2');
  assert.strictEqual(calls.length, 3);
});

test('no access is remembered for that pull request only', async () => {
  const { calls } = setup(n => n === 1 ? failed('gh: Not Found (HTTP 404)') : n === 2 ? failed('gh: Resource protected by organization SAML enforcement. (HTTP 403)') : data());
  assert.strictEqual((await pulls.get('a/secret', '1')).status, 404);
  assert.strictEqual((await pulls.get('a/secret', '1')).status, 404);
  assert.strictEqual((await pulls.get('a/sso', '1')).status, 404);
  assert.strictEqual((await pulls.get('a/b', '1')).status, 200);
  assert.strictEqual(calls.length, 3);
});

test('the other logins are asked only when the active one has no access, and the one that sees an owner goes first', async () => {
  const asked = [];
  const { auth } = setup((n, args, token) => { asked.push(token || 'active'); return token === 'token-work_x' || args[5].startsWith('repos/open/') ? data() : missing; }, [other('gone', 'error'), other('--bad'), other('home'), other('work_x')]);
  assert.strictEqual((await pulls.get('open/a', '1')).status, 200);
  assert.deepStrictEqual([asked.splice(0), auth.length], [['active'], 0]);
  assert.deepStrictEqual(await pulls.get('Work/a', '1'), { status: 200, pull: { repo: 'Work/a', number: 1, title: 'Add a card', author: 'ann', state: 'open' } });
  assert.deepStrictEqual(asked.splice(0), ['active', 'token-home', 'token-work_x']);
  await pulls.get('work/b', '2');
  assert.deepStrictEqual(asked.splice(0), ['token-work_x']);
  assert.deepStrictEqual(auth, ['auth status --hostname github.com --json hosts', 'auth token --hostname github.com --user home', 'auth token --hostname github.com --user work_x', 'auth token --hostname github.com --user work_x']);
});

test('one login over its limit does not stop the others, and is not kept as no access', async () => {
  let limited = true;
  const { clock } = setup((n, args, token) => token ? limited ? failed('gh: API rate limit exceeded (HTTP 403)') : data() : args[5].startsWith('repos/open/') ? data() : missing, [other('home')]);
  assert.strictEqual((await pulls.get('home/a', '1')).status, 503);
  assert.strictEqual((await pulls.get('open/a', '1')).status, 200);
  limited = false;
  clock.ms += 11 * MINUTE;
  assert.strictEqual((await pulls.get('home/a', '1')).status, 200);
});

test('an older gh that cannot list its logins leaves the active one', async () => {
  pulls.init({ ask: async args => args[0] === 'auth' ? failed('unknown flag: --json') : missing });
  assert.strictEqual((await pulls.get('a/b', '1')).status, 404);
});

test('without gh, without a login or over the limit nothing is asked for a while', async () => {
  for (const reply of [failed('', 'ENOENT'), failed('To get started with GitHub CLI, please run:  gh auth login', 4), failed('gh: Bad credentials (HTTP 401)'), failed('gh: API rate limit exceeded (HTTP 403)')]) {
    const { calls, clock } = setup(n => n === 1 ? reply : data());
    assert.strictEqual((await pulls.get('a/b', '1')).status, 503);
    clock.ms += 5 * MINUTE;
    assert.strictEqual((await pulls.get('a/b', '2')).status, 503);
    assert.strictEqual(calls.length, 1);
    clock.ms += 6 * MINUTE;
    assert.strictEqual((await pulls.get('a/b', '1')).status, 200);
  }
});

test('a server error about one pull request does not stop the next one', async () => {
  setup(n => n === 1 ? failed('gh: Bad Gateway (HTTP 502)') : data());
  assert.strictEqual((await pulls.get('a/b', '1')).status, 503);
  assert.strictEqual((await pulls.get('a/b', '2')).status, 200);
});

test('an old answer stays when GitHub cannot be reached', async () => {
  const { clock } = setup(n => n === 1 ? data() : failed('error connecting to api.github.com'));
  await pulls.get('a/b', '1');
  clock.ms += 3 * MINUTE;
  assert.strictEqual((await pulls.get('a/b', '1')).pull.title, 'Add a card');
});

test('a few run at once and a flood is refused', async () => {
  let open = 0, most = 0;
  setup(async () => { most = Math.max(most, ++open); await new Promise(r => setTimeout(r, 1)); open--; return data(); });
  const got = await Promise.all(Array.from({ length: 120 }, (_, i) => pulls.get('a/b', String(i + 1))));
  assert.strictEqual(most, 3);
  assert.deepStrictEqual([got.filter(r => r.status === 200).length, got.filter(r => r.status === 503).length], [103, 17]);
  assert.strictEqual((await pulls.get('a/b', '120')).status, 200);
});

test('the real command is run as gh, found on PATH', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulls-')), before = process.env.PATH;
  t.after(() => { process.env.PATH = before; fs.rmSync(dir, { recursive: true, force: true }); });
  fs.writeFileSync(path.join(dir, 'gh'), `#!/bin/sh\n[ "$GH_PROMPT_DISABLED" = 1 ] && [ "$6" = repos/acme/shop/pulls/7 ] && echo '{"title":"Real","author":"bo","state":"closed","draft":false,"merged":true}'\n`, { mode: 0o755 });
  process.env.PATH = `${dir}:${before}`;
  pulls.init();
  assert.deepStrictEqual((await pulls.get('acme/shop', '7')).pull, { repo: 'acme/shop', number: 7, title: 'Real', author: 'bo', state: 'merged' });
});

test('a chat asks for as many pull requests at once as the server reads', () => {
  const asked = [], on = () => {};
  const ctx = vm.createContext({ FEAT: {}, esc: String, api: url => { asked.push(url); return new Promise(() => {}); }, document: { addEventListener: on } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'f-pulls.js'), 'utf8'), ctx);
  for (const number of [1, 2, 3, 4, 5]) ctx.FEAT.pulls.link({ kind: 'pull', repo: 'acme/shop', number }, true);
  assert.strictEqual(asked.length, 3);
});
