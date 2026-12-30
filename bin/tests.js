#!/usr/bin/env node
// tests.js [file…] — the unit tests (default: all of test/*.test.js), slowest files first so the long ones do not end the run alone.
// A file that fails is run once more by itself: green then means FLAKY (printed, and logged beside the timings in the git dir), red means FAIL.
// No second run when a failure belongs to no test file of the run (a test a helper registers, a todo suite): it would not run again.
// The last line is always `tests: PASS …` or `tests: FAIL …` and the exit code says the same.
const fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
const { run } = require('node:test');
const { spec } = require('node:test/reporters');

const ROOT = path.join(__dirname, '..');
process.on('uncaughtException', e => { console.error(e); console.log('tests: FAIL the launcher broke'); process.exit(1); });
const store = (() => { try { return path.resolve(ROOT, execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()); } catch { return null; } })();
const TIMES = store && path.join(store, 'bd-test-times.json'), FLAKY = store && path.join(store, 'bd-test-flaky.log');
const times = (() => { try { return JSON.parse(fs.readFileSync(TIMES, 'utf8')); } catch { return {}; } })();
const rel = f => path.relative(ROOT, f);
const all = process.argv.length < 3;
const files = (all ? fs.readdirSync(path.join(ROOT, 'test')).filter(f => f.endsWith('.test.js')).map(f => path.join(ROOT, 'test', f)) : process.argv.slice(2).map(f => path.resolve(f)))
  .sort((a, b) => (times[rel(b)] ?? Infinity) - (times[rel(a)] ?? Infinity) || a.localeCompare(b));

const pass = list => new Promise(resolve => {
  const failed = new Map(), took = {}; let out = '', passed = 0, success = false, stray = false;
  const stream = run({ files: list, concurrency: 15 });
  stream.on('test:fail', d => {
    if (d.todo !== undefined || !list.includes(d.file)) { stray = true; return; }
    const names = failed.get(d.file) || [];
    failed.set(d.file, d.details?.type === 'suite' && d.details.error?.failureType === 'subtestsFailed' ? names : [...names, d.name]);
  });
  stream.on('test:summary', d => {
    if (d.file) took[rel(d.file)] = Math.round(d.duration_ms);
    else { passed = d.counts.passed; success = d.success; }
  });
  stream.compose(spec).on('data', d => { out += d; }).on('end', () => resolve({ failed, took, passed, stray, ok: success && passed > 0, out }));
});

(async () => {
  process.exitCode = 1;
  const first = await pass(files);
  const green = (flaky = '') => { process.exitCode = 0; console.log(`tests: PASS ${first.passed} passed, ${files.length} files${flaky}`); };
  if (all && TIMES && first.ok) try { fs.writeFileSync(TIMES, JSON.stringify(first.took)); } catch {}
  if (first.ok) return green();
  const again = !first.stray && first.failed.size && first.failed.size <= 5 ? await pass([...first.failed.keys()]) : first;
  for (const [file, names] of first.failed) {
    if (again.failed.has(file)) continue;
    console.log(`FLAKY ${rel(file)}: ${names.join(' | ')}`);
    if (FLAKY && path.dirname(file) === path.join(ROOT, 'test')) try { fs.appendFileSync(FLAKY, `${new Date().toISOString()}\t${rel(file)}\t${names.join(' | ')}\n`); } catch {}
  }
  if (again.ok) return green(`, ${first.failed.size} flaky`);
  const at = again.out.indexOf('✖ failing tests:');
  console.log(at < 0 ? again.out : again.out.slice(at));
  console.log(`tests: FAIL ${[...again.failed.keys()].map(rel).join(' ') || 'no test file to blame, or no test ran'}`);
})();
