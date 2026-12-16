const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const start = appSrc.indexOf('function voiceButton');
const src = appSrc.slice(start, appSrc.indexOf('\n}\n', start) + 3);
const boot = stored => {
  const store = { ...stored };
  const ctx = {
    window: { SpeechRecognition: function SpeechRecognition() {} },
    navigator: {},
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; } },
    h: () => ({ classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {} }),
    ico: () => null,
    WHISPER: { ok: false },
    document: { addEventListener() {}, removeEventListener() {} },
  };
  vm.runInNewContext(src + ';this.voiceButton = voiceButton;', ctx);
  return { mic: ctx.voiceButton({}, '_new'), store };
};

test('a new chat starts in English and leaves nothing behind for the next one', () => {
  const { mic, store } = boot({ 'bd.vlang._new': 'sr' });
  mic.moveLang('claude-a');
  assert.deepStrictEqual(store, { 'bd.vlang._new': 'sr' });
});
