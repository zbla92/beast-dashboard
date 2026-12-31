'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const cut = (from, to) => appSrc.slice(appSrc.indexOf(from), appSrc.indexOf(to));

test('the ResizeObserver notice is not reported and a real error is', () => {
  const logged = [];
  const ctx = vm.createContext({
    navigator: { sendBeacon: (url, blob) => (logged.push(JSON.parse(blob.parts[0]).msg), true) },
    Blob: class { constructor(parts) { this.parts = parts; } }, window: {}, UI: {}, TERM: {}, $: () => ({ classList: { contains: () => true } }),
    screen: {}, innerWidth: 0, innerHeight: 0, setInterval: () => 0,
  });
  vm.runInContext(cut('let clientLogN =', "window.addEventListener('error'"), ctx);
  const clientLog = vm.runInContext('clientLog', ctx);
  clientLog('ResizeObserver loop completed with undelivered notifications. @ :0');
  clientLog('ResizeObserver loop limit exceeded @ :0');
  clientLog('x is not a function @ app.js:1');
  assert.deepStrictEqual(logged, ['x is not a function @ app.js:1']);
});

test('a conversation cut off on the way is not drawn', async () => {
  const ctx = vm.createContext({
    SAVED: { stale: false }, AbortSignal: {}, window: {}, feat: () => {},
    fetch: async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => { throw new SyntaxError('cut'); } }),
  });
  vm.runInContext(cut('async function api(', 'function toast(') + cut('const NO_TRANSCRIPT =', 'function chatOffline('), ctx);
  assert.strictEqual(await vm.runInContext('transcriptOf', ctx)('claude-app', 40), null);
});
