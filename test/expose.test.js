const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const expose = require('../lib/expose');
const { plan } = expose;

const IP = '100.64.0.1';
const port = (port, proc, addr = '127.0.0.1') => ({ port, proc, addr, pid: port * 10, loopback: addr === '127.0.0.1' || addr === '::1', wildcard: false });
function snap({ ports, exposures = [] }) {
  return { ports, sessions: [{ project: 'app', ports: ports.filter(p => p.loopback) }], external: [], containers: [{ state: 'running', project: 'app', ports: [{ host: 11211, hostIp: '127.0.0.1' }] }], exposures };
}
const none = new Map();
const fwd = (port, pid) => ({ port, pid, bind: IP, target: '127.0.0.1:' + port });

test('a dev server is forwarded; databases, caches and Chrome debug ports are not', () => {
  const s = snap({ ports: [port(5173, 'node'), port(5432, 'postgres'), port(5433, 'docker-proxy'), port(11211, 'docker-proxy'), port(9371, 'headless_shell'), port(6400, 'redis-server')] });
  assert.deepStrictEqual(plan(s, IP, { auto: true, manualPorts: none, deny: [] }).spawn, [[5173, '127.0.0.1']]);
});

test('ports in exposeDeny are not auto-forwarded and their running forward is stopped', () => {
  const s = snap({ ports: [port(5173, 'node'), port(3003, 'node')], exposures: [fwd(3003, 77)] });
  const r = plan(s, IP, { auto: true, manualPorts: none, deny: [3003] });
  assert.deepStrictEqual(r.spawn, [[5173, '127.0.0.1']]);
  assert.deepStrictEqual(r.kill, [77]);
});

test('turning auto off stops every auto forward but keeps manual ones', () => {
  const s = snap({ ports: [port(5173, 'node'), port(8000, 'python3')], exposures: [fwd(5173, 1), fwd(8000, 2)] });
  const r = plan(s, IP, { auto: false, manualPorts: new Map([[8000, '127.0.0.1']]), deny: [] });
  assert.deepStrictEqual(r, { spawn: [], kill: [1] });
});

test('a manual forward of a denied port is honoured', () => {
  const s = snap({ ports: [port(5432, 'postgres')] });
  assert.deepStrictEqual(plan(s, IP, { auto: true, manualPorts: new Map([[5432, '127.0.0.1']]), deny: [] }).spawn, [[5432, '127.0.0.1']]);
});

test('an auto forward whose target stopped listening is dropped', () => {
  const s = snap({ ports: [], exposures: [fwd(5173, 9)] });
  assert.deepStrictEqual(plan(s, IP, { auto: true, manualPorts: none, deny: [] }).kill, [9]);
});

test('socat forwards the dashboard did not start are left alone', () => {
  const s = snap({ ports: [port(5173, 'node')], exposures: [{ port: 5433, pid: 5, bind: '127.0.0.1', target: '10.0.0.9:5432' }, { port: 7000, pid: 6, bind: IP, target: '10.0.0.9:7000' }] });
  assert.deepStrictEqual(plan(s, IP, { auto: false, manualPorts: none, deny: [] }).kill, []);
});

test('debugger ports are never auto-exposed and inspector flags are recognised', () => {
  assert.deepStrictEqual(expose.debugPorts('node --inspect server.js'), [9229]);
  assert.deepStrictEqual(expose.debugPorts('node --inspect-brk=127.0.0.1:9333 app.js'), [9333]);
  assert.deepStrictEqual(expose.debugPorts('chrome --remote-debugging-port=9555'), [9555]);
  assert.deepStrictEqual(expose.debugPorts('node server.js'), []);
});

test('ours without an ip accepts only tailnet binds forwarding to the same loopback port', () => {
  assert.ok(expose.ours({ port: 3000, bind: '100.64.1.2', target: '127.0.0.1:3000' }, null));
  assert.ok(!expose.ours({ port: 5433, bind: '127.0.0.1', target: '10.0.0.9:5432' }, null));
  assert.ok(!expose.ours({ port: 3000, bind: '192.168.1.5', target: '127.0.0.1:3000' }, null));
});

test('the address for a phone is one that tailscale serves over https, not one it serves over http', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-serve-')), PATH = process.env.PATH;
  t.after(() => { process.env.PATH = PATH; fs.rmSync(dir, { recursive: true, force: true }); });
  process.env.PATH = dir + ':' + PATH;
  const web = (...ports) => Object.fromEntries(ports.map(p => [`box.tail1.ts.net:${p}`, { Handlers: { '/': { Proxy: 'http://127.0.0.1:8787' } } }]));
  const http = { HTTP: true }, https = { HTTPS: true };
  for (const [status, address] of [
    [{ TCP: { 80: http }, Web: web(80) }, null],
    [{ TCP: { 80: http, 8443: https }, Web: web(80, 8443) }, 'https://box.tail1.ts.net:8443'],
    [{ TCP: { 80: http, 443: https }, Web: web(80, 443) }, 'https://box.tail1.ts.net'],
    [{ Web: web(443) }, null], [{}, null],
  ]) {
    fs.writeFileSync(path.join(dir, 'tailscale'), `#!/bin/sh\necho '${JSON.stringify(status)}'\n`, { mode: 0o755 });
    assert.strictEqual(await expose.httpsAddress(8787), address, JSON.stringify(status.TCP));
  }
});

test('the Node inspector port is not auto-forwarded and a bad exposeDeny value is ignored', () => {
  const s = snap({ ports: [port(5173, 'node'), port(9229, 'node')] });
  assert.deepStrictEqual(plan(s, IP, { auto: true, manualPorts: none, deny: 42 }).spawn, [[5173, '127.0.0.1']]);
});
