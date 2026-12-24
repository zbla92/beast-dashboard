'use strict';
// Client of beast-recall (recall/, Rust): one child process that holds the text of every chat in memory and searches it.
// The protocol is in docs/guide/memory.md. Every call resolves to null when there is no answer, so callers can fall back.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const BIN = path.join(__dirname, '..', 'recall', 'target', 'release', 'beast-recall');
const SYNC_MS = 30000;
const FIRST_SYNC_MS = 3000;
const MAX_FAILS = 3;
const LIMITS = { sync: 180000, query: 10000, find: 10000, chats: 10000, places: 10000, stats: 10000 };

function offReason(env, bin) {
  if (env.BD_RECALL === 'node') return 'BD_RECALL=node';
  if (env.BD_TEST === '1' && env.BD_RECALL !== 'rust') return 'BD_TEST=1';
  return fs.existsSync(bin) ? null : 'binary missing (bin/recall-build.sh)';
}

function createRecall({ state, roots, skip = () => [], bin = BIN, env = process.env, limits = {}, log = console.error }) {
  const timeouts = { ...LIMITS, ...limits };
  let off = offReason(env, bin), child = null, ready = false, syncing = null, fails = 0, lastError = null, last = null, seq = 0, timer = null;
  const waiting = new Map();

  function fail(why) {
    lastError = why; fails++; ready = false;
    const c = child; child = null;
    if (c) { try { c.kill('SIGKILL'); } catch {} }
    const lost = [...waiting.values()]; waiting.clear();
    for (const w of lost) w(null);
    if (fails >= MAX_FAILS && !off) { off = `${fails} failures in a row, last: ${why}`; log(`recall: off until restart (${off})`); }
    else log(`recall: ${why}`);
  }

  function start() {
    fs.mkdirSync(state, { recursive: true, mode: 0o700 });
    const c = spawn(bin, ['--state', state], { stdio: ['pipe', 'pipe', 'inherit'] });
    child = c; let chunks = [];
    c.stdout.on('data', d => {
      if (child !== c) return;
      let from = 0, at;
      while ((at = d.indexOf(10, from)) >= 0) {
        chunks.push(d.subarray(from, at)); from = at + 1;
        const line = Buffer.concat(chunks).toString('utf8'); chunks = [];
        let r; try { r = JSON.parse(line); } catch { return fail('unreadable output'); }
        const w = waiting.get(r.id); if (w) w(r);
      }
      if (from < d.length) chunks.push(d.subarray(from));
    });
    c.stdin.on('error', () => {});
    c.on('error', e => { if (child === c) fail(e.message); });
    c.on('exit', (code, sig) => { if (child === c) fail(`exited ${code ?? sig}`); });
  }

  function send(cmd, o) {
    if (off) return Promise.resolve(null);
    return new Promise(resolve => {
      const id = ++seq;
      const clock = setTimeout(() => fail(`no answer to "${cmd}" in ${timeouts[cmd]} ms`), timeouts[cmd]);
      waiting.set(id, r => {
        clearTimeout(clock); waiting.delete(id);
        if (!r) return resolve(null);
        fails = 0;
        if (!r.ok) { lastError = r.error; return resolve(null); }
        resolve(r);
      });
      try { if (!child) start(); child.stdin.write(JSON.stringify({ ...o, id, cmd }) + '\n'); } catch (e) { fail('spawn/write: ' + e.message); }
    });
  }

  function sync() {
    if (!syncing) {
      syncing = send('sync', { roots: roots(), skip: skip() }).then(r => {
        if (r) { ready = true; last = { files: r.files, messages: r.messages, at: Date.now() }; }
        return r;
      }).finally(() => { syncing = null; });
    }
    return syncing;
  }

  async function search(cmd, o) {
    if (off || !ready) { if (!off) sync(); return null; }
    if (syncing) await Promise.race([syncing, new Promise(r => setTimeout(r, timeouts[cmd]).unref())]);
    if (syncing || off || !ready) return null;
    return send(cmd, o);
  }
  const query = o => search('query', o);
  const find = (q, o = {}) => search('find', { ...o, q });
  const chats = (q, o = {}) => search('chats', { ...o, q });
  const places = (file, q) => search('places', { file, q });

  function begin() {
    log(off ? `recall: off (${off})` : `recall: rust (${bin})`);
    if (off) return;
    setTimeout(sync, FIRST_SYNC_MS).unref();
    timer = setInterval(sync, SYNC_MS); timer.unref();
  }
  function stop() {
    clearInterval(timer);
    const c = child; child = null; ready = false; off = 'stopped';
    if (c) c.stdin.end();
  }
  function status() { return { mode: off ? 'off' : 'rust', reason: off, ready, files: last ? last.files : 0, messages: last ? last.messages : 0, syncedAt: last ? last.at : null, lastError }; }

  return { sync, query, find, chats, places, status, begin, stop };
}

module.exports = { createRecall, BIN };
