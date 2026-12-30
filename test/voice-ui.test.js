'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const part = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));
const src = [part('const h = (tag', 'const esc = '), part('const WHISPER = ', 'function renameDialog')].join('\n');
const settled = () => new Promise(r => setImmediate(r));

class El {
  constructor(tag) {
    Object.assign(this, { nodeType: 1, tagName: tag, kids: [], parentElement: null, dataset: {}, style: {}, on: {}, value: '', offsetHeight: 40, clientWidth: 90, clientHeight: 44 });
    const names = new Set();
    Object.defineProperty(this, 'className', { get: () => [...names].join(' '), set: v => { names.clear(); for (const c of v.split(' ')) if (c) names.add(c); } });
    this.classList = { contains: c => names.has(c), add: c => names.add(c), remove: c => names.delete(c), toggle: (c, on) => (on ? names.add(c) : names.delete(c)) };
  }
  get isConnected() { let el = this; while (el.parentElement) el = el.parentElement; return el.tagName === 'body'; }
  get nextElementSibling() { const all = this.parentElement.kids; return all[all.indexOf(this) + 1] || null; }
  setAttribute(k, v) { this[k] = v; }
  addEventListener(type, fn) { this.on[type] = fn; }
  dispatchEvent() {}
  append(...nodes) { for (const n of nodes) { if (n instanceof El) { n.remove(); n.parentElement = this; } this.kids.push(n); } }
  replaceChildren(...nodes) { for (const k of this.kids) if (k instanceof El) k.parentElement = null; this.kids = []; this.append(...nodes); }
  after(n) { n.remove(); const all = this.parentElement.kids; all.splice(all.indexOf(this) + 1, 0, n); n.parentElement = this.parentElement; }
  remove() { if (this.parentElement) this.parentElement.kids.splice(this.parentElement.kids.indexOf(this), 1); this.parentElement = null; }
  closest() { return this.parentElement; }
  getClientRects() { return [1]; }
  focus() {}
  setSelectionRange() {}
  getContext() { return new Proxy({}, { get: (o, k) => o[k] ?? (() => {}) }); }
  find(cls) { for (const k of this.kids) if (k instanceof El) { const hit = k.classList.contains(cls) ? k : k.find(cls); if (hit) return hit; } return null; }
  querySelector(sel) { return this.find(sel.slice(1)); }
}

const boot = ({ whisper = true } = {}) => {
  const body = new El('body'), line = new El('div'), box = new El('textarea'), timers = [], frames = new Map(), uploads = [], toasts = [], asks = [], recorders = [], heard = [], audio = [];
  body.append(line); line.append(box);
  let frame = 0;
  class Recorder {
    static isTypeSupported() { return true; }
    constructor(stream) { Object.assign(this, { stream, state: 'inactive', mimeType: 'audio/webm' }); recorders.push(this); }
    start() { this.state = 'recording'; }
    stop() { if (this.state === 'inactive') throw new Error('InvalidStateError'); this.state = 'inactive'; }
    talk(text) { this.ondataavailable({ data: new Blob([text.repeat(3000)]) }); }
    flush(text) { this.talk(text); this.onstop?.(); }
  }
  class Recognition {
    constructor() { heard.push(this); }
    start() { if (this.live) throw new Error('InvalidStateError'); this.live = true; }
    stop() { this.live = false; }
    abort() { this.live = false; }
    say(text) { this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] }); }
  }
  class Audio {
    constructor() { Object.assign(this, { state: 'suspended', currentTime: 0, destination: {}, waiting: [] }); audio.push(this); }
    resume() { return new Promise((ok, fail) => this.waiting.push(fail)); }
    close() { this.state = 'closed'; for (const fail of this.waiting) fail(new Error('AudioContext is closed')); }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createAnalyser() { return { getFloatTimeDomainData: buf => buf.fill(.2) }; }
  }
  const ctx = vm.createContext({
    Blob, Event, Intl, Float32Array, performance, toast: m => { toasts.push(m); }, ico: () => null, $: () => body, gl: s => [s], saveDraft() {}, loadDraft: () => '',
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ color: '#56b6f2' }),
    document: { body, activeElement: null, createElement: tag => new El(tag), createTextNode: t => t, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {} },
    navigator: { mediaDevices: { getUserMedia: () => new Promise((ok, fail) => asks.push({ allow() { const track = { stop() { this.stopped = true; } }; ok({ getTracks: () => [track] }); return track; }, deny: () => fail(Object.assign(new Error('no'), { name: 'NotAllowedError' })) })) } },
    setTimeout: fn => timers.push(fn), clearTimeout: id => { if (id) timers[id - 1] = null; }, setInterval: () => 0, clearInterval() {},
    requestAnimationFrame: fn => { frames.set(++frame, fn); return frame; }, cancelAnimationFrame: id => frames.delete(id),
    fetch: async (url, o = {}) => {
      if (url.startsWith('/api/transcribe?')) { const text = (await o.body.text())[0]; uploads.push(text); return { ok: true, json: async () => ({ text: 'text ' + text }) }; }
      return { ok: true, json: async () => ({ ok: whisper, loaded: true }) };
    },
  });
  Object.assign(ctx, { window: ctx, MediaRecorder: Recorder, SpeechRecognition: Recognition, AudioContext: Audio });
  vm.runInContext(src + ';this.voiceButton = voiceButton;', ctx);
  const mic = ctx.voiceButton(box, 'claude-a');
  const bar = () => line.kids.find(k => k !== box && !k.classList.contains('leaving'));
  return {
    box, body, bar, uploads, toasts, asks, recorders, heard, audio, frames,
    start: async () => { await settled(); mic.on.pointerdown({ preventDefault() {} }); await settled(); },
    press: async cls => { bar().find(cls).on.click(); await settled(); },
    timers: async () => { for (const fn of timers.splice(0)) fn?.(); await settled(); },
    paint: () => { const [[id, fn]] = frames; frames.delete(id); fn(100 * id); },
  };
};
const recording = v => v.body.classList.contains('recording');
const record = async v => { await v.start(); const track = v.asks.at(-1).allow(); await settled(); const mr = v.recorders.at(-1); mr.onstart(); return { track, mr }; };

test('Done sends the recording once and puts the text in the message box', async () => {
  const v = boot(), { track, mr } = await record(v);
  v.paint(); v.paint();
  assert.strictEqual(v.frames.size, 1);
  await v.press('recbar-stop');
  assert.strictEqual(v.frames.size, 0);
  mr.flush('a'); await settled(); await settled();
  assert.deepStrictEqual(v.uploads, ['a']);
  assert.strictEqual(v.box.value, 'text a ');
  assert.ok(track.stopped && !recording(v));
});

test('Cancel throws the recording away and frees the microphone, and the next recording has only its own sound', async () => {
  const v = boot(), { track, mr } = await record(v);
  mr.talk('a');
  await v.press('recbar-x');
  assert.ok(track.stopped && mr.state === 'inactive' && v.audio.every(a => a.state === 'closed'));
  assert.ok(!recording(v) && !v.bar());
  assert.strictEqual(v.frames.size, 0);
  const next = await record(v);
  mr.flush('a'); await settled();
  assert.ok(recording(v) && v.bar() && v.frames.size === 1);
  next.mr.talk('b');
  await v.press('recbar-stop');
  next.mr.onstop(); await settled(); await settled();
  assert.deepStrictEqual(v.uploads, ['b']);
  assert.strictEqual(v.box.value, 'text b ');
  assert.deepStrictEqual(v.toasts, []);
});

test('Cancel while the microphone question is open: a late answer changes nothing', async () => {
  for (const answer of ['allow', 'deny']) {
    const v = boot();
    await v.start(); await v.press('recbar-x');
    const next = await record(v), late = v.asks[0][answer]();
    await settled();
    if (late) assert.ok(late.stopped);
    assert.ok(recording(v) && !next.track.stopped && v.recorders.length === 1);
    await v.press('recbar-x');
    assert.ok(next.track.stopped && !recording(v));
    assert.deepStrictEqual([v.uploads, v.toasts, v.box.value], [[], [], '']);
  }
});

test('Cancel before the recorder starts or after Done was pressed sends nothing', async () => {
  const early = boot();
  await early.start(); early.asks[0].allow(); await settled();
  await early.press('recbar-x');
  early.recorders[0].onstart(); early.recorders[0].flush('a'); await settled();
  assert.deepStrictEqual([early.uploads, early.frames.size, early.box.value], [[], 0, '']);
  await record(early);
  early.recorders[0].onstart();
  assert.strictEqual(early.frames.size, 1);

  const v = boot(), { track, mr } = await record(v);
  await v.press('recbar-stop'); await v.press('recbar-x');
  assert.ok(track.stopped && !recording(v) && !v.bar());
  const next = await record(v);
  next.mr.talk('b');
  mr.flush('a'); await settled(); await settled();
  assert.ok(recording(v) && v.bar() && !next.track.stopped);
  assert.deepStrictEqual([v.uploads, v.box.value], [[], '']);
});

test('Cancel with the browser\'s speech recognition drops what was said, also a late result', async () => {
  const v = boot({ whisper: false });
  await v.start();
  const [first] = v.heard;
  first.say('one');
  await v.press('recbar-x');
  first.say('late'); await v.timers();
  assert.ok(!first.live && !recording(v));
  assert.strictEqual(v.box.value, '');
  await v.start();
  first.say('late'); first.onend?.({ target: first });
  v.heard.at(-1).say('two');
  await v.press('recbar-stop'); await v.timers();
  assert.strictEqual(v.box.value, 'two ');
  assert.deepStrictEqual([v.uploads, v.toasts], [[], []]);
});
