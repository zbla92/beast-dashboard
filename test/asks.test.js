const test = require('node:test');
const assert = require('node:assert');
const { asksOf } = require('../lib/asks');

const TABLE = [
  ['a question at the end', 'The build is green.\n\nShould I merge it?', 'Should I merge it?'],
  ['only the sentence that asks', 'The build is green. Two tests were slow. Should I merge it?', 'Should I merge it?'],
  ['a version number does not split the sentence', 'Done. Should I release 1.2.0 now?', 'Should I release 1.2.0 now?'],
  ['a question and one more line', 'Which one do you want?\n- the small one\n- the big one', 'Which one do you want?'],
  ['a question, then a summary', 'Should I merge it?\n\nWhat changed:\n- the cart\n- the total', null],
  ['a question that is answered in the same line', 'Why did it fail? Because the port was taken.', null],
  ['a question, then a short remark in the same line', 'Done.\n\nShould I clean up now? I would keep the worktrees.', 'Should I clean up now?'],
  ['a bold question, then a short remark', 'Done.\n\n**Should I clean up now?** If you say yes, it takes a minute.', 'Should I clean up now?'],
  ['a question and a short remark in another language', 'Gotovo.\n\nHoćeš oboje? Dok ne potvrdiš, ne diram ništa.', 'Hoćeš oboje?'],
  ['a question, then a long explanation', `Is it fast? ${'It reads the file once. '.repeat(12)}`, null],
  ['a heading-like question with its answer', 'What changed? Three files.', null],
  ['a question only in a fenced block','This is the log:\n```\nContinue?\n```', null],
  ['a question only in an indented fence with a language', 'This is the log:\n   ~~~sh\nContinue?\n~~~', null],
  ['a fence that never closes', 'This is the log:\n```\nContinue?', null],
  ['a fence inside a longer fence', '````md\n```\na\n```\nContinue?\n````\nAll done.', null],
  ['a question only in a quote', 'The page says:\n> Are you sure?\n\nI left it alone.', null],
  ['a question before a code block', 'Should I run this?\n\n```\nrm -r dist\n```', 'Should I run this?'],
  ['bold', '**Should I merge it?**', 'Should I merge it?'],
  ['bold in the middle of the line', 'All green. **Should I merge it?**', 'Should I merge it?'],
  ['a code mark and a bracket at the end', 'It is ready (should I run `npm start`?)', 'It is ready (should I run `npm start`?'],
  ['a list item', '1. Should I merge it?', 'Should I merge it?'],
  ['a polite offer', 'All done.\n\nWant me to also update the docs?', 'Want me to also update the docs?'],
  ['another language', 'Gotovo je. Želiš li da pustim testove?', 'Želiš li da pustim testove?'],
  ['a full-width mark', '完了しました。\nマージしますか？', 'マージしますか？'],
  ['the last of two questions', 'Should I merge it?\nOr wait for the review?', 'Or wait for the review?'],
  ['a question mark in a link', 'See https://example.com/?q=a for more.', null],
  ['no question', 'All done.', null],
  ['only a mark', 'Hm\n\n**', null],
  ['empty', '', null],
  ['null', null, null],
  ['undefined', undefined, null],
];

for (const [name, text, asks] of TABLE) test(`asksOf: ${name}`, () => assert.strictEqual(asksOf(text), asks));

test('a long question is cut to 120 characters', () => {
  const asks = asksOf(`Should I ${'really '.repeat(40)}merge it?`);
  assert.strictEqual(asks.length, 120);
  assert.ok(asks.startsWith('Should I really') && asks.endsWith('…'));
});

test('a very long line is read at once', () => {
  const at = Date.now();
  asksOf('a'.repeat(200000) + ' ' + '* '.repeat(100000) + 'x');
  asksOf('. '.repeat(100000) + '?');
  asksOf('*'.repeat(100000) + 'x?');
  assert.ok(Date.now() - at < 2000);
});
