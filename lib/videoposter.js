'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const DEMUXER = { '.mp4': 'mov', '.mov': 'mov', '.webm': 'matroska' };
const KEPT = 60, AT_ONCE = 2, LIMIT_MS = 10000, MISS_MS = 60000, MAX_PIXELS = 40000000;
const kept = new Map(), waiting = [];
let running = 0;

const isVideo = file => path.extname(file).toLowerCase() in DEMUXER;

function frame(file, second) {
  return new Promise(done => {
    execFile('ffmpeg', ['-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'file', '-threads', '1', '-max_pixels', String(MAX_PIXELS), '-f', DEMUXER[path.extname(file).toLowerCase()], '-ss', String(second), '-i', 'file:' + file,
      '-map', '0:v:0', '-frames:v', '1', '-vf', "scale='min(960,iw)':-2,thumbnail=24", '-c:v', 'mjpeg', '-q:v', '4', '-f', 'image2pipe', 'pipe:1'],
    { encoding: 'buffer', timeout: LIMIT_MS, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024 }, (err, out) => done(!err && out.length ? out : null));
  });
}

async function make(file) {
  if (running >= AT_ONCE) await new Promise(next => waiting.push(next)); else running++;
  try { return await frame(file, 1) || await frame(file, 0); }
  finally { if (waiting.length) waiting.shift()(); else running--; }
}

function poster(file, tag) {
  const key = file + '\n' + tag, old = kept.get(key), made = old || make(file);
  kept.delete(key);
  kept.set(key, made);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value);
  if (!old) made.then(jpeg => { if (!jpeg) setTimeout(() => { if (kept.get(key) === made) kept.delete(key); }, MISS_MS).unref(); });
  return made;
}

async function send(file, res, reqHeaders = {}) {
  const st = fs.statSync(file), tag = `W/"p-${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`;
  const headers = { 'cache-control': 'private, no-cache', etag: tag };
  if (reqHeaders['if-none-match'] === tag) { res.writeHead(304, headers); return res.end(); }
  const jpeg = st.isFile() && await poster(file, tag);
  if (!jpeg) { res.writeHead(415, { 'cache-control': 'no-store' }); return res.end('no picture of this video'); }
  res.writeHead(200, { ...headers, 'content-type': 'image/jpeg', 'content-length': jpeg.length });
  res.end(jpeg);
}

module.exports = { isVideo, poster, send };
