'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { find, swap, hide } = require('../public/key-shapes');

const RUN = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6';
const GH = 'ghp_' + RUN;
const BODY = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7';
const PEM = `-----BEGIN PRIVATE KEY-----\n${BODY}\n-----END PRIVATE KEY-----`;
const names = text => find(text).map(k => k.name);

test('known tokens are found with a name that fits them', () => {
  const known = {
    ['sk-ant-api03-' + RUN]: 'ANTHROPIC_API_KEY', ['sk-proj-' + RUN]: 'API_KEY', ['sk_live_' + RUN]: 'STRIPE_SECRET_KEY', [GH]: 'GITHUB_TOKEN',
    ['github_pat_' + RUN]: 'GITHUB_TOKEN', ['glpat-' + RUN]: 'GITLAB_TOKEN', ['npm_' + RUN]: 'NPM_TOKEN', ['AKIA' + 'ABCDEFGHIJKLMNOP']: 'AWS_ACCESS_KEY_ID',
    ['AIza' + RUN]: 'GOOGLE_API_KEY', ['xoxb-' + RUN]: 'SLACK_TOKEN', ['eyJhbGciOiJ9x.' + RUN + '.' + RUN]: 'ACCESS_TOKEN', [PEM]: 'PRIVATE_KEY',
  };
  for (const [value, name] of Object.entries(known)) {
    const [k, ...more] = find(`use ${value} please`);
    assert.deepEqual([k && k.value, k && k.name, more.length], [value, name, 0], name);
  }
});

test('prose, placeholders and slugs are not keys', () => {
  for (const text of ['the password is hunter2', 'sk-your-api-key-goes-here', 'see branch pk-2-column-layout-for-phones', 'xoxb-your-token-here', 'what does -----BEGIN PRIVATE KEY----- mean?', 'npm_config_registry=https://example.com', 'task-1234567890123456789']) assert.deepEqual(find(text), [], text);
});

test('a token without a digit counts when it mixes upper and lower case', () => {
  const plain = 'AbCdEfGhIjKlMnOpQrStUvWxYzAbCdEfGhIj';
  assert.deepEqual(names(`ghp_${plain}`), ['GITHUB_TOKEN']);
  assert.deepEqual(names(`ghp_${plain.toLowerCase()}`), []);
});

test('a key block without its end stops where the key stops', () => {
  const open = `-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\n\n${BODY}\n${BODY}`;
  const text = open + '\nplease deploy with this one';
  assert.equal(find(text)[0].value, open);
  assert.equal(swap(text, k => k.name), 'PRIVATE_KEY\nplease deploy with this one');
});

test('an assignment gives the name and is replaced as a whole', () => {
  assert.equal(swap(`run with\nMY_API_KEY="${GH}"\nthanks`, k => `<${k.name}>`), 'run with\n<MY_API_KEY>\nthanks');
  assert.equal(swap(`{"DEPLOY_TOKEN": "${GH}", "a": 1}`, k => `<${k.name}>`), '{<DEPLOY_TOKEN>, "a": 1}');
  assert.deepEqual(names(`NOTE: ${GH}`), ['GITHUB_TOKEN']);
});

test('several keys are found in order, and a key left alone stays in the text', () => {
  const text = `A_KEY=${GH}\n${PEM}\nnpm_${RUN} end`;
  assert.deepEqual(names(text), ['A_KEY', 'PRIVATE_KEY', 'NPM_TOKEN']);
  assert.equal(swap(text, k => k.name === 'PRIVATE_KEY' ? null : k.name), `A_KEY\n${PEM}\nNPM_TOKEN end`);
});

test('hide covers every shape, also the ones too weak to stop a message', () => {
  assert.equal(hide(`a ${GH} b sk-your-api-key-goes-here c ${PEM}`, '#'), 'a # b # c #');
});

test('a large paste is checked fast', () => {
  const text = 'eyJ-----BEGIN sk- word 12345678:AA\n'.repeat(60000) + GH;
  const from = performance.now();
  assert.equal(find(text).at(-1).value, GH);
  assert.ok(performance.now() - from < 1500);
});
