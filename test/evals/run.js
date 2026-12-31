#!/usr/bin/env node
'use strict';
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { parseArgs } = require('util');
const { chatPrompt } = require('../../lib/chatprompt');
const { createShows } = require('../../lib/shows');
const cases = require('./cases');

const USAGE = `usage: node test/evals/run.js [--case <id>]... [--model <model>] [--effort <level>] [--samples <n>] [--prompt <file>] [--rules <CLAUDE.md>] [--jobs <n>]

Runs real Claude chats with the prompt of lib/chatprompt.js and checks which bd-* commands they run.
The commands are the installed ones; they talk to a stand-in dashboard, never to the real one.
It uses the limits of the Claude login, so it is not part of bin/check.sh.

  --case      one of ${cases.map(c => c.id).join(', ')} (default: all)
  --model     default: opus
  --samples   runs per case (default: 2)
  --prompt    a file with other prompt text, to compare before and after a change (empty: no prompt)
  --rules     a CLAUDE.md the chat also reads, to see what standing rules change
  --jobs      chats at the same time (default: 4)`;

const LIMIT_MS = 180000;
const BIN = path.join(__dirname, '..', '..', 'bin');

function dashboard(dir, passages) {
  const shows = createShows({ dir: path.join(dir, 'shows') });
  const seen = { calls: [], shows: [] };
  const work = path.join(dir, 'shop');
  const answers = {
    '/api/secret/ask': b => {
      if (b.kind !== 'secret') return { state: 'declined' };
      if (!path.resolve(b.file).startsWith(work + path.sep)) return { state: 'error', error: 'the file must be inside the folder of the chat' };
      fs.writeFileSync(b.file, `${b.name}=eval-placeholder\n`, { mode: 0o600 });
      return { state: 'saved', file: b.file, kept: true };
    },
    '/api/secret/list': () => ({ ok: true, projects: [] }),
    '/api/memory/passages': () => ({ passages }),
    '/api/show': async b => { const s = await shows.add(b); seen.shows.push(s); return s; },
    '/api/chat-clear': () => ({ ok: true })
  };
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', async () => {
      const route = req.url.split('?')[0];
      const reply = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body) + '\n'); };
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        seen.calls.push({ route, body });
        if (!answers[route]) return reply(404, { error: 'not found' });
        reply(200, await answers[route](body));
      } catch (e) { reply(e.status || 500, { error: e.message }); }
    });
  });
  return new Promise(resolve => srv.listen(0, '127.0.0.1', () => resolve({ srv, seen, port: srv.address().port })));
}

function childEnv(dir, port) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('CLAUDE_CODE_') || ['CLAUDECODE', 'CLAUDE_EFFORT', 'CLAUDE_PID', 'TMUX_PANE'].includes(k)) delete env[k];
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'tmux'), '#!/bin/sh\necho claude-eval\n', { mode: 0o755 });
  return { ...env, PATH: `${bin}:${BIN}:${env.PATH}`, TMUX: `${dir}/tmux,0,0`, BEAST_DASH_PORT: String(port) };
}

function chat(o, prompt, cwd, env, log) {
  return new Promise(resolve => {
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--strict-mcp-config', '--setting-sources', 'project',
      '--permission-prompt-tool', 'stdio', '--dangerously-skip-permissions', '--model', o.model, ...(o.effort ? ['--effort', o.effort] : []), '--append-system-prompt', o.prompt ? fs.readFileSync(o.prompt, 'utf8') : chatPrompt()];
    const p = spawn('claude', args, { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const run = { tools: [], text: '', model: null, cost: 0, error: null };
    const out = fs.createWriteStream(log);
    const end = error => {
      if (run.ended) return;
      run.ended = true; run.error = error;
      clearTimeout(limit);
      try { process.kill(-p.pid, 'SIGKILL'); } catch {}
      out.end(() => resolve(run));
    };
    const limit = setTimeout(() => end(`no answer in ${LIMIT_MS / 1000} s`), LIMIT_MS);
    const line = l => {
      out.write(l + '\n');
      const e = (() => { try { return JSON.parse(l); } catch { return {}; } })();
      if (e.type === 'system' && e.subtype === 'init') run.model = e.model;
      if (e.type === 'control_request') return end(`stopped to ask through ${(e.request || {}).tool_name}`);
      const content = !e.parent_tool_use_id && Array.isArray((e.message || {}).content) ? e.message.content : [];
      for (const c of content) {
        if (c.type === 'text' && e.type === 'assistant') run.text += c.text + '\n';
        if (c.type === 'tool_use') run.tools.push({ id: c.id, name: c.name, input: c.input, result: '' });
        const tool = c.type === 'tool_result' && run.tools.find(t => t.id === c.tool_use_id);
        if (tool) tool.result = typeof c.content === 'string' ? c.content : (c.content || []).map(x => x.text || '').join('\n');
      }
      if (e.type === 'result') { run.cost = e.total_cost_usd || 0; end(e.is_error ? String(e.result || e.subtype) : null); }
    };
    let buf = '', err = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', d => { const parts = (buf + d).split('\n'); buf = parts.pop(); for (const l of parts) if (l.trim() && !run.ended) line(l); });
    p.stderr.on('data', d => { err = (err + d).slice(-500); });
    p.stdin.on('error', () => {});
    p.on('error', e => end(e.message));
    p.on('close', code => end(`claude ended with ${code}: ${err.trim()}`));
    p.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: prompt } }) + '\n');
  });
}

async function sample(o, c, n, root) {
  const dir = path.join(root, `${cases.indexOf(c) + 1}-${n}`), work = path.join(dir, 'shop');
  for (const [file, text] of Object.entries(c.files)) {
    fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
    fs.writeFileSync(path.join(work, file), text, { mode: file.endsWith('.sh') ? 0o755 : 0o644 });
  }
  if (o.rules) fs.copyFileSync(o.rules, path.join(work, 'CLAUDE.md'));
  const dash = await dashboard(dir, c.passages || []);
  const started = Date.now();
  const run = await chat(o, c.prompt, work, childEnv(dir, dash.port), path.join(dir, 'chat.jsonl'));
  dash.srv.close();
  Object.assign(run, dash.seen);
  const checks = Object.entries(c.checks).map(([name, check]) => ({ name, ok: !!check(run, work) }));
  const r = { case: c.id, n, model: run.model, error: run.error, log: path.join(dir, 'chat.jsonl'), pass: !run.error && checks.every(x => x.ok), checks, seconds: Math.round((Date.now() - started) / 1000), cost: run.cost };
  console.log(`${r.pass ? 'PASS' : r.error ? 'ERROR' : 'FAIL'} ${c.id} ${n} (${r.seconds} s)${r.error ? ` ${r.error}` : ''}${checks.filter(x => !x.ok).map(x => `\n     missed: ${x.name}`).join('')}`);
  return r;
}

async function main() {
  const { values: o } = parseArgs({ options: { case: { type: 'string', multiple: true }, model: { type: 'string', default: 'opus' }, effort: { type: 'string' }, samples: { type: 'string', default: '2' }, prompt: { type: 'string' }, rules: { type: 'string' }, jobs: { type: 'string', default: '4' }, help: { type: 'boolean', short: 'h' } } });
  if (o.help) return console.log(USAGE);
  const wrong = (o.case || []).filter(id => !cases.some(c => c.id === id));
  if (wrong.length || !(+o.samples > 0) || !(+o.jobs > 0)) { console.error(USAGE); process.exitCode = 2; return; }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chats-'));
  const queue = cases.filter(c => !o.case || o.case.includes(c.id)).flatMap(c => Array.from({ length: +o.samples }, (_, i) => [c, i + 1]));
  const results = [];
  await Promise.all(Array.from({ length: +o.jobs }, async () => { while (queue.length) results.push(await sample(o, ...queue.shift(), root)); }));
  fs.writeFileSync(path.join(root, 'results.json'), JSON.stringify(results, null, 2));
  console.log(`\n${results.filter(r => r.pass).length} of ${results.length} passed · ${results[0].model} · $${results.reduce((sum, r) => sum + r.cost, 0).toFixed(2)} at API prices · ${root}`);
  if (results.some(r => !r.pass)) process.exitCode = 1;
}

main();
