'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createMemory, ownWords } = require('../lib/memory');
const { mask, HIDDEN } = require('../lib/mask');

const passage = (text, extra = {}) => ({ account: 'personal', file: '/p/1.jsonl', sessionId: 's1', cwd: '/w/garden', title: 'Chat', ts: 1, score: 9, turns: [{ role: 'user', uuid: 'u1', ts: 1, text: 'How?' }, { role: 'assistant', uuid: 'a1', ts: 1, text }], ...extra });

function make({ passages = [passage('Open the drip valve twice a day.')], scope = 'own', recall = {}, ...opts } = {}) {
  const queries = [];
  const m = createMemory({ settings: () => ({ memoryScope: scope }), recall: { status: () => ({ mode: 'rust' }), sync: async () => ({}), query: async q => { queries.push(q); return { passages }; }, ...recall }, ...opts });
  return { m, queries };
}

test('the words of a question, and the beginning of the long ones', () => {
  assert.deepEqual(ownWords('Gdje je pumpa zalijevanje?'), [{ t: 'gdje', w: 1 }, { t: 'pumpa', w: 1 }, { t: 'zalijevanje', w: 1 }, { t: 'zalijevan', w: 0.5 }]);
  assert.deepEqual(ownWords('in lib/push.js or apnsKey?').map(x => x.t), ['lib/push.js', 'apnskey', 'apnsk']);
});

test('passages for a chat: the filters go through', async () => {
  const { m, queries } = make({ now: () => 10 * 86400e3 });
  assert.equal((await m.passages({ q: 'drip valve', cwd: '/w', days: 3, limit: 99 }, 'company')).passages.length, 1);
  assert.deepEqual([queries[0].accounts, queries[0].cwd, queries[0].since, queries[0].limit], [['company'], '/w', 7 * 86400e3, 20]);
  for (const q of ['? !', undefined, 5]) assert.equal((await m.passages({ q }, 'personal')).status, 400);
});

test('the scope decides which logins are searched', async () => {
  const seen = async (scope, account) => { const { m, queries } = make({ scope }); await m.passages({ q: 'valve' }, account); return queries[0].accounts; };
  assert.deepEqual(await seen('own', 'some-codex-login'), ['some-codex-login']);
  assert.deepEqual(await seen('own'), ['personal']);
  assert.equal(await seen('all', 'company'), null);
  assert.deepEqual(await seen('everything', 'company'), ['company']);
});

test('without the search program it says so', async () => {
  const off = await make({ recall: { status: () => ({ mode: 'off' }) } }).m.passages({ q: 'valve' });
  assert.deepEqual(off, { status: 503, error: 'the search program is not built or is off' });
  assert.equal((await make({ recall: { query: async () => null } }).m.passages({ q: 'valve' })).status, 503);
});

test('secrets are hidden before a chat sees them', async () => {
  const key = 'sk-ant-api03-' + 'a1B2'.repeat(8);
  const { m } = make({ passages: [passage(`Use ${key} and password: hunter22`, { title: 'token=abcdef123456' })] });
  const seen = JSON.stringify(await m.passages({ q: 'password' }));
  for (const s of [key, 'hunter22', 'abcdef123456']) assert.ok(!seen.includes(s), s);
});

test('every shape of a credential is hidden whole', () => {
  const plain = 'abcdefgh' + 'ijklmnop', digits = 'abcd' + '12345', run = 'a1B2'.repeat(8);
  const shapes = [
    ...['basic', 'Basic', 'BASIC', 'bearer', 'Bearer', 'BEARER'].map(w => [`X-Upstream: ${w} bWU6czNj` + 'cjN0MTIz', 'bWU6czNj']),
    ...['Authorization: Token ', 'authorization: digest ', '"Authorization": "Negotiate '].map(w => [w + plain, plain]),
    ['redis://:letmein@cache:6379', 'letmein'], ['https://me:let.me-in@git.example/x', 'let.me-in'],
    ...['-u me:', '--user me:', '--user=me:', "-u 'me:"].map(w => [`curl -s ${w}letmein https://x.example`, 'letmein']),
    ["sshpass -p'letmein' ssh x", 'letmein'],
    ...['MY_KEY', 'MY_SECRET', 'MY_TOKEN', 'MY_PASS'].flatMap(w => [[`${w}=letmein`, 'letmein'], [`"${w}": "let me in"`, 'let me in']]),
    ...['password', 'passwd', 'passphrase', 'lozinka', 'šifra', 'sifra', 'pwd', 'Password'].flatMap(w => [[`${w}: letmein`, 'letmein'], [`${w}='let me in'`, 'let me in'], [`${w} is ${digits}`, digits], [`${w} je ${digits}`, digits], [`| ${w} | ${digits} |`, digits]]),
    ...['password', 'passwd', 'passphrase', 'lozinka', 'šifra', 'sifra'].map(w => [`${w} ${digits}`, digits]),
    ...['secret', 'token', 'api key', 'api_key', 'api-key', 'apikey', 'access key', 'private key', 'credential', 'Secret'].flatMap(w => [[`${w}: ${digits}`, digits], [`${w} is ${digits}`, digits], [`${w} je ${digits}`, digits], [`| ${w} | ${digits} |`, digits]]),
    ['AAAA' + run + run, run],
    ...['sk-ant-', 'sk_live_', 'rk_live_', 'pk_live_', 'sk-proj-', 'pk-', 'ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_', 'github_pat_', 'glpat-', 'npm_', 'hf_', 'whsec_', 'GOCSPX-', 'xoxb-', 'xoxp-', 'AIza', 'ya29.', 'tskey-', `SG.${run}.`, '12345678:AA', `eyJ${run}.`].map(w => [w + run, run]),
    ['ASIA' + 'A1B2'.repeat(4), 'A1B2A1B2'],
  ];
  for (const [text, secret] of shapes) {
    const seen = mask(`see ${text} there`);
    assert.ok(seen.includes(HIDDEN) && !seen.includes(secret), `${text} -> ${seen}`);
    assert.ok(seen.startsWith('see ') && seen.endsWith(' there'), seen);
  }
});

test('what gets hidden and what stays', () => {
  const hidden = ['ghp_' + 'a'.repeat(36), 'AKIA' + 'A1'.repeat(8), 'eyJhbGciOiJI.eyJzdWIiOiIx.abc_DEF', 'xoxb-123456789-abcdef', 'postgres://me:s3cr3t@db/x', 'PASSWORD="p4ss,word"', 'lozinka je tajna123', 'API_KEY=abcd1234efgh', 'Authorization: Bearer abcdefghijklmnop',
    'DB_PASS=letmein', 'ENCRYPTION_KEY=' + 'ab12'.repeat(16), 'STRIPE_KEY=abcdefgh', 'JWT_SECRET=onlyletters', '{\\"password\\":\\"abcd1\\"}', 'token\\":\\"abcd12345', 'curl -s -u me:s3cret http://x', 'sshpass -p s3cret ssh x', 'the API key is abcd12345', 'the token is abcd12345', 'password hunter2222', '| password | hunter2222 |', 'PASSWORD="two words here"', 'whsec_' + 'aB3'.repeat(8), 'hf_' + 'aB3'.repeat(8), 'GOCSPX-' + 'aB3'.repeat(8), '123456789:AA' + 'b'.repeat(33),
    '-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----', '-----BEGIN OPENSSH PRIVATE KEY-----\ncut off here'];
  for (const s of hidden) assert.ok(mask(`x ${s} y`).includes(HIDDEN), s);
  assert.ok(!mask('-----BEGIN PRIVATE KEY-----\nMIIabc').includes('MIIabc'));
  assert.ok(!mask('postgres://me:s3cr3t@db/x').includes('s3cr3t'));
  const kept = ['the password is wrong', 'Basic functionality works', 'Bearer authentication flow', 'password: must be at least 8', 'const API_KEY = process.env.API_KEY', 'token: string', 'f44a08292896a3f1ade4c32c4d38d4a04db3aa11', 'lib/setupscan.js', 'http://localhost:8787/api', 'the secret is out', 'a task-notification', '/home/someone/dev/personal/some-project/packages/deep/folder/Name2/file.ts'];
  for (const s of kept) assert.equal(mask(s), s);
  for (const s of ['token', 'password ', 'eyJabcdefgh-', 'a://b:', 'curl -u ', 'A_KEY', 'aA1/']) { const at = Date.now(); mask(s.repeat(Math.ceil(64000 / s.length))); assert.ok(Date.now() - at < 1500, s); }
});
