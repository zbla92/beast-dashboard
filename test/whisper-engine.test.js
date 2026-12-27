'use strict';
// whisper/server.py hears the language and picks the engine: on a CPU Parakeet for English, TinyASR for Serbian and Whisper
// for everything else; on a GPU always Whisper. The Python packages are fakes, and the "audio" is the text that was said.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn, spawnSync } = require('node:child_process');

const WHISPER = path.join(__dirname, '..', 'whisper');
const skip = spawnSync('python3', ['--version']).status === 0 ? false : 'no python3';

const FAKES = {
  'av.py': 'def open(*a, **kw): pass\n',
  'ctranslate2.py': "import os\ndef get_cuda_device_count(): return int(os.environ['FAKE_GPUS'])\n",
  'huggingface_hub.py': "import os\ndef hf_hub_download(repo, name, **kw):\n    if os.environ.get('FAKE_NO_PARAKEET'): raise OSError('not downloaded')\n    return name\n",
  'tinyasr.py': `import os
NAME = 'tinyasr'
def load(threads):
    if os.environ.get('FAKE_NO_TINYASR'): raise OSError('not downloaded')
    return ['instance']
def transcribe(instances, chunks, lang): return ' '.join(f'tinyasr {lang} {c}' for c in chunks if c != 'unclear')
`,
  'sherpa_onnx.py': `from types import SimpleNamespace as NS
SURE = {'english': [0, -0.1], 'mumbled english': [-0.18], 'srpski': [-0.4, -0.8], 'srpski commit': [-0.25], 'deutsch': [-0.6], 'unclear': [-0.5]}
class Stream:
    def accept_waveform(self, rate, audio): self.audio = audio
class OfflineRecognizer:
    @classmethod
    def from_transducer(cls, **kw): return cls()
    def create_stream(self): return Stream()
    def decode_stream(self, s): s.result = NS(text=f' parakeet {s.audio} ', ys_log_probs=SURE[s.audio])
`,
  'faster_whisper/__init__.py': `from types import SimpleNamespace as NS
HEARD = {'english': [('en', 0.97), ('hr', 0.02)], 'mumbled english': [('en', 0.6), ('hr', 0.2), ('bs', 0.2)], 'srpski': [('en', 0.4), ('hr', 0.3), ('bs', 0.3)], 'deutsch': [('de', 0.9), ('en', 0.05)]}
def decode_audio(f, sampling_rate): return f.read().decode().ljust(32000)
class WhisperModel:
    def __init__(self, name, device, compute_type): print('LOADED', name, device, compute_type, flush=True)
    def detect_language(self, audio, vad_filter): return None, None, HEARD[audio.strip()]
    def transcribe(self, audio, language, **kw): return [NS(text=f' whisper {language} {audio.strip()} ')], NS()
`,
  'faster_whisper/vad.py': `def VadOptions(**kw): return kw
def get_speech_timestamps(audio, options): return [audio.strip()] if audio.strip() != 'silence' else []
def collect_chunks(audio, speech, max_duration): return speech, []
`,
};

const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });

async function boot(t, env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-engine-'));
  fs.mkdirSync(path.join(dir, 'faster_whisper'));
  for (const name of ['server.py', 'parakeet.py']) fs.copyFileSync(path.join(WHISPER, name), path.join(dir, name));
  for (const [name, text] of Object.entries(FAKES)) fs.writeFileSync(path.join(dir, name), text);
  const port = await freePort();
  const child = spawn('python3', [path.join(dir, 'server.py')], { env: { PATH: process.env.PATH, PYTHONDONTWRITEBYTECODE: '1', WHISPER_PORT: String(port), ...env } });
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
    say: async (audio, query = '') => { const { took, ...reply } = await (await fetch(`${url}/transcribe${query}`, { method: 'POST', body: audio })).json(); assert.equal(typeof took, 'number', JSON.stringify(reply)); return reply; },
  };
}

test('on a CPU English goes to Parakeet and Serbian to TinyASR, heard from the audio, without loading Whisper', { skip }, async t => {
  const s = await boot(t, { FAKE_GPUS: '0', WHISPER_FIXES: 'parakeet=>bird' });
  assert.equal((await s.health()).model, 'parakeet-tdt-0.6b-v2');
  assert.deepEqual(await s.say('english'), { text: 'bird english', lang: 'en', prob: null, secs: 2 });
  assert.deepEqual(await s.say('srpski'), { text: 'tinyasr sr_latn srpski', lang: 'sr', prob: null, secs: 2 });
  assert.deepEqual(await s.say('silence'), { text: '', lang: 'en', prob: null, secs: 2 });
  assert.doesNotMatch(s.log(), /LOADED/);
});

for (const FAKE_GPUS of ['0', '1']) {
  test(`lang=en from a client without a language choice does not force English (${FAKE_GPUS} GPUs)`, { skip }, async t => {
    const s = await boot(t, { FAKE_GPUS });
    assert.equal((await s.say('srpski', '?lang=en')).lang, 'sr');
    assert.equal((await s.say('english', '?lang=en')).lang, 'en');
    assert.equal((await s.say('english', '?lang=sr')).lang, 'sr');
    assert.equal((await s.say('srpski', '?lang=en&redo=1')).lang, 'en');
  });
}

test('a close call names the other language', { skip }, async t => {
  const cpu = await boot(t, { FAKE_GPUS: '0' });
  assert.equal((await cpu.say('mumbled english')).hint, 'sr');
  const mixed = await cpu.say('srpski commit');
  assert.deepEqual([mixed.lang, mixed.hint], ['sr', 'en']);
  const gpu = await boot(t, { FAKE_GPUS: '1' });
  assert.equal((await gpu.say('mumbled english')).hint, 'sr');
  assert.equal((await gpu.say('english')).hint, undefined);
});

test('unclear audio TinyASR writes nothing for keeps what Parakeet heard', { skip }, async t => {
  const s = await boot(t, { FAKE_GPUS: '0' });
  assert.deepEqual(await s.say('unclear'), { text: 'parakeet unclear', lang: 'en', prob: null, secs: 2 });
});

test('with an NVIDIA GPU everything stays on Whisper, loaded at the start', { skip }, async t => {
  const s = await boot(t, { FAKE_GPUS: '1' });
  assert.equal((await s.health()).model, 'large-v3-turbo');
  assert.match(s.log(), /LOADED large-v3-turbo cuda float16/);
  assert.equal((await s.say('english')).text, 'whisper en english');
  assert.equal((await s.say('srpski')).text, 'whisper sr srpski');
});

test('WHISPER_LANGS picks the languages: Bosnian is written as Bosnian, one without a fast model goes to Whisper', { skip }, async t => {
  const bosnian = await boot(t, { FAKE_GPUS: '0', WHISPER_LANGS: 'en,bs' });
  assert.equal((await bosnian.say('srpski')).text, 'tinyasr bs srpski');
  assert.equal((await bosnian.say('srpski', '?lang=sr')).text, 'tinyasr bs srpski');
  const german = await boot(t, { FAKE_GPUS: '0', WHISPER_LANGS: 'en,de' });
  assert.equal((await german.say('english')).text, 'parakeet english');
  assert.equal((await german.say('deutsch')).text, 'whisper de deutsch');
  await german.say('deutsch');
  assert.equal(german.log().match(/LOADED large-v3-turbo cpu int8/g).length, 1);
});

test('WHISPER_ENGINE=whisper keeps a CPU on Whisper', { skip }, async t => {
  const s = await boot(t, { FAKE_GPUS: '0', WHISPER_ENGINE: 'whisper' });
  assert.equal((await s.say('english')).text, 'whisper en english');
});

test('a CPU without the fast models falls back to Whisper', { skip }, async t => {
  const neither = await boot(t, { FAKE_GPUS: '0', FAKE_NO_PARAKEET: '1' });
  assert.match(neither.log(), /no Parakeet/);
  assert.equal((await neither.say('english')).text, 'whisper en english');
  const noSerbian = await boot(t, { FAKE_GPUS: '0', FAKE_NO_TINYASR: '1' });
  assert.match(noSerbian.log(), /no TinyASR/);
  assert.equal((await noSerbian.say('english')).text, 'parakeet english');
  assert.equal((await noSerbian.say('srpski')).text, 'whisper sr srpski');
});
