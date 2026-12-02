<div align="center">

<img src="build-resources/banner-animated.svg" width="100%" alt="EXCO" />

<br/><br/>

[![Release](https://img.shields.io/badge/Release-v0.2.5-00FF87?style=flat)](https://github.com/Bishnucd/EXCO/releases/latest) [![Electron](https://img.shields.io/badge/Electron-30.5-10B981?style=flat&logo=electron&logoColor=white)](.) [![React](https://img.shields.io/badge/React-18%20%2B%20Tailwind-34D399?style=flat&logo=react&logoColor=black)](.) [![License](https://img.shields.io/badge/License-MIT-047857?style=flat)](LICENSE)

### EXCO — Local-First AI Workspace, Voice & Engineering Desktop App

[**Download Windows Installer (`releases/latest`)**](https://github.com/Bishnucd/EXCO/releases/latest)

</div>

---

<details open>
<summary><b>What Is EXCO?</b></summary>

<br/>

- **Unified AI Desktop App**: Chat, code with local project folders, and talk hands-free with offline voice in one place.
- **Your Keys & Endpoints Only**: Connect your own API keys (Gemini, OpenAI, Anthropic, Groq, Mistral, OpenRouter) or local/custom `/v1` providers (Ollama, OVH, RunCrate)—no shared or proxy keys.
- **Background Model Filtering & Auto-Failover**: Automatically removes unpaid or failing models in the background and switches to a working model if an error occurs.
- **Private & Local-First**: Chats, workspaces, and **Kokoro-82M** offline voice caches stay on your device; API keys are encrypted in Windows Credential Manager.

</details>

---

<details>
<summary><b>Step 1 — Start a New Chat</b></summary>

<br/>

- Click **+ New Chat** in the left sidebar to open a fresh conversation.
- Chat titles automatically name themselves from your first message or attached project folder.
- Previous conversations stay saved in **Chat History** on your device so you can switch back anytime.

</details>

---

<details>
<summary><b>Step 2 — Add AI Providers & Extract Working Models</b></summary>

<br/>

- Open **AI Providers** from the bottom-left sidebar.
- Enable a built-in provider or click **+ Add Provider** to connect OpenRouter, Ollama, OVH, RunCrate, or any custom `/v1` endpoint.
- Click **Extract Models** on a provider to probe its models in the background—EXCO keeps only the models that actually respond with output and hides unpaid or failing ones.

</details>

---

<details>
<summary><b>Step 3 — Add & Validate Your API Keys</b></summary>

<br/>

- Open **API Keys** from the bottom-left sidebar (keys entered inside **AI Providers** also sync here automatically).
- Paste one or more keys per provider, or click **Validate All** to verify every stored key at once.
- Keep **Fallback** enabled if you want EXCO to try your other keys automatically when a key hits rate limits.

</details>

---

<details>
<summary><b>Step 4 — Pick a Model or Let Auto-Failover Handle It</b></summary>

<br/>

- In the bottom chat bar, click the **Model Selector** to choose a specific model or leave **Auto** enabled.
- Pick a workflow speed (**Turbo**, **Standard**, or **Deep Thought**) to match your task.
- If a model fails mid-run (rate limit, minimum credit error, or server error), EXCO excludes that model in the background and switches to a working model automatically.

</details>

---

<details>
<summary><b>Step 5 — Attach a Project Folder (Work Mode)</b></summary>

<br/>

- Click **Select Folder** next to the chat composer to attach any local folder.
- EXCO switches into workspace view, showing your project's file tree in the sidebar.
- The agent can read files, make edits, and run terminal commands scoped to your selected folder.

</details>

---

<details>
<summary><b>Step 6 — Enable AI Skills & MCP Servers</b></summary>

<br/>

- Open **AI Skills** in the sidebar to browse **800+** built-in workflows (including the **Popular** category) or add your own `SKILL.md` workflows.
- Open **MCP Servers** to connect external tools and data sources to the agent.

</details>

---

<details>
<summary><b>Step 7 — Talk Hands-Free with Live Voice Chat</b></summary>

<br/>

- Click the **Live Voice** button in the chat bar to start a real-time voice conversation.
- Powered by bundled offline **Kokoro-82M** neural voices (`10` voices, zero cloud TTS limits), with barge-in interruption and a `3`-second silence threshold.
- When you end a voice session, the conversation transcript is saved directly into your chat.

</details>

---

<details>
<summary><b>Step 8 — Send Prompts & Replay the Guided Tour Anytime</b></summary>

<br/>

- Type your prompt or attach files in the composer and press **Enter** to send.
- First-time users get an interactive 9-step spotlight tour on launch; you can replay it anytime from the top bar.

</details>

---

Open-source under the [MIT License](LICENSE).
