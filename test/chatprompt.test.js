'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { chatPrompt } = require('../lib/chatprompt');

test('Codex gets no rule about bd-wait or the Bash timeout, and runs bd-secret itself', () => {
  const prompt = chatPrompt('', true, true);
  assert.doesNotMatch(prompt, /bd-wait|Bash call|AskUserQuestion/);
  assert.match(prompt, /Run them yourself in your shell, never tell the user to run them/);
  assert.match(prompt, /ask with request_user_input/);
  assert.match(prompt, /name that file with `--file` in the first call/);
});

test('Claude keeps bd-wait, the timeout and its own question tool', () => {
  const prompt = chatPrompt('', true);
  assert.match(prompt, /run `bd-wait <task-id>`/);
  assert.match(prompt, /Give the Bash call a timeout of 600000 ms; exit code 5/);
  assert.match(prompt, /ask with AskUserQuestion/);
  assert.doesNotMatch(prompt, /that request is the permission/);
});
