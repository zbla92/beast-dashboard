'use strict';
FEAT.qr = (() => {
  const CHECK_BYTES = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24];
  const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10];
  const QUIET = 4;
  const MASKS = [
    (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, x => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => x * y % 2 + x * y % 3 === 0,
    (x, y) => (x * y % 2 + x * y % 3) % 2 === 0, (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0,
  ];
  const bitsOf = (n, count) => Array.from({ length: count }, (_, i) => n >>> (count - 1 - i) & 1);
  const times = (a, b) => { let r = 0; for (let i = 7; i >= 0; i--) r = r << 1 ^ (r >>> 7) * 0x11d ^ (b >>> i & 1) * a; return r; };
  const remainder = (n, count, poly) => { let r = n; for (let i = 0; i < count; i++) r = r << 1 ^ (r >>> count - 1) * poly; return r; };

  function alignments(version) {
    if (version === 1) return [];
    const count = Math.floor(version / 7) + 2, step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
    return [6, ...Array.from({ length: count - 1 }, (_, i) => version * 4 + 10 - i * step).reverse()];
  }

  function wholeBytes(version) {
    const count = Math.floor(version / 7) + 2;
    const modules = (16 * version + 128) * version + 64 - (version > 1 ? (25 * count - 10) * count - 55 : 0) - (version > 6 ? 36 : 0);
    return Math.floor(modules / 8);
  }

  function checkBytes(data, count) {
    let divisor = [...Array(count - 1).fill(0), 1], root = 1;
    for (let i = 0; i < count; i++) {
      divisor = divisor.map((d, j) => times(d, root) ^ (divisor[j + 1] || 0));
      root = times(root, 2);
    }
    let rest = Array(count).fill(0);
    for (const b of data) {
      const factor = b ^ rest[0];
      rest = [...rest.slice(1), 0].map((r, i) => r ^ times(divisor[i], factor));
    }
    return rest;
  }

  function codewords(bytes, version) {
    const total = wholeBytes(version), blocks = BLOCKS[version - 1], check = CHECK_BYTES[version - 1], room = total - blocks * check;
    const bits = [0, 1, 0, 0, ...bitsOf(bytes.length, version < 10 ? 8 : 16), ...[...bytes].flatMap(b => bitsOf(b, 8))];
    bits.push(...Array(Math.min(4, room * 8 - bits.length)).fill(0));
    while (bits.length % 8) bits.push(0);
    const data = Array.from({ length: bits.length / 8 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).join(''), 2));
    for (let pad = 0xec; data.length < room; pad ^= 0xfd) data.push(pad);
    const short = Math.floor(room / blocks), longFrom = blocks - room % blocks;
    const parts = [];
    for (let i = 0, at = 0; i < blocks; i++) { const len = short + (i >= longFrom ? 1 : 0); parts.push(data.slice(at, at + len)); at += len; }
    const checks = parts.map(p => checkBytes(p, check)), out = [];
    for (let i = 0; i <= short; i++) for (const p of parts) if (i < p.length) out.push(p[i]);
    for (let i = 0; i < check; i++) for (const c of checks) out.push(c[i]);
    return out;
  }

  function penalty(grid) {
    const size = grid.length, rows = grid.map(r => r.join('')), cols = grid.map((_, x) => grid.map(r => r[x]).join(''));
    let score = 0;
    for (const line of [...rows, ...cols]) {
      for (const [run] of line.matchAll(/0{5,}|1{5,}/g)) score += run.length - 2;
      score += [...line.matchAll(/(?=10111010000|00001011101)/g)].length * 40;
    }
    for (let y = 1; y < size; y++) for (let x = 1; x < size; x++) if (grid[y][x] === grid[y - 1][x] && grid[y][x] === grid[y][x - 1] && grid[y][x] === grid[y - 1][x - 1]) score += 3;
    const dark = rows.join('').replaceAll('0', '').length, all = size * size;
    return score + Math.floor(Math.abs(dark * 20 - all * 10) / all) * 10;
  }

  function matrix(text) {
    const bytes = new TextEncoder().encode(text);
    const version = BLOCKS.findIndex((n, i) => (wholeBytes(i + 1) - n * CHECK_BYTES[i]) * 8 >= 4 + (i < 9 ? 8 : 16) + bytes.length * 8) + 1;
    if (!version) throw new Error('Too long for a QR code');
    const size = version * 4 + 17, grid = Array.from({ length: size }, () => Array(size).fill(null));
    const put = (x, y, on) => { if (x >= 0 && y >= 0 && x < size && y < size) grid[y][x] = on ? 1 : 0; };

    for (let i = 0; i < size; i++) { put(6, i, i % 2 === 0); put(i, 6, i % 2 === 0); }
    for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const far = Math.max(Math.abs(x), Math.abs(y)); put(cx + x, cy + y, far !== 2 && far !== 4); }
    const at = alignments(version), last = size - 7;
    for (const cx of at) for (const cy of at) if (!(cx === 6 && cy === 6 || cx === 6 && cy === last || cx === last && cy === 6)) for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) put(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
    if (version > 6) bitsOf(version << 12 | remainder(version, 12, 0x1f25), 18).reverse().forEach((b, i) => { const far = size - 11 + i % 3, near = Math.floor(i / 3); put(far, near, b); put(near, far, b); });

    const format = (g, mask) => {
      const bits = bitsOf((mask << 10 | remainder(mask, 10, 0x537)) ^ 0x5412, 15).reverse();
      bits.forEach((b, i) => {
        const near = i < 6 ? i : i < 8 ? i + 1 : 14 - i;
        if (i < 8) { g[near][8] = b; g[8][size - 1 - i] = b; } else { g[8][i === 8 ? 7 : near] = b; g[size - 15 + i][8] = b; }
      });
      g[size - 8][8] = 1;
    };
    format(grid, 0);

    const free = grid.map(r => r.map(v => v === null)), bits = codewords(bytes, version).flatMap(b => bitsOf(b, 8));
    let next = 0;
    for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
      if (right === 6) right = 5;
      for (let i = 0; i < size; i++) for (const x of [right, right - 1]) { const y = up ? size - 1 - i : i; if (free[y][x]) grid[y][x] = bits[next++] || 0; }
    }
    const masked = MASKS.map((flip, mask) => { const g = grid.map((r, y) => r.map((v, x) => free[y][x] && flip(x, y) ? 1 - v : v)); format(g, mask); return g; });
    const scores = masked.map(penalty);
    return masked[scores.indexOf(Math.min(...scores))];
  }

  function svg(text) {
    const grid = matrix(text), side = grid.length + QUIET * 2;
    const dark = grid.flatMap((r, y) => r.map((v, x) => v ? `M${x + QUIET} ${y + QUIET}h1v1h-1z` : '')).join('');
    return `<svg viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${side}v${side}H0z"/><path fill="#000" d="${dark}"/></svg>`;
  }

  return { matrix, svg };
})();
