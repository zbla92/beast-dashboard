"""Parakeet for Beast Dash: English speech-to-text on a machine without an NVIDIA GPU, where Whisper is slow.

NVIDIA's parakeet-tdt-0.6b-v2 (English only, int8) on the CPU through sherpa-onnx. server.py uses it when it is
installed; `python parakeet.py` downloads the model (~660 MB) and is run by bin/setup-whisper.sh.
"""
import os
from huggingface_hub import hf_hub_download

NAME = 'parakeet-tdt-0.6b-v2'
REPO = 'csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8'
FILES = {'encoder': 'encoder.int8.onnx', 'decoder': 'decoder.int8.onnx', 'joiner': 'joiner.int8.onnx', 'tokens': 'tokens.txt'}
RATE = 16000
CHUNK_SECS = 15   # memory grows with the length of one pass, so a long recording goes through in pieces cut at silences


def files(**kw): return {k: hf_hub_download(REPO, f, **kw) for k, f in FILES.items()}


def load():
    import sherpa_onnx
    threads = min(4, max(1, (os.cpu_count() or 2) // 2))
    return sherpa_onnx.OfflineRecognizer.from_transducer(**files(local_files_only=True), num_threads=threads, model_type='nemo_transducer')


def transcribe(recognizer, recording):
    from faster_whisper import decode_audio
    from faster_whisper.vad import VadOptions, collect_chunks, get_speech_timestamps
    audio = decode_audio(recording, sampling_rate=RATE)
    speech = get_speech_timestamps(audio, VadOptions(max_speech_duration_s=CHUNK_SECS, min_silence_duration_ms=500))
    texts = []
    for chunk in collect_chunks(audio, speech, max_duration=CHUNK_SECS)[0] if speech else []:
        stream = recognizer.create_stream()
        stream.accept_waveform(RATE, chunk)
        recognizer.decode_stream(stream)
        texts.append(stream.result.text.strip())
    return ' '.join(t for t in texts if t), 'en', None, len(audio) / RATE


if __name__ == '__main__': files()
