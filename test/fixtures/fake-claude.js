#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');

if (process.env.FAKE_ARGS) fs.appendFileSync(process.env.FAKE_ARGS, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), config: process.env.CLAUDE_CONFIG_DIR || null, child: process.env.CLAUDE_CODE_CHILD_SESSION || null, other: process.env.CLAUDE_CODE_OTHER || null, window: process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW || null, ...(process.env.FAKE_ENV_SHOW ? { env: Object.fromEntries(process.env.FAKE_ENV_SHOW.split(',').map(k => [k, process.env[k] === undefined ? null : process.env[k]])) } : {}) }) + '\n');
if (process.env.FAKE_TOUCH) fs.writeFileSync(process.env.FAKE_TOUCH, 'x');
if (process.env.FAKE_BROKEN) { process.stderr.write('fake: broken build\n'); process.exit(1); }
if (process.env.FAKE_NO_CONV && process.argv.includes('--resume')) { process.stderr.write(`No conversation found with session ID: ${process.argv[process.argv.indexOf('--resume') + 1]}\n`); process.exit(1); }
const flag = f => process.argv.includes(f) ? process.argv[process.argv.indexOf(f) + 1] : null;
let liveModel = flag('--model') ? 'claude-' + flag('--model') + '-9' : 'fake-model', liveEffort = flag('--effort') || 'high';
let sid = process.argv[process.argv.indexOf(process.argv.includes('--resume') ? '--resume' : '--session-id') + 1];
const emit = o => process.stdout.write(JSON.stringify({ ...o, session_id: sid }) + '\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const waiting = new Map(), inbox = [];
let inited = false, aborted = false, closed = false, busy = Promise.resolve(), n = 0, said = '';

const REPLAY = process.argv.includes('--replay-user-messages');
const NO_UUID = !!process.env.FAKE_NO_UUID;
const seenFile = process.env.FAKE_SEEN, seen = new Set(seenFile && fs.existsSync(seenFile) ? fs.readFileSync(seenFile, 'utf8').split('\n').filter(Boolean) : []);
const remember = uuid => { if (!uuid || seen.has(uuid)) return; seen.add(uuid); if (seenFile) fs.appendFileSync(seenFile, uuid + '\n'); };
const replay = (content, uuid) => { if (REPLAY) emit({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, isReplay: true, uuid: (!NO_UUID && uuid) || 'u' + ++n }); };
const stream = event => emit({ type: 'stream_event', event, parent_tool_use_id: null });
async function say(text) {
  said = said ? said + text : text;
  stream({ type: 'message_start', message: { id: 'm' + ++n } });
  stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
  for (const part of text.match(/.{1,4}/gs) || []) { if (aborted) return; stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: part } }); await sleep(5); }
  emit({ type: 'assistant', message: { content: [{ type: 'text', text }], usage: { input_tokens: 10, cache_read_input_tokens: 4000, cache_creation_input_tokens: 990, output_tokens: 20 } }, parent_tool_use_id: null });
  stream({ type: 'message_stop' });
}
const MOVE_LATE = +process.env.FAKE_MOVE_LATE || 0, TOOL_MS = +process.env.FAKE_TOOL_MS || 1500, ENDS_MS = +process.env.FAKE_ENDS_MS || 300;
let running = null, asked = 0, tasks = [];
const level = () => emit({ type: 'system', subtype: 'background_tasks_changed', tasks: tasks.map(t => ({ task_id: t.id, task_type: t.type, description: t.id + ' work' })) });
async function runTools(names) {
  const calls = names.map((name, i) => ({ id: 'r' + (i + 1), task: 'k' + (i + 1), name: name.replace('&', ''), type: name.startsWith('Agent') ? 'local_agent' : 'local_bash', background: name.endsWith('&') }));
  stream({ type: 'message_start', message: { id: 'm' + ++n } });
  for (const c of calls) { tool(c.id, c.name, { command: 'sleep 9', description: c.id, ...(c.background ? { run_in_background: true } : {}) }); await sleep(+process.env.FAKE_GAP_MS || 0); }
  stream({ type: 'message_stop' });
  for (const c of calls) {
    emit({ type: 'system', subtype: 'task_started', task_id: c.task, tool_use_id: c.id, description: c.task + ' work', is_backgrounded: false, task_type: c.type });
    running = c;
    for (const end = Date.now() + TOOL_MS; Date.now() < end && !c.moved && !aborted;) await sleep(10);
    running = null;
    if (c.moved) await sleep(120);
    if (aborted) return;
    toolResult(c.id, c.moved ? 'Command was manually backgrounded by user with ID: ' + c.task : 'ok');
  }
}
function moveTool(o) {
  if (process.env.FAKE_ARGS) fs.appendFileSync(process.env.FAKE_ARGS, JSON.stringify({ request: o.request }) + '\n');
  if (process.env.FAKE_MOVE_ERROR) return emit({ type: 'control_response', response: { subtype: 'error', request_id: o.request_id, error: process.env.FAKE_MOVE_ERROR } });
  const c = ++asked > MOVE_LATE && running && running.id === o.request.tool_use_id ? running : null;
  if (c) {
    c.moved = true; tasks.push({ id: c.task, type: c.type }); level();
    const wait = () => tool('w1', 'Bash', { command: 'bd-wait ' + c.task });
    if (process.env.FAKE_BDWAIT === 'first') wait();
    if (process.env.FAKE_BDWAIT === 'later') setTimeout(wait, 80);
    setTimeout(() => {
      tasks = tasks.filter(t => t.id !== c.task);
      emit({ type: 'system', subtype: 'task_notification', task_id: c.task, tool_use_id: c.id, status: 'completed', summary: c.task + ' finished' });
      level();
    }, ENDS_MS);
  }
  emit({ type: 'control_response', response: { subtype: 'success', request_id: o.request_id, response: { backgrounded: !!c } } });
}
function tool(id, name, input) { emit({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] }, parent_tool_use_id: null }); }
function toolResult(id, content, isError) { emit({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: !!isError }] }, parent_tool_use_id: null }); }
function ask(request) { const rid = 'req-' + ++n; emit({ type: 'control_request', request_id: rid, request: { subtype: 'can_use_tool', ...request } }); return new Promise(r => waiting.set(rid, r)); }
function done(subtype = 'success', reason = 'completed') { const result = subtype === 'success' ? said : ''; said = ''; emit({ type: 'result', subtype, terminal_reason: reason, duration_ms: 1, is_error: subtype !== 'success', ...(process.env.FAKE_NO_RESULT ? {} : { result }), modelUsage: { 'fake-model': { contextWindow: 1000000 } } }); if (flag('--prompt-suggestions') === 'true') setTimeout(() => suggest(process.env.FAKE_NEXT ?? 'Run the tests'), 30); }
const suggest = text => emit({ type: 'prompt_suggestion', suggestion: text, uuid: 'p' + ++n });

async function turn(text, uuid, content = text) {
  aborted = false;
  remember(uuid);
  if (text === '/clear') {
    emit({ type: 'conversation_reset', new_conversation_id: '00000000-0000-4000-8000-000000000000', trigger: 'clear' });
    sid = process.env.FAKE_CLEAR_ID || 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    emit({ type: 'system', subtype: 'init', model: 'fake-model', claude_code_version: process.env.FAKE_VERSION || '9.9.9', capabilities: ['interrupt_receipt_v1'] });
    replay('<command-name>/clear</command-name>\n            <command-message>clear</command-message>\n            <command-args></command-args>', uuid);
    done(); return;
  }
  if (text === '/compact') {
    emit({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: 1793275200, unifiedWindows: { five_hour: { utilization: 0.07, resetsAt: 1793275200 }, seven_day: { utilization: 0.3, resetsAt: 1793779200 } } } });
    emit({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 5020, post_tokens: 1234 } });
    emit({ type: 'user', message: { role: 'user', content: 'This session is being continued from a previous conversation.' }, isSynthetic: true });
    replay('<local-command-stdout>Compacted </local-command-stdout>');
    replay('<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args></command-args>', uuid);
    done(); return;
  }
  if (/^\/?noecho/.test(text)) await sleep(5); else replay(content, uuid);
  emit({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: 1793275200, unifiedWindows: { five_hour: { utilization: 0.07, resetsAt: 1793275200 }, seven_day: { utilization: 0.3, resetsAt: 1793779200 } } } });
  if (text === 'stray') { await say('Working'); suggest('Too early'); await sleep(50); return done(); }
  if (text === 'crash') { process.stderr.write('boom: fake crash\n'); process.exit(3); }
  if (text === 'signed out') return emit({ type: 'result', subtype: 'success', terminal_reason: 'completed', duration_ms: 1, is_error: true, result: 'Failed to authenticate: this login reached its time limit. Run `claude auth login`' });
  if (text === 'slow') {
    await say('Working');
    tool('t1', 'Bash', { command: 'sleep 1', description: 'Wait a bit' });
    for (let i = 0; i < 40 && !aborted && !inbox.length; i++) await sleep(10);
    toolResult('t1', 'ok');
    if (aborted) return;
    for (const m of inbox) { remember(m.uuid); replay(m.text, m.uuid); }
    if (inbox.length) await say(' got: ' + inbox.splice(0).map(m => m.text).join(', '));
    return aborted ? undefined : done();
  }
  if (text.startsWith('run ')) {
    await runTools(text.slice(4).split(','));
    if (aborted) return;
    for (const m of inbox) { remember(m.uuid); replay(m.text, m.uuid); }
    await say('got: ' + inbox.splice(0).map(m => m.text).join(', '));
    return aborted ? undefined : done();
  }
  if (text === 'askrun') {
    const r = ask({ tool_name: 'Write', display_name: 'Write', tool_use_id: 'tw', input: { file_path: '/tmp/x.txt', content: 'hi' } });
    await runTools(['Agent']);
    if (aborted) return;
    await r;
    return done();
  }
  if (text === 'longtool') {
    for (let i = 1; i <= 12; i++) await say(`Step ${i}: a paragraph of progress so the turn is long enough to scroll.\n\n`);
    tool('t1', 'Agent', { description: 'Review S7 chat move', prompt: 'x' });
    for (let i = 0; i < 2500 && !aborted; i++) await sleep(10);
    toolResult('t1', 'ok');
    return aborted ? undefined : done();
  }
  if (text === 'poison') {
    emit({ type: 'assistant', message: { content: [null] }, parent_tool_use_id: null });
    await say('Echo: poison');
    return done();
  }
  if (text === 'poisonresult') {
    await say('Echo: poisonresult');
    emit({ type: 'result', subtype: 'success', terminal_reason: 'completed', duration_ms: 1, result: said, modelUsage: { a: null, b: null } });
    said = '';
    return;
  }
  if (text === 'die') { await say('Dying'); await sleep(300); process.stderr.write('boom: fake death\n'); process.exit(3); }
  if (text === 'hang' || text === 'noecho-hang') { await say('Thinking'); while (!aborted && !closed) await sleep(10); return; }
  if (text === 'stubborn') { await say('Thinking'); for (const end = Date.now() + 8000; Date.now() < end;) await sleep(10); return; }
  if (text === 'ask') {
    const r = await ask({ tool_name: 'AskUserQuestion', display_name: 'AskUserQuestion', requires_user_interaction: true, tool_use_id: 'tq', input: { questions: [{ question: 'Which color?', header: 'Color', options: [{ label: 'Red', description: '' }, { label: 'Blue', description: '' }], multiSelect: false }] } });
    if (aborted) return;
    await say(r.behavior === 'allow' ? 'answer: ' + JSON.stringify(r.updatedInput.answers) : 'no answer: ' + r.message);
    return done();
  }
  if (text === 'exitplan') {
    const r = await ask({ tool_name: 'ExitPlanMode', display_name: 'ExitPlanMode', requires_user_interaction: true, tool_use_id: 'tp', input: { plan: process.env.FAKE_PLAN || '# Plan\n\n- first step\n- <script>window.PWNED = 1</script>', planFilePath: '/tmp/plan.md' } });
    if (aborted) return;
    await say(r.behavior === 'allow' ? 'plan approved' : 'keep planning: ' + r.message);
    return done();
  }
  if (text === 'agentperm') {
    ask({ tool_name: 'Bash', display_name: 'Bash', tool_use_id: 'ta', agent_id: 'a1', input: { command: 'touch x' } }).then(r => say('agent: ' + r.behavior));
    ask({ tool_name: 'Write', display_name: 'Write', tool_use_id: 'tm', input: { file_path: '/tmp/x.txt', content: 'hi' } });
    return done();
  }
  if (text === 'perm') {
    const r = await ask({ tool_name: 'Write', display_name: 'Write', tool_use_id: 'tw', input: { file_path: '/tmp/x.txt', content: 'hi' }, permission_suggestions: process.env.FAKE_SUGGEST ? JSON.parse(process.env.FAKE_SUGGEST) : [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] });
    tool('tw', 'Write', { file_path: '/tmp/x.txt', content: 'hi' });
    toolResult('tw', r.behavior === 'deny' ? r.message : 'written', r.behavior === 'deny');
    await say(r.behavior === 'deny' ? 'denied: ' + r.message : 'written' + (r.updatedPermissions ? ' ' + JSON.stringify(r.updatedPermissions) : ''));
    return done();
  }
  const dirs = process.argv.flatMap((a, i) => a === '--add-dir' ? [process.argv[i + 1]] : []);
  for (const [, rel, body] of text.matchAll(/^(?:> )?write (\S+?)=(.*)$/gm)) {
    const file = path.join(dirs[dirs.length - 1] || process.cwd(), rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body.replace(/\\n/g, '\n'));
  }
  for (const [, rel, count] of text.matchAll(/^(?:> )?fill (\S+?) (\d+)$/gm)) fs.writeFileSync(path.join(dirs[dirs.length - 1] || process.cwd(), rel), 'x'.repeat(+count));
  if (/^(?:> )?hang turn$/m.test(text)) { await say('Thinking'); while (!aborted && !closed) await sleep(10); return; }
  if (/^(?:> )?fail turn$/m.test(text)) { await say('Could not do it'); return done('error_during_execution', 'model_error'); }
  await say('Echo: ' + text);
  done();
}

const STREAM = process.env.FAKE_STREAM ? fs.readFileSync(process.env.FAKE_STREAM, 'utf8').split('\n').filter(l => l.trim()).map(l => JSON.parse(l)) : null;
const segments = STREAM ? STREAM.reduce((acc, f, i) => { if (i && f.type === 'command_lifecycle' && f.state === 'queued') acc.push([]); acc[acc.length - 1].push(f); return acc; }, [[]]) : [];
const interrupts = [];
const stops = [];
const isEcho = f => f.type === 'user' && f.isReplay === true && !(Array.isArray(f.message && f.message.content) && f.message.content.some(b => b && b.type === 'tool_result'));
async function play(frames, uuid, raw) {
  for (const f of frames) {
    await sleep(+process.env.FAKE_STREAM_MS || 2);
    if (f.type === 'fake_exit') process.exit(3);
    if (f.type === 'fake_sleep') { await sleep(f.ms); continue; }
    if (f.type === 'fake_await' && f.request === 'stop_task') { stops.rid = await new Promise(r => stops.length ? r(stops.shift()) : stops.waiter = r); continue; }
    if (f.type === 'control_response' && /^st-/.test(f.response && f.response.request_id)) { emit({ ...f, response: { ...f.response, request_id: stops.rid } }); continue; }
    if (f.type === 'control_response' && /^int-/.test(f.response && f.response.request_id)) {
      const rid = await new Promise(r => interrupts.length ? r(interrupts.shift()) : interrupts.waiter = r);
      emit({ ...f, response: { ...f.response, request_id: rid } }); continue;
    }
    emit(isEcho(f) ? { ...f, uuid: uuid || f.uuid, message: { ...f.message, content: raw } } : f);
  }
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => {
  buf += d; let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const l = buf.slice(0, i); buf = buf.slice(i + 1); if (!l.trim()) continue;
    const o = JSON.parse(l);
    if (o.type === 'control_response') { const f = waiting.get(o.response.request_id); waiting.delete(o.response.request_id); if (f) f(o.response.response); else if (process.env.FAKE_ARGS) fs.appendFileSync(process.env.FAKE_ARGS, JSON.stringify({ response: o.response }) + '\n'); continue; }
    if (STREAM && o.type === 'control_request' && o.request.subtype === 'interrupt') {
      if (interrupts.waiter) { const w = interrupts.waiter; interrupts.waiter = null; w(o.request_id); } else interrupts.push(o.request_id);
      continue;
    }
    if (STREAM && o.type === 'control_request' && o.request.subtype === 'stop_task') {
      if (process.env.FAKE_ARGS) fs.appendFileSync(process.env.FAKE_ARGS, JSON.stringify({ request: o.request }) + '\n');
      if (process.env.FAKE_STOP_ERROR) { emit({ type: 'control_response', response: { subtype: 'error', request_id: o.request_id, error: process.env.FAKE_STOP_ERROR } }); continue; }
      if (stops.waiter) { const w = stops.waiter; stops.waiter = null; w(o.request_id); } else stops.push(o.request_id);
      continue;
    }
    if (o.type === 'control_request' && o.request.subtype === 'interrupt') {
      aborted = true;
      for (const [rid, f] of waiting) { waiting.delete(rid); emit({ type: 'control_cancel_request', request_id: rid }); f({ behavior: 'deny', message: 'cancelled' }); }
      emit({ type: 'control_response', response: { subtype: 'success', request_id: o.request_id, response: { still_queued: [] } } });
      done('error_during_execution', 'aborted_streaming');
      const later = inbox.filter(m => m.text === 'aside'), ms = inbox.splice(0).filter(m => m.text !== 'aside');
      if (ms.length) { if (!process.env.FAKE_MERGED_ONLY) for (const m of ms.slice(0, -1)) { remember(m.uuid); replay(m.text, m.uuid); } else ms.slice(0, -1).forEach(m => remember(m.uuid)); const next = ms.map(m => m.text).join('\n'); busy = busy.then(() => { busyNow = true; return turn(next, ms[ms.length - 1].uuid); }).finally(() => { busyNow = false; }); }
      for (const m of later) busy = busy.then(() => turn(m.text, m.uuid));
      continue;
    }
    if (o.type === 'control_request' && ['set_model', 'apply_flag_settings', 'get_settings'].includes(o.request.subtype)) {
      const q = o.request;
      if (q.subtype === 'set_model') liveModel = q.model === 'default' ? 'fake-model' : 'claude-' + q.model + '-9';
      if (q.subtype === 'apply_flag_settings') liveEffort = q.settings.effortLevel;
      emit({ type: 'control_response', response: { subtype: 'success', request_id: o.request_id, response: q.subtype === 'get_settings' ? { applied: { model: liveModel, effort: liveEffort } } : q.subtype === 'set_model' ? { model: liveModel } : {} } });
      continue;
    }
    if (o.type === 'control_request' && o.request.subtype === 'background_tasks') { moveTool(o); continue; }
    if (o.type === 'control_request' && o.request.subtype === 'initialize') { emit({ type: 'control_response', response: { subtype: 'success', request_id: o.request_id, response: { commands: [] } } }); continue; }
    if (o.type !== 'user') continue;
    if (STREAM) { const seg = segments.shift() || []; busy = busy.then(() => play(seg, o.uuid, o.message.content)); continue; }
    if (!inited) { inited = true; emit({ type: 'system', subtype: 'init', model: 'fake-model', claude_code_version: process.env.FAKE_VERSION || '9.9.9', capabilities: ['interrupt_receipt_v1'] }); }
    const raw = o.message.content, text = Array.isArray(raw) ? raw[raw.length - 1].text : raw;
    if (process.env.FAKE_INPUT) fs.appendFileSync(process.env.FAKE_INPUT, JSON.stringify(raw) + '\n');
    if (o.uuid && seen.has(o.uuid)) { if (REPLAY) emit({ type: 'user', message: { role: 'user', content: raw }, parent_tool_use_id: null, isReplay: true, uuid: o.uuid }); continue; }
    if (text === 'hook') { emit({ type: 'control_request', request_id: 'h1', request: { subtype: 'hook_callback' } }); continue; }
    if (busyNow && !aborted) { inbox.push({ text, uuid: o.uuid }); continue; }
    busyNow = true;
    busy = busy.then(() => { busyNow = true; return turn(text, o.uuid, raw); }).finally(() => { busyNow = false; });
  }
});
let busyNow = false;
if (process.env.FAKE_TERM_ECHO) process.on('SIGTERM', () => { for (const m of inbox.splice(0)) replay(m.text, m.uuid); process.exit(0); });
process.stdin.on('end', () => { closed = true; busy.then(() => process.exit(0)); });
