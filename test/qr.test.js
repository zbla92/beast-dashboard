const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = { FEAT: {}, TextEncoder, Error };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'f-qr.js'), 'utf8'), ctx);
const { matrix, svg } = ctx.FEAT.qr;
const LINK = 'beastdash://pair?address=https%3A%2F%2Fbox.tail1.ts.net&code=ABCD-2345';

test('the codes are the ones that jsQR reads and python-qrcode draws the same', () => {
  for (const [text, size, hash] of [['A', 21, 'bc9009ae87ca68f1'], [LINK, 37, '866abde6792e1d6e'], ['x'.repeat(150), 49, '9782fa7f0642d3e6'], ['x'.repeat(230), 61, '99b4e60cf19fca2f'], ['x'.repeat(412), 77, '1545cdf36ca5be9f']]) {
    const m = matrix(text);
    assert.deepStrictEqual([m.length, crypto.createHash('sha256').update(m.map(r => r.join('')).join('\n')).digest('hex').slice(0, 16)], [size, hash], `${text.length} characters`);
  }
  assert.throws(() => matrix('x'.repeat(413)), /Too long/);
});

test('the picture is black on white with a white edge of four modules, whatever the theme', () => {
  const out = svg(LINK);
  assert.ok(out.startsWith('<svg viewBox="0 0 45 45" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h45v45H0z"/><path fill="#000" d="M4 4h1v1h-1z'));
  const at = [...out.matchAll(/M(\d+) (\d+)h1/g)].flatMap(m => [Number(m[1]), Number(m[2])]);
  assert.deepStrictEqual([Math.min(...at), Math.max(...at)], [4, 40]);
  assert.ok(!out.includes('beastdash'));
});
