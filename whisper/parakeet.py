"""Parakeet for Beast Dash: English speech-to-text on a machine without an NVIDIA GPU, where Whisper is slow.

NVIDIA's parakeet-tdt-0.6b-v2 (English only, int8) on the CPU through sherpa-onnx. server.py uses it when it is
installed; `python parakeet.py` downloads the model (~660 MB) and is run by bin/setup-whisper.sh.
It also tells English from other languages: it is sure of its words in English and guesses in anything else.
"""
from huggingface_hub import hf_hub_download

NAME = 'parakeet-tdt-0.6b-v2'
REPO = 'csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8'
FILES = {'encoder': 'encoder.int8.onnx', 'decoder': 'decoder.int8.onnx', 'joiner': 'joiner.int8.onnx', 'tokens': 'tokens.txt'}
RATE = 16000
CHUNK_SECS = 15   # memory grows with the length of one pass, so a long recording goes through in pieces cut at silences
# Mean log-probability per token. Of 173 clips of Slavic-accented English and 180 of Serbian, Bosnian and Croatian,
# one each fell on the wrong side of ENGLISH; between the other two it is close enough to offer a redo.
ENGLISH, SURELY_ENGLISH, SURELY_NOT = -0.2, -0.15, -0.3


def files(**kw): return {k: hf_hub_download(REPO, f, **kw) for k, f in FILES.items()}


def load(threads):
    import sherpa_onnx
    return sherpa_onnx.OfflineRecognizer.from_transducer(**files(local_files_only=True), num_threads=threads, model_type='nemo_transducer')


def split(audio):
    from faster_whisper.vad import VadOptions, collect_chunks, get_speech_timestamps
    speech = get_speech_timestamps(audio, VadOptions(max_speech_duration_s=CHUNK_SECS, min_silence_duration_ms=500))
    return collect_chunks(audio, speech, max_duration=CHUNK_SECS)[0] if speech else []


def transcribe(recognizer, chunks):
    texts, sure = [], []
    for chunk in chunks:
        stream = recognizer.create_stream()
        stream.accept_waveform(RATE, chunk)
        recognizer.decode_stream(stream)
        texts.append(stream.result.text.strip())
        sure += stream.result.ys_log_probs
    return ' '.join(t for t in texts if t), sum(sure) / len(sure) if sure else float('-inf')


if __name__ == '__main__': files()
