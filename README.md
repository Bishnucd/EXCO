<div align="center">

<img src="build-resources/banner-animated.svg" width="100%" alt="EXCO Banner" />

<br/><br/>

[![Release](https://img.shields.io/badge/Release-v0.1.0-00FF87?style=flat)](https://github.com/Bishnucd/EXCO/releases/latest) [![Electron](https://img.shields.io/badge/Electron-30.5-10B981?style=flat&logo=electron&logoColor=white)](.) [![React](https://img.shields.io/badge/React-18%20%2B%20Tailwind-34D399?style=flat&logo=react&logoColor=black)](.) [![License](https://img.shields.io/badge/License-MIT-047857?style=flat)](LICENSE)

### EXCO — Local-First AI Workspace, Voice & Engineering Desktop App

[**Download Windows Installer (`EXCO-0.1.0-Setup.exe`)**](https://github.com/Bishnucd/EXCO/releases/latest)

</div>

---

<details open>
<summary><b>What Is EXCO?</b></summary>

<br/>

- **Dual Desktop Workspace**: Switch between **Chatbot Mode** (streaming AI chat & live voice) and **Work Mode** (project files, sandboxed agent & integrated terminal).
- **Your Keys Only**: Connects directly to your own API keys (Gemini, OpenAI, Anthropic, Groq, Mistral, OpenRouter, Ollama, or custom endpoints)—no shared, proxy, or synthetic keys.
- **Bundled Offline Voice**: Ships with **Kokoro-82M** ONNX (`10` curated voices: `5` Female, `5` Male) for local neural speech with zero cloud TTS limits.
- **Private & Local-First**: Chats and voice caches stay on your device; API keys are encrypted in Windows Credential Manager.

</details>

---

<details>
<summary><b>Key Features</b></summary>

<br/>

- **Workflow Modes & 0–100 Model Overview**: Pick **Turbo**, **Standard**, or **Deep Thought**; EXCO selects the top-ranked Overview model for your workflow.
- **Same-Model Cross-Key Failover**: On `429` or token limits, EXCO tries all your other keys for that **same model** before switching to the next-best model.
- **Live Voice Chat (Kokoro-82M Offline)**:
  - `10` ranked Kokoro-82M voices (`Heart` Grade A default) with Play/Stop previews and local disk caching (`%APPDATA%\EXCO\voice-cache\`).
  - `3`-second silence threshold before transcribing, always-on barge-in interruption, and letter-by-letter speech-synced text reveal.
- **Clean Workspace & Safe Delete**: Auto-organizes generated files (`config/`, `docs/`, `data/`, `assets/`) with multi-select checkboxes and Recycle Bin deletion.
- **Skills, MCP & Themes**: `780+` built-in `SKILL.md` workflows, MCP server support, and `100` curated wallpapers.

</details>

---

<details>
<summary><b>Architecture Overview</b></summary>

<br/>

```text
Renderer UI (React 18 · Chatbot Mode · Work Mode · Live Voice Chat · Settings)
   │  Typed contextBridge (window.exco)
   ▼
Main Process (Zod IPC · Keytar / AES-256-GCM Vault · SQLite WASM)
   ├──▶ Model Router     — Turbo / Standard / Deep Thought + Same-Model Failover
   ├──▶ Kokoro-82M TTS   — Bundled ONNX Runtime (10 Voices · Local Disk Cache)
   ├──▶ Workspace & PTY  — Scoped Sandbox + Clean Organizer + xterm.js Shell
   └──▶ Skills & Updates — 780+ Skills, MCP Tools, Background GitHub Updater
```

</details>

---

<details>
<summary><b>API Keys & Supported Providers</b></summary>

<br/>

- Open **Sidebar → API Keys**, paste your key (or set an Ollama/Custom URL), and keep **Fallback** enabled for cross-key failover.

| Provider | Key / Endpoint Input | Where to Get Keys |
| :--- | :--- | :--- |
| **Google Gemini** | `AIza...` key | [aistudio.google.com](https://aistudio.google.com/) |
| **OpenAI** | `sk-...` key | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) |
| **Anthropic** | `sk-ant-...` key | [console.anthropic.com](https://console.anthropic.com/) |
| **Groq Cloud** | `gsk_...` key | [console.groq.com](https://console.groq.com/) |
| **Mistral AI** | Mistral API key | [console.mistral.ai](https://console.mistral.ai/) |
| **OpenRouter** | `sk-or-...` key | [openrouter.ai/keys](https://openrouter.ai/keys) |
| **Ollama (Local)** | `http://localhost:11434` | [ollama.com](https://ollama.com/) |
| **Custom Gateway** | Base URL + optional key | Any OpenAI-compatible server |

</details>

---

<details>
<summary><b>Quick Start (Install or Build Locally)</b></summary>

<br/>

- **Windows Installer**: Download and run [`EXCO-0.1.0-Setup.exe`](https://github.com/Bishnucd/EXCO/releases/latest).
- **Build from Source** *(Node.js 18+, npm 9+)*:

```bash
git clone https://github.com/Bishnucd/EXCO.git
cd EXCO
npm install
npm run dev    # Run locally with hot reload
npm run dist   # Build dist/electron/EXCO-0.1.0-Setup.exe
```

</details>

---

Open-source under the [MIT License](LICENSE).
