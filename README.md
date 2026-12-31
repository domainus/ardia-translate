# Ardia Translate

High-quality full-page and selection translation into English for **Ardia** on **macOS** and **Linux**.

<p align="center">
  <img src="extension/icons/icon-128.png" width="84" alt="Ardia Translate icon" />
</p>

## Features

- **Native Right-Click Menu**
  - Right-click any page → **Translate Page to English** (switches to **Restore Original Page** while translated).
  - Highlight any text and right-click → **Translate "…" to English** to open a frosted-glass popover right beside your selection with detected language, engine badge, and one-click Copy.
- **High-Quality Multi-Engine Router**
  - **Google Neural** (default, zero-config, 130+ languages, auto-detect, native batching).
  - **Local HY-MT 1.8B** — 100% private on-device translation powered by Tencent's `HY-MT1.5-1.8B` (`Q6_K` GGUF, ~1.4 GB) via `llama-server` with 4-way parallel decoding, native inline XML tag preservation, and 60s idle auto-sleep.
  - **DeepL API (Free / Pro)** with native XML tag handling.
  - **OpenAI / OpenRouter / Custom OpenAI-compatible LLM** (`gpt-4o-mini`, etc.).
  - **Anthropic Claude** (`claude-3-5-haiku-latest`, Sonnet, etc.).
  - **Local General LLM** (OpenAI-compatible `llama-server`, e.g. `127.0.0.1:18434`).
- **Layout-Preserving Full-Page Engine**
  - Translates visible viewport content first, then streams the rest in parallel batches.
  - Preserves links, inline formatting (`<a>`, `<strong>`, `<em>`), and SPA event listeners via `<t0>...</t0>` sentence-level markup with lossless restore.
  - Supports **Replace** and **Bilingual** (stacked original + English) modes, plus `MutationObserver` support for infinite scroll and dynamic SPAs.
- **Cross-Platform Keyboard Shortcuts & Command Palette**
  - `Cmd/Ctrl + Alt + E` — Translate Page to English (toggle)
  - `Cmd/Ctrl + Alt + W` — Translate Selected Text to English
  - `Cmd/Ctrl + Alt + B` — Toggle Bilingual Page Translation
  - `Cmd/Ctrl + Alt + O` — Restore Original Page

## Install Plugin (macOS & Linux)

```bash
git clone https://github.com/domainus/ardia-translate.git
ardia plugins install ./ardia-translate
ardia plugins enable ardia-translate
```

Or copy the folder into your Ardia plugins directory and enable it in **Settings → Plugins**:
- **Linux:** `~/.config/ardia/plugins/ardia-translate`
- **macOS:** `~/Library/Application Support/Ardia/plugins/ardia-translate`

## Optional: Local `HY-MT1.5-1.8B` On-Device SLM

For fast, completely private local translation (33+ languages, ~1.4 GB `Q6_K` GGUF, zero idle VRAM with `--sleep-idle-seconds 60`):

### macOS (Apple Silicon / Metal)
```bash
brew install llama.cpp
./services/install-macos.sh
```

### Linux (systemd user service)
Install `llama-server` (e.g. via Homebrew or build `llama.cpp`), download `HY-MT1.5-1.8B-Q6_K.gguf` from [`tencent/HY-MT1.5-1.8B-GGUF`](https://huggingface.co/tencent/HY-MT1.5-1.8B-GGUF), and adapt `services/ardia-translate-llm.service` into `~/.config/systemd/user/`, then run:

```bash
systemctl --user daemon-reload
systemctl --user enable --now ardia-translate-llm.service
```

Then open the **Ardia Translate** toolbar popup and select **Local HY-MT 1.8B (On-Device SLM)**.

## Tests

```bash
node tests/translator.test.mjs
```
