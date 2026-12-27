"""TinyASR for Beast Dash: Serbian, Bosnian and Croatian speech-to-text on a machine without an NVIDIA GPU, where Whisper is slow.

github.com/dkaraush/tinyasr (GPL-3.0), a 35 MB model on the CPU. Its WebAssembly build runs through wasmtime: the same
file on every system, with no access to the disk or the network. server.py uses it when it is installed;
`python tinyasr.py` downloads it into the venv and is run by bin/setup-whisper.sh.
"""
import ctypes, gzip, hashlib, json, os, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from queue import SimpleQueue

NAME = 'tinyasr'
SOURCE = 'https://raw.githubusercontent.com/dkaraush/tinyasr/39021c5372df3d311c9968583c60331e03ab097b/'
FILES = {
    'web/tinyasr-relaxed.wasm': '02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d',
    'models/bg-sr-hr-bs-sl-mk.tzf.gz': '633afa5ce0d5f8395bf340c40d74135e8c688e9039d7a29b2f3793ceb1fe55a9',
    'models/silero_vad.onnx.gz': '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13',
}
DIR = os.path.join(sys.prefix, 'tinyasr')
ERR = 512


def path(name): return os.path.join(DIR, os.path.basename(name))


def download():
    import ssl, certifi
    os.makedirs(DIR, exist_ok=True)
    for name, sha in FILES.items():
        with urllib.request.urlopen(SOURCE + name, context=ssl.create_default_context(cafile=certifi.where()), timeout=60) as r: data = r.read()
        if hashlib.sha256(data).hexdigest() != sha: raise ValueError(f'{name} is not the expected file')
        with open(path(name), 'wb') as f: f.write(data)


class Instance:
    def __init__(self, engine, module, model, vad):
        import wasmtime
        self.store = wasmtime.Store(engine)
        now = wasmtime.Func(self.store, wasmtime.FuncType([], [wasmtime.ValType.f64()]), time.monotonic)
        self.exports = wasmtime.Instance(self.store, module, [now]).exports(self.store)
        self.memory = self.exports['memory']
        self.err = self.call('alloc', ERR)
        files = [self.put(model), self.put(vad)]
        self.models = self.call('load', *files[0], *files[1], self.err, ERR)
        if not self.models: raise RuntimeError(self.string(self.err))
        for f in files: self.call('dealloc', *f)

    def call(self, name, *args): return self.exports['tinyasr_' + name](self.store, *args)

    def put(self, data):
        at = self.call('alloc', len(data))
        self.memory.write(self.store, data, at)
        return at, len(data)

    def string(self, at): return ctypes.string_at(ctypes.addressof(self.memory.data_ptr(self.store).contents) + at).decode()

    def transcribe(self, audio, lang):
        code, samples = self.put(lang.encode() + b'\0'), self.put(audio.astype('float32').tobytes())
        file = self.call('file_new', self.models, code[0], 0, self.err, ERR)
        try:
            if not file: raise RuntimeError(self.string(self.err))
            self.call('file_push', file, samples[0], len(audio))
            self.call('file_finish', file)
            pieces = []
            while at := self.call('file_next', file): pieces += json.loads(self.string(at))
            return ' '.join(p['text'].strip() for p in pieces)
        finally:
            if file: self.call('file_free', file)
            self.call('dealloc', *code); self.call('dealloc', *samples)


def load(threads):
    import wasmtime
    engine = wasmtime.Engine()
    wasm, model, vad = (open(path(name), 'rb').read() for name in FILES)
    module = wasmtime.Module(engine, wasm)
    model, vad = gzip.decompress(model), gzip.decompress(vad)
    return [Instance(engine, module, model, vad) for _ in range(threads)]


def transcribe(instances, chunks, lang):
    free = SimpleQueue()
    for i in instances: free.put(i)
    def one(chunk):
        instance = free.get()
        try: return instance.transcribe(chunk, lang)
        finally: free.put(instance)
    with ThreadPoolExecutor(len(instances)) as pool: texts = list(pool.map(one, chunks))
    return ' '.join(t for t in texts if t)


if __name__ == '__main__': download()
