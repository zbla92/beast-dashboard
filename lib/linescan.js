'use strict';
const crypto = require('crypto');
const fs = require('fs');
const { run, eachLine } = require('./util');

const INLINE = 256 * 1024;
const MARK = 1024;

function markAt(file, end) {
  const buf = Buffer.alloc(Math.min(MARK, end)); const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buf, 0, buf.length, end - buf.length); } finally { fs.closeSync(fd); }
  return crypto.createHash('sha1').update(buf).digest('base64');
}

function lastNewline(file, size) {
  const fd = fs.openSync(file, 'r');
  try {
    const step = 64 * 1024; const buf = Buffer.alloc(step);
    for (let end = size; end > 0; end -= step) {
      const start = Math.max(0, end - step); const n = fs.readSync(fd, buf, 0, end - start, start);
      const i = buf.subarray(0, n).lastIndexOf(10);
      if (i >= 0) return start + i + 1;
    }
    return 0;
  } finally { fs.closeSync(fd); }
}

async function scanNew(file, from, to, { grep = '/usr/bin/grep', ere, re }, hit) {
  if (!from && to > INLINE) {
    const end = lastNewline(file, to);
    const r = await run(grep, ['-oabE', '--', ere, file], { timeout: 60000, env: { ...process.env, LC_ALL: 'C' } });
    if (r.ok || r.code === 1) {
      for (const line of r.stdout.split('\n')) {
        const c = line.indexOf(':'); if (c < 0) continue;
        const off = +line.slice(0, c); if (off < end) hit(line.slice(c + 1), off);
      }
      return end;
    }
  }
  return eachLine(file, from, to, (line, at) => { for (const m of line.matchAll(re)) hit(m[0], at + m.index); });
}

module.exports = { scanNew, markAt };
