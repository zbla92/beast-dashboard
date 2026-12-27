"""Whisper for Beast Dash: a tiny local HTTP service that keeps faster-whisper loaded on the GPU.
Without an NVIDIA GPU, English goes to Parakeet on the CPU (parakeet.py) and Whisper loads only for other languages.

POST /transcribe  (body = the recorded audio: webm / mp4 / m4a / wav — whatever the browser's MediaRecorder made)
  ?lang=en|sr|...  optional; default = auto-detect (limited to WHISPER_LANGS when that is set)
  -> {"text": "...", "lang": "sr", "prob": 0.97, "secs": 12.3, "took": 0.8, "hint": "sr"}
  hint is only there when the audio was forced to English but sounds Serbian (the client offers to redo it as sr)
GET /health -> {"ok": true, "model": "..."}

Listens on 127.0.0.1 only; beast-dash proxies /api/transcribe to it.
On demand: beast-dash starts the service when the mic is pressed (the model loads in ~2 s while you talk) and it
exits by itself after IDLE_EXIT seconds without work, so the GPU isn't held.

Configuration: environment, usually from whisper/whisper.env (see whisper.env.example):
  WHISPER_MODEL      large-v3-turbo (default) · small · medium · …
  WHISPER_ENGINE     auto (default: Parakeet for English when Whisper would run on the CPU) · whisper (always Whisper)
  WHISPER_DEVICE     auto (default: CUDA when there is an NVIDIA GPU, else CPU int8) · cuda · cpu
  WHISPER_LANGS      e.g. "sr,en": auto-detect only picks among these (Croatian / Bosnian / … count as Serbian)
  WHISPER_PROMPT_EN  words / style to nudge English spelling (default: none)
  WHISPER_PROMPT_SR  words / style to nudge Serbian spelling (default: WHISPER_PROMPT)
  WHISPER_PROMPT     words / style for every other language, and the fallback for Serbian
  WHISPER_HINT_PROB  Serbian probability from which English-forced audio gets hint "sr" (default 0.9)
  WHISPER_FIXES      "regex=>replacement;;regex=>replacement" applied to the text (words it keeps mishearing)
  WHISPER_SR_LATIN   1 (default): Serbian comes out in Latin script, 0: leave Cyrillic
  WHISPER_IDLE_EXIT  seconds without work before the service exits (default 60)
"""
import io, json, os, re, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import av
from faster_whisper import WhisperModel, decode_audio

# faster-whisper (1.2.1) decodes with av.open(..., metadata_errors="ignore"); newer PyAV (19) dropped that argument and
# raises TypeError, so every recording failed. Retry without it — older PyAV still gets it.
_av_open = av.open
def _av_open_compat(*a, **kw):
    try: return _av_open(*a, **kw)
    except TypeError as e:
        if 'metadata_errors' not in kw or 'metadata_errors' not in str(e): raise
        kw.pop('metadata_errors'); return _av_open(*a, **kw)
av.open = _av_open_compat

MODEL = os.environ.get('WHISPER_MODEL', 'large-v3-turbo')
PORT = int(os.environ.get('WHISPER_PORT', '8790'))
DEVICE = os.environ.get('WHISPER_DEVICE', 'auto')
if DEVICE == 'auto':
    try:
        import ctranslate2; DEVICE = 'cuda' if ctranslate2.get_cuda_device_count() > 0 else 'cpu'
    except Exception: DEVICE = 'cpu'
def load_whisper(): return WhisperModel(MODEL, device=DEVICE, compute_type='float16' if DEVICE == 'cuda' else 'int8')
fast = None
if DEVICE == 'cpu' and os.environ.get('WHISPER_ENGINE', 'auto') == 'auto':
    try:
        import parakeet; fast = parakeet.load()
    except Exception as e: print(f'no Parakeet, English runs on Whisper (bin/setup-whisper.sh installs it): {e}', flush=True)
model = None if fast else load_whisper()
LANGS = [x.strip() for x in os.environ.get('WHISPER_LANGS', '').split(',') if x.strip()]
SR_FAMILY = ('sr', 'hr', 'bs', 'sl', 'mk', 'cnr')
gpu = threading.Lock()   # one transcription at a time; the live previews just queue up
IDLE_EXIT = int(os.environ.get('WHISPER_IDLE_EXIT', '60'))
last_use = time.time()


def reaper():
    while True:
        time.sleep(5)
        if time.time() - last_use > IDLE_EXIT and not gpu.locked():
            print(f'idle for {IDLE_EXIT}s -> exiting (frees the GPU)', flush=True); os._exit(0)


# Serbian: Whisper often writes it in Cyrillic; most people type it in Latin script
CYR = dict(zip('абвгдђежзијклљмнњопрстћуфхцчџшАБВГДЂЕЖЗИЈКЛЉМНЊОПРСТЋУФХЦЧЏШ',
               ['a','b','v','g','d','đ','e','ž','z','i','j','k','l','lj','m','n','nj','o','p','r','s','t','ć','u','f','h','c','č','dž','š',
                'A','B','V','G','D','Đ','E','Ž','Z','I','J','K','L','Lj','M','N','Nj','O','P','R','S','T','Ć','U','F','H','C','Č','Dž','Š']))
SR_LATIN = os.environ.get('WHISPER_SR_LATIN', '1') != '0'
def latin(t): return ''.join(CYR.get(c, c) for c in t)
# words it keeps mishearing -> what was meant
FIX = []
for part in os.environ.get('WHISPER_FIXES', '').split(';;'):
    if '=>' in part:
        rx, to = part.split('=>', 1)
        try: FIX.append((re.compile(rx.strip(), re.I), to.strip()))
        except re.error as e: print(f'WHISPER_FIXES: bad regex {rx!r}: {e}', flush=True)
def fix(t):
    for rx, rep in FIX: t = rx.sub(rep, t)
    return t
PROMPT = os.environ.get('WHISPER_PROMPT', '') or None
PROMPT_EN = os.environ.get('WHISPER_PROMPT_EN', '') or None
PROMPT_SR = os.environ.get('WHISPER_PROMPT_SR', '') or PROMPT
try: HINT_PROB = float(os.environ.get('WHISPER_HINT_PROB', '0.9'))
except ValueError: HINT_PROB = 0.9
def prompt_for(lang): return PROMPT_EN if lang == 'en' else PROMPT_SR if lang in SR_FAMILY else PROMPT


def whisper(audio, lang, prompt):
    global model
    if not model: model = load_whisper()
    asked = lang
    audio_in = io.BytesIO(audio)
    if asked == 'en' or (not lang and len(LANGS) > 1):
        audio_in = decode_audio(io.BytesIO(audio), sampling_rate=16000)
        _, _, probs = model.detect_language(audio_in, vad_filter=True); p = dict(probs)
        serbian = sum(p.get(k, 0) for k in SR_FAMILY)
    if not lang and len(LANGS) > 1:
        # detect only among the configured languages (never a random third one); the Serbian family counts as sr
        score = {l: (serbian if l == 'sr' else p.get(l, 0)) for l in LANGS}
        lang = max(score, key=score.get)
    elif not lang and len(LANGS) == 1: lang = LANGS[0]
    prompt = prompt or prompt_for(lang)
    hint = 'sr' if asked == 'en' and serbian >= HINT_PROB else None
    segs, info = model.transcribe(audio_in, language=lang, beam_size=5, vad_filter=True,
                                  condition_on_previous_text=False, initial_prompt=prompt)
    text = ' '.join(s.text.strip() for s in segs).strip()
    if SR_LATIN and (lang or info.language) in SR_FAMILY: text = latin(text)
    return text, info.language, round(info.language_probability, 3), info.duration, hint


class H(BaseHTTPRequestHandler):
    def _json(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code); self.send_header('content-type', 'application/json'); self.send_header('content-length', str(len(b))); self.end_headers(); self.wfile.write(b)

    def do_GET(self):
        if self.path.startswith('/health'): return self._json(200, {'ok': True, 'model': parakeet.NAME if fast else MODEL, 'device': DEVICE, 'langs': LANGS, 'idle': round(time.time() - last_use), 'exitIn': max(0, round(IDLE_EXIT - (time.time() - last_use)))})
        self._json(404, {'error': 'not found'})

    def do_POST(self):
        if not self.path.startswith('/transcribe'): return self._json(404, {'error': 'not found'})
        n = int(self.headers.get('content-length') or 0)
        if not n or n > 60 * 1024 * 1024: return self._json(400, {'error': 'no audio / too big'})
        audio = self.rfile.read(n)
        from urllib.parse import urlparse, parse_qs
        q = parse_qs(urlparse(self.path).query); lang = (q.get('lang') or [None])[0] or None
        global last_use
        t0 = last_use = time.time()
        try:
            with gpu:
                if fast and (lang or ','.join(LANGS)) == 'en':
                    text, spoken, prob, secs, hint = *parakeet.transcribe(fast, io.BytesIO(audio)), None
                else: text, spoken, prob, secs, hint = whisper(audio, lang, (q.get('prompt') or [None])[0])
                text = fix(text)
        except Exception as e:  # undecodable / empty chunk
            return self._json(422, {'error': str(e)[:300]})
        last_use = time.time()
        lag = (q.get('lag') or ['?'])[0]
        print(f'{secs:5.1f}s audio · lang {spoken}{" · hint " + hint if hint else ""} · took {time.time() - t0:.2f}s · mic lag {lag} ms · {len(audio) // 1024} KB · "{text[:50]}"', flush=True)
        self._json(200, {'text': text, 'lang': spoken, 'prob': prob, 'secs': round(secs, 2), 'took': round(time.time() - t0, 2), **({'hint': hint} if hint else {})})

    def log_message(self, *a): pass


if __name__ == '__main__':
    threading.Thread(target=reaper, daemon=True).start()
    print(f'{parakeet.NAME + " (English) + " if fast else ""}whisper {MODEL} on {DEVICE}, 127.0.0.1:{PORT}' + (f', languages {",".join(LANGS)}' if LANGS else ''), flush=True)
    ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever()
