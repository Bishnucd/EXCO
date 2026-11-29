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

EXCO is a native Windows desktop workspace that brings together **multi-provider AI chat**, **live offline neural voice conversations**, and a **sandboxed coding & project agent** in one fast, private application.

- **Dual Workspaces**: Switch seamlessly between **Chatbot Mode** (rich conversations, file/image/audio attachments, and live voice chat) and **Work Mode** (multi-folder project explorer, integrated `xterm.js` terminal, and autonomous workspace agent).
- **Your Keys Only**: Connects directly to the API keys you configure (Google Gemini, OpenAI, Anthropic, Groq, Mistral, OpenRouter, Ollama, or custom OpenAI-compatible endpoints) with zero shared, proxy, or synthetic keys.
- **Bundled Offline Neural Voice**: Ships with **Kokoro-82M** ONNX built directly into the app (`10` curated voices: `5` Female, `5` Male) for studio-grade speech synthesis without cloud TTS quotas or rate limits.
- **Private & Local-First**: Chats, settings, and voice caches live locally on your machine; API keys are encrypted in Windows Credential Manager (`keytar` / Electron `safeStorage`).

</details>

---

<details open>
<summary><b>Key Features</b></summary>

<br/>

- **Workflow Modes & 0–100 Model Overview**:
  - Choose **Turbo** (speed), **Standard** (balanced), or **Deep Thought** (complex reasoning) on startup or in Live Voice Chat.
  - Every available model is benchmarked (`0–100`) in **Overview** so EXCO automatically selects the top-ranked model for your chosen workflow.
- **Same-Model Cross-Key Failover**:
  - If a model hits a token or `429` quota limit on one API key, EXCO tries all of your other connected API keys for that **same model** first before moving to the next-best model in the category.
- **Live Voice Chat (Offline Kokoro-82M Neural Engine)**:
  - **10 Curated Bundled Voices (5 Female, 5 Male)**: Ranked `0–100` in **Settings → Voice** (`Heart` Grade A default), with instant Play/Stop previews and persistent local audio caching (`%APPDATA%\EXCO\voice-cache\`).
  - **3-Second Silence Threshold**: Waits for at least 3 seconds of silence before ending recording and transcribing, so natural thinking pauses never cut you off mid-thought.
  - **Always-On Barge-In**: Start speaking at any moment to interrupt EXCO immediately and begin your next turn.
  - **Speech-Synced Text Reveal**: Responses stream onto the screen letter-by-letter in sync with the spoken audio rather than appearing ahead of the voice.
- **Clean Workspace Organizer & Safe File Management**:
  - Automatically organizes newly generated workspace files into clean folders (`config/`, `docs/`, `data/`, `assets/`).
  - Supports multi-select checkboxes, bulk deletion, and safe **Recycle Bin** deletion directly from the Sidebar.
- **Skills, MCP & Visual Customization**:
  - Includes `780+` built-in `SKILL.md` workflows (`skills/`), external MCP server support, `100` curated wallpapers, and custom theme controls.

</details>

---

<details>
<summary><b>Architecture Overview</b></summary>

<br/>

```text
Renderer UI (React 18 · Chatbot Mode · Work Mode · Live Voice Chat · Settings)
   │  Typed contextBridge (window.exco)
   ▼
Main Process (Zod IPC Validation · Keytar / AES-256-GCM Vault · SQLite WASM)
   ├──▶ Model Router        — Turbo / Standard / Deep Thought + Same-Model Cross-Key Failover
   ├──▶ Kokoro-82M TTS      — Bundled ONNX Runtime (10 Curated Voices · Persistent Disk Cache)
   ├──▶ Workspace & PTY     — Scoped Folder Sandbox + Clean Organizer + node-pty xterm.js Shell
   └──▶ Skills & Updates    — 780+ Built-in Skills, MCP Tools, Background GitHub Updater
```

</details>

---

<details>
<summary><b>How to Add API Keys & Supported Providers</b></summary>

<br/>

- **Step 1**: Open **Sidebar → API Keys** inside EXCO.
- **Step 2**: Paste an API key (or choose **Ollama / Custom** for a local endpoint); EXCO detects the provider, encrypts the key locally, and loads its live models.
- **Step 3**: Keep **Fallback** enabled to allow automatic same-model cross-key failover when a key reaches its quota.

| Provider | Key / Endpoint Input | Where to Get Keys |
| :--- | :--- | :--- |
| **Google Gemini** | Paste `AIza...` key (sent in headers only) | [aistudio.google.com](https://aistudio.google.com/) |
| **OpenAI** | Paste `sk-...` key | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) |
| **Anthropic** | Paste `sk-ant-...` key | [console.anthropic.com](https://console.anthropic.com/) |
| **Groq Cloud** | Paste `gsk_...` key | [console.groq.com](https://console.groq.com/) |
| **Mistral AI** | Paste Mistral API key | [console.mistral.ai](https://console.mistral.ai/) |
| **OpenRouter** | Paste `sk-or-...` key (`100+` models) | [openrouter.ai/keys](https://openrouter.ai/keys) |
| **Ollama (Local)** | URL `http://localhost:11434` (offline, no key) | [ollama.com](https://ollama.com/) |
| **Custom Gateway** | Custom Base URL + optional API key | Any OpenAI-compatible server |

</details>

---

<details>
<summary><b>Quick Start (Install or Build Locally)</b></summary>

<br/>

- **Windows Installer**: Download and run [`EXCO-0.1.0-Setup.exe`](https://github.com/Bishnucd/EXCO/releases/latest) (1-click per-user install, Desktop & Start Menu shortcuts, auto-updates enabled).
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
