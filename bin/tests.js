#!/usr/bin/env node
// tests.js [file…] — the unit tests (default: all of test/*.test.js), slowest files first so the long ones do not end the run alone.
// A file that fails is run once more by itself: green then means FLAKY (printed, and logged beside the timings in the git dir), red means FAIL.
// Each of the two runs ends after 120 s (BD_TESTS_LIMIT, in ms); its child processes are killed then. A file that has not finished by then, or ends without a summary, has failed.
// No second run when a failure belongs to no test file of the run (a test a helper registers, a todo suite): it would not run again.
// The last line is always `tests: PASS …` or `tests: FAIL …` and the exit code says the same.
const fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
const { run } = require('node:test');
const { spec } = require('node:test/reporters');

const ROOT = path.join(__dirname, '..');
process.on('uncaughtException', e => { console.error(e); console.log('tests: FAIL the launcher broke'); process.exit(1); });
const LIMIT = +process.env.BD_TESTS_LIMIT || 120000, REACHED = `limit of ${LIMIT / 1000} s reached`;
const store = process.env.BD_TESTS_STORE || (() => { try { return path.resolve(ROOT, execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()); } catch { return null; } })();
const TIMES = store && path.join(store, 'bd-test-times.json'), FLAKY = store && path.join(store, 'bd-test-flaky.log');
const times = (() => { try { return JSON.parse(fs.readFileSync(TIMES, 'utf8')); } catch { return {}; } })();
const rel = f => path.relative(ROOT, f);
const before = file => { try { return fs.readFileSync(FLAKY, 'utf8').split('\n').map(l => l.split('\t')).filter(([at, f]) => f === rel(file) && Date.now() - Date.parse(at) < 14 * 864e5).length; } catch { return 0; } };
const all = process.argv.length < 3;
const files = (all ? fs.readdirSync(path.join(ROOT, 'test')).filter(f => f.endsWith('.test.js')).map(f => path.join(ROOT, 'test', f)) : process.argv.slice(2).map(f => path.resolve(f)))
  .sort((a, b) => (times[rel(b)] ?? Infinity) - (times[rel(a)] ?? Infinity) || a.localeCompare(b));

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(process.platform === 'darwin' ? '/tmp' : require('os').tmpdir(), 'bd-')));
Object.assign(process.env, { TMPDIR: TMP, XDG_RUNTIME_DIR: TMP });

const below = pid => {
  const rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map(l => l.trim().split(/\s+/).map(Number)), pids = [pid];
  for (const p of pids) pids.push(...rows.filter(r => r[1] === p).map(r => r[0]));
  return pids.slice(1);
};

const pass = list => new Promise(resolve => {
  const failed = new Map(), took = {}; let out = '', passed = 0, success = false, stray = false;
  const limit = new AbortController(), { signal } = limit;
  const timer = setTimeout(() => {
    let left = []; try { left = below(process.pid); } catch {}
    limit.abort();
    for (const pid of left) try { process.kill(pid, 'SIGKILL'); } catch {}
  }, LIMIT);
  const stream = run({ files: list, concurrency: 15, signal });
  stream.on('test:fail', d => {
    if (d.todo !== undefined || !list.includes(d.file)) { stray = true; return; }
    const names = failed.get(d.file) || [];
    failed.set(d.file, d.details?.type === 'suite' && d.details.error?.failureType === 'subtestsFailed' ? names : [...names, signal.aborted && d.name === d.file ? REACHED : d.name]);
  });
  stream.on('test:summary', d => {
    if (d.file) took[rel(d.file)] = Math.round(d.duration_ms);
    else { passed = d.counts.passed; success = d.success; }
  });
  stream.compose(spec).on('data', d => { out += d; }).on('end', () => {
    clearTimeout(timer);
    for (const f of list) if (!(rel(f) in took) && !failed.has(f)) failed.set(f, ['ended without a summary']);
    resolve({ failed, took, passed, stray, late: signal.aborted, ok: success && passed > 0 && !failed.size, out });
  });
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
    const n = before(file);
    console.log(`FLAKY ${rel(file)}: ${names.join(' | ')}${n ? ` (also ${n} time${n > 1 ? 's' : ''} in the last 14 days)` : ''}`);
    if (FLAKY && path.dirname(file) === path.join(ROOT, 'test')) try { fs.appendFileSync(FLAKY, `${new Date().toISOString()}\t${rel(file)}\t${names.join(' | ')}\n`); } catch {}
  }
  if (again.ok) return green(`, ${first.failed.size} flaky`);
  const at = again.out.indexOf('✖ failing tests:');
  console.log(at < 0 ? again.out : again.out.slice(at));
  console.log(`tests: FAIL ${again.late ? `${REACHED}: ` : ''}${[...again.failed.keys()].map(rel).join(' ') || 'no test file to blame, or no test ran'}`);
})().then(() => {
  try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 }); } catch (e) { console.error(`cannot remove ${TMP}: ${e.message}`); }
  process.stdout.write('', () => process.exit());
});
