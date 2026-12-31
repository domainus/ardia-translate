#!/usr/bin/env bash
set -euo pipefail

MODEL_DIR="$HOME/Library/Application Support/ardia-translate-llm"
MODEL_FILE="$MODEL_DIR/HY-MT1.5-1.8B-Q6_K.gguf"
PLIST_DEST="$HOME/Library/LaunchAgents/com.ardia.translate-llm.plist"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

if ! command -v llama-server >/dev/null 2>&1; then
  echo "llama-server not found. Install it first: brew install llama.cpp"
  exit 1
fi

LLAMA_BIN="$(command -v llama-server)"
mkdir -p "$MODEL_DIR" "$HOME/Library/LaunchAgents"

if [ ! -f "$MODEL_FILE" ]; then
  echo "Downloading HY-MT1.5-1.8B-Q6_K.gguf (~1.4 GB)..."
  curl -L --fail --progress-bar \
    -A "OpenAI File Downloader, XaiImageApiFetch/1.0" \
    -C - -o "$MODEL_FILE" \
    "https://huggingface.co/tencent/HY-MT1.5-1.8B-GGUF/resolve/main/HY-MT1.5-1.8B-Q6_K.gguf"
fi

sed \
  -e "s|__HOME__|$HOME|g" \
  -e "s|/opt/homebrew/bin/llama-server|$LLAMA_BIN|g" \
  "$SCRIPT_DIR/com.ardia.translate-llm.plist" > "$PLIST_DEST"

launchctl bootout "gui/$(id -u)" "$PLIST_DEST" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST_DEST"
echo "Started com.ardia.translate-llm on http://127.0.0.1:18435 (auto-sleeps after 60s idle)."
