#!/usr/bin/env node
// stress-load.js <port> <server pid> — the load half of bin/stress.sh.
'use strict';
const fs = require('fs');
const http = require('http');
const net = require('net');
const { execFileSync } = require('child_process');

const [port, pid] = process.argv.slice(2).map(Number);
const PATHS = ['/', '/f-all.js', '/f-all.css', '/api/version', '/api/state', '/api/plans?v=2'];
const CONCURRENCY = 20, LOAD_MS = 10000, ROUNDS = 3, STREAMS = 50, BROKEN = 30, FD_SLACK = 3;
const failures = new Map();
const fail = what => failures.set(what, (failures.get(what) || 0) + 1);

const openFiles = () => process.platform === 'linux'
  ? fs.readdirSync(`/proc/${pid}/fd`).length
  : execFileSync('lsof', ['-n', '-P', '-a', '-p', String(pid), '-d', '0-99999', '-F', 'f'], { encoding: 'utf8' }).split('\n').filter(l => l.startsWith('f')).length;
const rssMB = () => (process.platform === 'linux'
  ? Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'))[1])
  : Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' }))) / 1024;
const tick = () => new Promise(r => setTimeout(r, 100));

async function until(done, limit) {
  const end = Date.now() + limit;
  while (!done()) {
    if (Date.now() > end) return false;
    await tick();
  }
  return true;
}

async function settledFiles() {
  let last = 0, same = 0, low = Infinity;
  await until(() => {
    const n = openFiles();
    same = n === last ? same + 1 : 0;
    last = n;
    low = Math.min(low, n);
    return same >= 10;
  }, 5000);
  return same >= 10 ? last : low;
}

const request = (path, agent) => new Promise(resolve => {
  const req = http.get({ host: '127.0.0.1', port, path, agent, headers: { 'accept-encoding': 'gzip' } }, res => {
    res.on('error', e => { fail(`GET ${path} ${e.code || e.message}`); resolve(); });
    res.on('end', () => { if (res.statusCode !== 200) fail(`GET ${path} -> ${res.statusCode}`); resolve(); });
    res.resume();
  });
  req.setTimeout(10000, () => req.destroy(new Error('timeout')));
  req.on('error', e => { fail(`GET ${path} ${e.code || e.message}`); resolve(); });
});

async function load() {
  const agent = new http.Agent({ keepAlive: true });
  const times = [], start = performance.now();
  let next = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (performance.now() - start < LOAD_MS) {
      const at = performance.now();
      await request(PATHS[next++ % PATHS.length], agent);
      times.push(performance.now() - at);
    }
  }));
  const seconds = (performance.now() - start) / 1000;
  agent.destroy();
  times.sort((a, b) => a - b);
  return { count: times.length, rate: times.length / seconds, p95: times[Math.floor(times.length * 0.95)] };
}

const stream = () => new Promise(resolve => {
  const req = http.get({ host: '127.0.0.1', port, path: '/api/events', agent: false }, res => {
    if (res.statusCode !== 200) fail(`GET /api/events -> ${res.statusCode}`);
    res.on('error', () => {});
    res.once('data', () => resolve(req.socket));
  });
  req.setTimeout(10000, () => { fail('GET /api/events timeout'); req.destroy(); resolve(null); });
  req.on('error', e => { fail(`GET /api/events ${e.code || e.message}`); resolve(null); });
});

const half = text => new Promise(resolve => {
  const socket = net.connect(port, '127.0.0.1', () => socket.write(text, () => resolve(socket)));
  socket.on('error', e => { fail(`connect ${e.code || e.message}`); resolve(null); });
});

async function burst(before) {
  const host = `Host: 127.0.0.1:${port}\r\n`;
  const sockets = (await Promise.all([
    ...Array.from({ length: STREAMS }, stream),
    ...Array.from({ length: BROKEN }, () => half(`GET /api/state HTTP/1.1\r\n${host}`)),
    ...Array.from({ length: BROKEN }, () => half(`POST /api/hook HTTP/1.1\r\n${host}content-type: application/json\r\ncontent-length: 1000\r\n\r\n{"a":`)),
  ])).filter(Boolean);
  let peak = 0;
  if (!await until(() => (peak = Math.max(peak, openFiles())) >= before + sockets.length, 5000)) fail('the server did not hold every connection of a burst');
  const early = (await Promise.all(Array.from({ length: BROKEN }, () => half(`GET /api/state HTTP/1.1\r\n${host}\r\n`)))).filter(Boolean);
  [...sockets, ...early].forEach((s, i) => i % 2 ? s.resetAndDestroy() : s.destroy());
  return { dropped: sockets.length + early.length, peak };
}

(async () => {
  const agent = new http.Agent();
  for (const path of PATHS) await request(path, agent);
  (await stream())?.destroy();
  const files = await settledFiles(), rss = rssMB();

  const { count, rate, p95 } = await load();

  let dropped = 0, peak = 0;
  for (let i = 0; i < ROUNDS; i++) {
    const b = await burst(files);
    dropped += b.dropped;
    peak = Math.max(peak, b.peak);
  }

  let after = 0;
  const back = await until(() => (after = openFiles()) <= files + FD_SLACK, 10000);
  await request('/api/version', agent);
  const rssAfter = rssMB();
  const errors = [...failures.values()].reduce((a, b) => a + b, 0);

  console.log(`      requests     ${count} in ${LOAD_MS / 1000}s, ${rate.toFixed(0)}/s, ${CONCURRENCY} at a time`);
  console.log(`      p95 latency  ${p95.toFixed(1)} ms`);
  console.log(`      errors       ${errors}`);
  console.log(`      RSS          ${rss.toFixed(0)} MB before, ${rssAfter.toFixed(0)} MB after`);
  console.log(`      dropped      ${dropped} connections in ${ROUNDS} bursts`);
  console.log(`      open files   ${files} before, ${peak} at the peak, ${after} after`);
  for (const [what, n] of [...failures].slice(0, 5)) console.log(`FAIL  ${n} x ${what}`);
  console.log(back ? 'ok    open files are back to the start' : `FAIL  open files stayed at ${after}, started at ${files}`);
  process.exit(errors || !back ? 1 : 0);
})().catch(e => { console.log(`FAIL  ${e.message}`); process.exit(1); });
