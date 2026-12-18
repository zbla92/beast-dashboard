#!/usr/bin/env node
'use strict';
const fs = require('fs');

const frames = fs.readFileSync(process.env.FAKE_CODEX_FLOW, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(f => f.dir === 'send' || f.dir === 'recv');
const log = line => { if (process.env.FAKE_CODEX_LOG) fs.appendFileSync(process.env.FAKE_CODEX_LOG, line + '\n'); };
const ids = new Map();
let at = 0, buf = '';

function emit() {
  while (at < frames.length && frames[at].dir === 'recv') {
    const msg = { ...frames[at++].msg };
    if (!msg.method && ids.has(msg.id)) msg.id = ids.get(msg.id);
    process.stdout.write(JSON.stringify(msg) + '\n');
  }
}

function matches(expected, got) {
  if (expected.method) return got.method === expected.method;
  return !got.method && got.id === expected.id;
}

function onLine(line) {
  log(line);
  const got = JSON.parse(line);
  if (got.method === 'config/read') return process.stdout.write(JSON.stringify({ id: got.id, result: { config: {} } }) + '\n');
  const next = frames[at];
  if (!next || next.dir !== 'send' || !matches(next.msg, got)) return;
  if (got.id !== undefined && next.msg.method) ids.set(next.msg.id, got.id);
  at++;
  emit();
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', d => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line) onLine(line); }
});
process.stdin.on('end', () => process.exit(0));
emit();
