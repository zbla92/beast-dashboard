'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const A = require('../lib/analytics');

const ROOT = path.join(__dirname, 'fixtures', 'analytics');
const expected = JSON.parse(fs.readFileSync(path.join(ROOT, 'expected.json'), 'utf8'));
const KPI_IDS = ['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'K8'];
const ALARM_IDS = Array.from({ length: 13 }, (_, i) => `A${i + 1}`);

const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const templates = id => typeof A.ALARMS[id].text === 'string' ? [A.ALARMS[id].text] : Object.values(A.ALARMS[id].text);
const pattern = t => new RegExp(`^${t.split(/\{\w+\}/).map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+')}$`);

test('KPIS lists K1 to K8 in order with a known unit and whole decimals', () => {
  assert.deepStrictEqual(A.KPIS.map(k => k.id), KPI_IDS);
  for (const k of A.KPIS) {
    assert.ok(A.UNITS.includes(k.unit), k.id);
    assert.ok(typeof k.label === 'string' && k.label.length > 0, k.id);
    assert.ok(Number.isInteger(k.decimals) && k.decimals >= 0, k.id);
  }
});

test('every KPI has thresholds with good at or below watch', () => {
  assert.deepStrictEqual(Object.keys(A.THRESHOLDS), KPI_IDS);
  for (const [id, t] of Object.entries(A.THRESHOLDS)) {
    assert.ok(Number.isFinite(t.good) && Number.isFinite(t.watch), id);
    assert.ok(t.good <= t.watch, id);
  }
  assert.ok(A.THRESHOLDS.K8.hours > 0);
});

test('ALARMS lists A1 to A13 with a known level and text templates', () => {
  assert.deepStrictEqual(Object.keys(A.ALARMS), ALARM_IDS);
  for (const id of ALARM_IDS) {
    assert.ok(A.LEVELS.includes(A.ALARMS[id].level), id);
    const list = templates(id);
    assert.ok(list.length > 0, id);
    for (const t of list) assert.ok(typeof t === 'string' && t.length > 0, id);
  }
});

test('window, retention and scan limits are positive numbers', () => {
  for (const group of [A.WINDOW, A.KEEP, A.SCAN, A.LOGS, A.DRILL, A.COLD]) {
    for (const [k, v] of Object.entries(group)) assert.ok(Number.isFinite(v) && v > 0, k);
  }
  assert.ok(A.WINDOW.baselineWeeks < A.WINDOW.weeks);
  assert.ok(A.DRILL.days <= A.DRILL.maxDays && A.DRILL.maxDays <= A.KEEP.days);
  assert.ok(A.KEEP.days <= A.LOGS.days);
  assert.ok(A.KEEP.days >= A.WINDOW.days * A.WINDOW.weeks);
  assert.strictEqual(A.ALARM_LIMITS.compacts, A.COMPACTS);
  assert.deepStrictEqual(Object.values(A.FILES).sort(), ['analytics.json', 'limits-log.jsonl', 'session-log.jsonl']);
});

test('the guard block pattern reads the hook name and the command', () => {
  const m = 'PreToolUse:Bash hook error: ["/home/user/hooks/write-guard.sh"]: blocked'.match(A.GUARD_BLOCK);
  assert.strictEqual(m[1], 'Bash');
  assert.strictEqual(m[2], '"/home/user/hooks/write-guard.sh"');
  assert.strictEqual('<tool_use_error>Blocked: no'.match(A.GUARD_BLOCK), null);
});

test('every fixture json file parses and every jsonl line parses', () => {
  const files = walk(ROOT);
  const jsonl = files.filter(f => f.endsWith('.jsonl'));
  const json = files.filter(f => f.endsWith('.json'));
  assert.ok(jsonl.length > 10 && json.length > 10);
  for (const f of json) assert.doesNotThrow(() => JSON.parse(fs.readFileSync(f, 'utf8')), f);
  for (const f of jsonl) {
    fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).forEach((line, i) => assert.doesNotThrow(() => JSON.parse(line), `${f}:${i + 1}`));
  }
});

test('fixture hooks: one script is not executable and one configured script is missing', () => {
  const hooks = path.join(ROOT, 'home', 'hooks');
  assert.strictEqual(fs.statSync(path.join(hooks, 'push-guard.sh')).mode & 0o111, 0);
  assert.notStrictEqual(fs.statSync(path.join(hooks, 'write-guard.sh')).mode & 0o111, 0);
  assert.ok(!fs.existsSync(path.join(ROOT, 'home', 'old-hooks', 'notify.sh')));
  for (const rel of Object.values(expected.config.accounts)) assert.ok(fs.existsSync(path.join(ROOT, rel, 'settings.json')), rel);
  assert.ok(fs.existsSync(path.join(ROOT, expected.config.state)));
});

test('expected.json reports K1 to K8 in contract shape', () => {
  assert.deepStrictEqual(expected.kpis.map(k => k.id), KPI_IDS);
  assert.strictEqual(expected.window.days, A.WINDOW.days);
  for (const [i, k] of expected.kpis.entries()) {
    assert.strictEqual(k.label, A.KPIS[i].label);
    assert.strictEqual(k.unit, A.KPIS[i].unit);
    assert.ok(A.STATUSES.includes(k.status), k.id);
    assert.strictEqual(k.series.length, A.WINDOW.weeks, k.id);
    assert.strictEqual(k.series[k.series.length - 1], k.status === 'nodata' ? null : k.value, k.id);
    assert.strictEqual(k.series[k.series.length - 2], k.prev, k.id);
    assert.ok(k.parts && typeof k.parts === 'object', k.id);
    assert.ok(k.byAccount && typeof k.byAccount === 'object', k.id);
    if (k.id !== 'K1') assert.strictEqual(k.baseline, null, k.id);
  }
});

test('expected.json statuses follow the thresholds', () => {
  for (const k of expected.kpis) {
    if (k.status === 'nodata') continue;
    const t = A.THRESHOLDS[k.id];
    const x = k.id === 'K1' ? (k.value / k.baseline - 1) * 100 : k.value;
    const want = x <= t.good ? 'good' : x <= t.watch ? 'watch' : 'bad';
    assert.strictEqual(k.status, want, k.id);
  }
});

test('expected.json alarms use known ids, levels, refs and templates, sorted bad first then by id', () => {
  assert.ok(expected.alarms.length > 0);
  for (const a of expected.alarms) {
    assert.ok(ALARM_IDS.includes(a.id), a.id);
    assert.strictEqual(a.level, A.ALARMS[a.id].level, a.id);
    assert.ok(a.ref === null || A.REF_KINDS.includes(a.ref.kind), a.id);
    assert.ok(Number.isInteger(a.count) && a.count >= 1, a.id);
    assert.ok(a.since === null || Number.isInteger(a.since), a.id);
    assert.ok(templates(a.id).some(t => pattern(t).test(a.text)), a.text);
  }
  const key = a => [A.LEVELS.indexOf(a.level), Number(a.id.slice(1)), a.ref ? a.ref.id : '', a.text];
  const cmp = (x, y) => {
    const a = key(x), b = key(y);
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
    return 0;
  };
  assert.deepStrictEqual([...expected.alarms].sort(cmp), expected.alarms);
  assert.strictEqual(new Set(expected.alarms.map(a => a.text)).size, expected.alarms.length);
});
