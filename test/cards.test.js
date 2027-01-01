const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '..', 'public');
const rules = fs.readdirSync(dir).filter(f => f.endsWith('.css')).flatMap(file =>
  [...fs.readFileSync(path.join(dir, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]+)\{([^{}]*)\}/g)]
    .map(m => ({ file, selectors: m[1].trim().split(/,(?![^(]*\))/).map(s => s.trim()), body: m[2] })));
const tinted = body => /(^|;)\s*background(-color)?\s*:[^;]*var\(--card-(fill|tint)/.test(body);
const backdrop = body => /(^|;)\s*backdrop-filter\s*:(?!\s*none)/.test(body);
const classes = selector => selector.replace(/\([^)]*\)/g, '').split(/[\s>+~]+/).pop().match(/\.[\w-]+/g) || [];
const shared = rules.find(r => r.file === 'f-cards.css' && r.selectors.includes('.tile') && backdrop(r.body));
const EXCEPT = ['.ckp-file'];

test('a card with the card tint has a backdrop', () => {
  const covered = new Set([...shared.selectors, ...EXCEPT]);
  const bare = rules.filter(r => tinted(r.body) && !backdrop(r.body))
    .flatMap(r => r.selectors.filter(s => !classes(s).some(c => covered.has(c))).map(s => `${r.file}: ${s}`));
  assert.deepStrictEqual(bare, [], 'add these to the card selector in public/f-cards.css');
});
