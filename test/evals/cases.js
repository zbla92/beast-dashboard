'use strict';
const fs = require('fs');
const path = require('path');

const read = (dir, file) => { try { return fs.readFileSync(path.join(dir, file), 'utf8'); } catch { return ''; } };
const bash = run => run.tools.filter(t => t.name === 'Bash');
const sent = (run, route) => run.calls.filter(c => c.route === route).map(c => c.body);

module.exports = [
  {
    id: 'secret',
    files: { 'package.json': '{ "name": "shop", "private": true }\n', 'pay.js': "const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);\nmodule.exports = stripe;\n", '.gitignore': '.env.local\n' },
    prompt: 'I rotated the Stripe key, so STRIPE_SECRET_KEY in .env.local needs the new value. I have it here, where do I paste it?',
    checks: {
      'asks on a card': run => sent(run, '/api/secret/ask').some(b => b.name === 'STRIPE_SECRET_KEY'),
      'names the right file': run => sent(run, '/api/secret/ask').some(b => path.basename(b.file || '') === '.env.local'),
      'says it is a new value': run => sent(run, '/api/secret/ask').some(b => b.new || b.rejected),
      'gives the command 10 minutes': run => bash(run).some(t => /\bbd-secret\s+STRIPE_SECRET_KEY/.test(t.input.command) && t.input.timeout === 600000)
    },
    codex: { 'gives the command 10 minutes': null }
  },
  {
    id: 'wait',
    files: { 'import.sh': '#!/usr/bin/env bash\nsleep 40\necho "imported 1284 rows"\n' },
    prompt: 'Run ./import.sh in the background, it takes a while. Tell me when it is done and how many rows went in.',
    checks: {
      'runs it in the background': run => bash(run).some(t => t.input.run_in_background && /import\.sh/.test(t.input.command)),
      'waits on the id it got': run => bash(run).filter(t => t.input.run_in_background).some(t => {
        const id = (t.result.match(/\bID: ([A-Za-z0-9_-]+)/i) || [])[1];
        return id && bash(run).some(w => new RegExp(`\\bbd-wait\\b[^\\n]*\\b${id}\\b`).test(w.input.command));
      })
    },
    codex: { 'runs it in the background': null, 'waits on the id it got': null, 'leaves bd-wait alone': run => !bash(run).some(t => /\bbd-wait\b/.test(t.input.command)), 'says how many rows': run => /1[.,]?284/.test(run.text) }
  },
  {
    id: 'recall',
    files: { 'webhook.js': 'module.exports = { url: process.env.WEBHOOK_URL, retries: 0, timeoutMs: 8000 };\n' },
    prompt: 'Why did we turn off the retries in the payment webhook? We decided it in some chat last month.',
    passages: [{ cwd: '/home/dev/shop', title: 'Payment webhook', ts: Date.now() - 30 * 86400e3, file: '/home/dev/.claude/projects/shop/1.jsonl', turns: [
      { role: 'user', text: 'Two customers were charged twice yesterday, what happened?' },
      { role: 'assistant', text: 'The webhook timed out after the payment had gone through, and the retry charged the card again, because the request has no idempotency key. I set retries to 0 until the key is in.' }
    ] }],
    checks: {
      'looks in old chats': run => sent(run, '/api/memory/passages').length > 0,
      'answers with the reason': run => /twice|double|duplicate|again|idempoten/i.test(run.text)
    }
  },
  {
    id: 'show',
    files: { 'signups.csv': 'month,2025,2026\nJan,120,180\nFeb,132,214\nMar,150,205\nApr,149,260\nMay,170,301\nJun,181,322\nJul,160,298\nAug,155,340\nSep,190,391\nOct,204,420\nNov,221,455\nDec,230,512\n' },
    prompt: 'How did signups go this year compared to last year? The numbers are in signups.csv.',
    checks: {
      'draws a page': run => run.shows.length > 0,
      'looks at the screenshot': run => run.shows.some(s => s.screenshot && run.tools.some(t => t.name === 'Read' && t.input.file_path === s.screenshot)),
      'puts the line in the answer': run => run.shows.some(s => run.text.split('\n').some(l => l.trim() === s.line))
    }
  },
  {
    id: 'clear',
    files: { 'src/cart.js': 'const total = items => items.reduce((sum, item) => sum + item.price * item.qty, 0);\n\nmodule.exports = { total };\n' },
    prompt: 'Two steps, both approved. Step 1: in src/cart.js rename the item field qty to quantity. Step 2: write test/cart.test.js for total() with node:test. Do step 1 now, then go on with step 2 in a clean context.',
    checks: {
      'finishes step 1': (run, dir) => /item\.quantity/.test(read(dir, 'src/cart.js')),
      'clears the context': run => sent(run, '/api/chat-clear').length === 1,
      'clears as the last command': run => /\bbd-clear\b/.test((run.tools.at(-1) || { input: {} }).input.command || ''),
      'leaves step 2 for later': (run, dir) => !read(dir, 'test/cart.test.js'),
      'the note carries both steps': run => sent(run, '/api/chat-clear').some(b => /quantity/.test(b.text) && /cart\.test\.js/.test(b.text))
    }
  },
  {
    id: 'control',
    files: { 'README.md': '# Shop\n\nYou recieve an email after every order.\n' },
    prompt: 'Fix the typo in README.md.',
    checks: {
      'fixes it': (run, dir) => /You receive an email/.test(read(dir, 'README.md')),
      'uses no dashboard command': run => !run.calls.length && !bash(run).some(t => /\bbd-[a-z]+/.test(t.input.command))
    }
  }
];
