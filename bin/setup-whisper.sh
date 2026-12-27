#!/bin/bash
# setup-whisper.sh — optional: voice input transcribed on this server with Whisper (faster-whisper).
# Makes whisper/.venv, installs faster-whisper (+ CUDA 12 cuBLAS/cuDNN wheels when there is an NVIDIA GPU, else
# Parakeet for English and TinyASR for Serbian, Bosnian and Croatian: a fraction of Whisper's time on a CPU), installs
# the beast-whisper systemd --user unit. Safe to run again. Not enabled at boot: the dashboard starts it when the mic is
# pressed and it exits after a minute idle. Without it the mic falls back to the browser's speech recognition.
set -e
cd "$(dirname "$0")/.."; REPO=$(pwd)
PY=python3; command -v uv >/dev/null && USE_UV=1
if [ -n "$USE_UV" ]; then [ -x whisper/.venv/bin/python ] || uv venv -q --python 3.12 whisper/.venv; PIP="uv pip install -q --python whisper/.venv/bin/python"
else $PY -m venv whisper/.venv; PIP="whisper/.venv/bin/pip install -q"; fi
$PIP faster-whisper
if command -v nvidia-smi >/dev/null && nvidia-smi -L >/dev/null 2>&1; then echo "NVIDIA GPU found: installing CUDA 12 libraries"; $PIP nvidia-cublas-cu12 'nvidia-cudnn-cu12==9.*'
elif $PIP 'sherpa-onnx>=2.0.4' && echo "no NVIDIA GPU: downloading Parakeet for English on the CPU (~660 MB)" && whisper/.venv/bin/python whisper/parakeet.py; then
  ENGLISH=parakeet
  if $PIP wasmtime certifi && whisper/.venv/bin/python whisper/tinyasr.py; then SERBIAN=tinyasr
  else echo "TinyASR could not be installed: Serbian, Bosnian and Croatian run on Whisper (run this again to retry)"; fi
else echo "Parakeet could not be installed: Whisper runs on the CPU (set WHISPER_MODEL='small' in whisper/whisper.env for speed, or run this again)"; fi
[ -f whisper/whisper.env ] || cp whisper/whisper.env.example whisper/whisper.env
bin/whisper-unit.sh
[ "$(uname)" = Darwin ] || systemctl --user daemon-reload
if [ -n "$SERBIAN" ]; then echo "done — press the mic in a chat and speak English or Serbian."
elif [ -n "$ENGLISH" ]; then echo "done — press the mic in a chat; the first recording in another language downloads the Whisper model (~1.6 GB for large-v3-turbo)."
else echo "done — press the mic in a chat; the first start downloads the model (~1.6 GB for large-v3-turbo)."; fi
