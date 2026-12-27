'use strict';
// whisper/server.py picks the engine: Parakeet for English on a CPU, Whisper for everything else. The Python packages are fakes.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn, spawnSync } = require('node:child_process');

const SERVER = path.join(__dirname, '..', 'whisper', 'server.py');
const skip = spawnSync('python3', ['--version']).status === 0 ? false : 'no python3';

const FAKES = {
  'av.py': 'def open(*a, **kw): pass\n',
  'ctranslate2.py': "import os\ndef get_cuda_device_count(): return int(os.environ['FAKE_GPUS'])\n",
  'huggingface_hub.py': "import os\ndef hf_hub_download(repo, name, **kw):\n    if os.environ.get('FAKE_NO_MODEL'): raise OSError('not downloaded')\n    return name\n",
  'sherpa_onnx.py': `from types import SimpleNamespace as NS
class Stream:
    def accept_waveform(self, rate, audio): self.audio = audio
class OfflineRecognizer:
    @classmethod
    def from_transducer(cls, **kw): return cls()
    def create_stream(self): return Stream()
    def decode_stream(self, s): s.result = NS(text=' parakeet %d ' % len(s.audio))
`,
  'faster_whisper/__init__.py': `from types import SimpleNamespace as NS
def decode_audio(f, sampling_rate): return [0] * 32000
class WhisperModel:
    def __init__(self, name, device, compute_type): print('LOADED', name, device, compute_type, flush=True)
    def detect_language(self, audio, vad_filter): return 'en', 1, [('en', 1.0)]
    def transcribe(self, audio, language, **kw): return [NS(text=' whisper ')], NS(language=language, language_probability=1, duration=2)
`,
  'faster_whisper/vad.py': `def VadOptions(**kw): return kw
def get_speech_timestamps(audio, options): return [1, 2]
def collect_chunks(audio, speech, max_duration): return [[0] * 3, [0] * 4], []
`,
};

const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });

async function boot(t, env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-engine-'));
  fs.mkdirSync(path.join(dir, 'faster_whisper'));
  for (const [name, text] of Object.entries(FAKES)) fs.writeFileSync(path.join(dir, name), text);
  const port = await freePort();
  const child = spawn('python3', [SERVER], { env: { PATH: process.env.PATH, PYTHONPATH: dir, PYTHONDONTWRITEBYTECODE: '1', WHISPER_PORT: String(port), ...env } });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    try { await fetch(url + '/health'); break; } catch { assert.ok(i < 100 && child.exitCode === null, log); await new Promise(r => setTimeout(r, 50)); }
  }
  return {
    log: () => log,
    health: async () => (await fetch(url + '/health')).json(),
    say: async query => (await fetch(`${url}/transcribe${query}`, { method: 'POST', body: 'audio' })).json(),
  };
}

test('on a CPU English goes to Parakeet and Whisper loads on the first other language', { skip }, async t => {
  const s = await boot(t, { FAKE_GPUS: '0', WHISPER_FIXES: 'parakeet 3=>bird 3' });
  assert.equal((await s.health()).model, 'parakeet-tdt-0.6b-v2');
  const { took, ...english } = await s.say('?lang=en');
  assert.deepEqual(english, { text: 'bird 3 parakeet 4', lang: 'en', prob: null, secs: 2 });
  assert.equal(typeof took, 'number');
  assert.doesNotMatch(s.log(), /LOADED/);
  assert.equal((await s.say('?lang=sr')).text, 'whisper');
  await s.say('?lang=sr');
  assert.equal(s.log().match(/LOADED large-v3-turbo cpu int8/g).length, 1);
});

test('with an NVIDIA GPU everything stays on Whisper, loaded at the start', { skip }, async t => {
  const s = await boot(t, { FAKE_GPUS: '1' });
  assert.equal((await s.health()).model, 'large-v3-turbo');
  assert.match(s.log(), /LOADED large-v3-turbo cuda float16/);
  assert.equal((await s.say('?lang=en')).text, 'whisper');
});

test('WHISPER_ENGINE=whisper keeps a CPU on Whisper', { skip }, async t => {
  const s = await boot(t, { FAKE_GPUS: '0', WHISPER_ENGINE: 'whisper' });
  assert.equal((await s.say('?lang=en')).text, 'whisper');
});

test('a CPU without the Parakeet model falls back to Whisper', { skip }, async t => {
  const s = await boot(t, { FAKE_GPUS: '0', FAKE_NO_MODEL: '1' });
  assert.match(s.log(), /no Parakeet/);
  assert.equal((await s.say('?lang=en')).text, 'whisper');
});
