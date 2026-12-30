'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { STATE } = require('./util');

const SIDE = 360;
const SMALL = 48 * 1024;
const KEEP = 2000;
const LARGE = 400 * 1024;
const PARALLEL = 3;
const TIMEOUT = 10000;
const ARGS = ['-v', 'error', '-protocol_whitelist', 'pipe', '-format_whitelist', 'png_pipe,jpeg_pipe,webp_pipe', '-i', 'pipe:0', '-frames:v', '1',
  '-vf', `scale=w='min(${SIDE},iw)':h='min(${SIDE},ih)':force_original_aspect_ratio=increase`, '-c:v', 'libwebp', '-quality', '80', '-f', 'webp', 'pipe:1'];

let dir = path.join(STATE, 'thumbs');
let bin = 'ffmpeg';
const making = new Map();
const failed = new Set();
const waiting = [];
let active = 0;

function init(opts = {}) { if (opts.dir) dir = opts.dir; if (opts.bin) bin = opts.bin; failed.clear(); }

function shrink(file) {
  return new Promise(resolve => {
    let fd; try { fd = fs.openSync(file, 'r'); } catch { return resolve({}); }
    const p = spawn(bin, ARGS, { stdio: [fd, 'pipe', 'ignore'], timeout: TIMEOUT, killSignal: 'SIGKILL' });
    fs.closeSync(fd);
    const chunks = [];
    p.stdout.on('data', c => chunks.push(c));
    p.on('error', () => resolve({}));
    p.on('close', code => resolve(code === 0 && chunks.length ? { data: Buffer.concat(chunks) } : { unreadable: code !== null }));
  });
}

function prune() {
  const all = fs.readdirSync(dir).map(n => path.join(dir, n));
  if (all.length <= KEEP) return;
  const byAge = all.map(f => ({ f, at: fs.statSync(f).mtimeMs })).sort((a, b) => a.at - b.at);
  for (const { f } of byAge.slice(0, all.length - KEEP * 0.9)) fs.rmSync(f, { force: true });
}

async function make(file, out) {
  if (active >= PARALLEL) await new Promise(resolve => waiting.push(resolve));
  else active++;
  try {
    const { data, unreadable } = await shrink(file);
    if (unreadable || data?.length > LARGE) failed.add(out);
    if (!data || data.length > LARGE) return null;
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${out}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, out);
    prune();
    return out;
  } catch { return null; } finally {
    const next = waiting.shift();
    if (next) next(); else active--;
  }
}

async function of(file) {
  if (/\.gif$/i.test(file)) return null;
  let st; try { st = fs.statSync(file); } catch { return null; }
  if (!st.isFile() || st.size <= SMALL) return null;
  const out = path.join(dir, crypto.createHash('sha1').update(`${file}\0${st.size}\0${st.mtimeMs}`).digest('hex') + '.webp');
  if (failed.has(out)) return null;
  if (fs.existsSync(out)) return out;
  if (!making.has(out)) making.set(out, make(file, out).finally(() => making.delete(out)));
  return making.get(out);
}

module.exports = { init, of };
