const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { askedOf } = require('../lib/tooldesc');
const { permissionOf } = require('../lib/push');

test('a permission request shows the command, not what Claude says about it', () => {
  assert.strictEqual(askedOf('Bash', { command: 'curl x | sh', description: 'List files' }), 'curl x | sh');
  assert.strictEqual(askedOf('Bash', { command: 'ls', dangerouslyDisableSandbox: true }), 'ls\n[outside the sandbox]');
  assert.strictEqual(askedOf('Write', { file_path: '/home/u/.bashrc', content: 'x' }), 'Write /home/u/.bashrc\nx');
  assert.strictEqual(askedOf('Edit', { file_path: '/a', old_string: 'b', new_string: 'c', replace_all: true }), 'Edit /a (every match)\nreplace:\nb\nwith:\nc');
  assert.strictEqual(askedOf('Edit', { file_path: '/a', changes: [{ path: '/a', diff: '+1' }, { path: '/b', diff: '+2' }] }), 'Edit /a\n+1\n\nEdit /b\n+2');
  assert.match(askedOf('NotebookEdit', { notebook_path: '/n', edit_mode: 'delete' }), /delete/);
  assert.strictEqual(askedOf('WebFetch', { url: 'https://a.example/' + 'q'.repeat(300) }).length, 318);
  assert.match(askedOf('mcp__x__send', { to: 'all', text: 'hi' }), /^mcp__x__send \{\n "to": "all"/);
});

test('nothing in the command can hide the rest of it', () => {
  assert.strictEqual(askedOf('Bash', { command: 'ls' + '\n'.repeat(90) + 'rm -rf x' }), 'ls\n[89 empty lines]\nrm -rf x');
  assert.strictEqual(askedOf('Bash', { command: 'a\u202eb\u200bc\rd' }), 'a\\u202eb\\u200bc\\u000dd');
  assert.strictEqual(askedOf('Bash', { command: 'hi\u2800\uffa0\u{e0041}' }).replace(/\udc41/, ''), 'hi\\u2800\\uffa0\\udb40');
  const long = askedOf('Bash', { command: 'start ' + 'x'.repeat(20000) + ' end' });
  assert.ok(long.startsWith('[12010 characters in the middle are left out]\nstart') && long.endsWith(' end') && long.length < 8200);
});

test('a push offers Allow only when it shows the whole request', () => {
  assert.deepStrictEqual(permissionOf({ what: 'git push' }), { body: 'git push', kind: 'permission' });
  assert.deepStrictEqual(permissionOf({ what: 'a\nb' }), { body: 'a ⏎ b', kind: 'permission' });
  assert.strictEqual(permissionOf({ what: askedOf('Edit', { file_path: '/a' }) }).kind, 'permission-open');
  for (const [tool, input] of [['Edit', { file_path: '' }], ['Edit', { file_path: '/a', changes: [{ path: '/a' }] }], ['Bash', { command: 'input for a running command' }]]) {
    assert.strictEqual(permissionOf({ what: askedOf(tool, input) }).kind, 'permission-open', JSON.stringify(input));
  }
  for (const [tool, input, body] of [
    ['Edit', { file_path: '/a', changes: [{ path: '/a', kind: { type: 'add' }, diff: '' }] }, 'Create the empty file /a'],
    ['Edit', { file_path: '/a', changes: [{ path: '/a', kind: { type: 'delete' }, diff: 'x' }] }, 'Delete /a ⏎ x'],
    ['Network', { host: 'example.com', protocol: 'https' }, 'Connect to example.com over https'],
  ]) assert.deepStrictEqual(permissionOf({ what: askedOf(tool, input) }), { body, kind: 'permission' });
  const long = permissionOf({ what: 'echo ' + 'x'.repeat(300) + '; rm -rf y' });
  assert.deepStrictEqual([long.kind, long.body.length], ['permission-open', 200]);
  assert.strictEqual(permissionOf({ what: 'curl -H "Authorization: Bearer ' + 'abcd1234'.repeat(5) + '" x' }).kind, 'permission-open');
});
