# Changelog

## v0.2.5

- **Hybrid Extract Models**:
  - Preserves manually added models and catalog chat models without wiping them on temporary `429` rate limits, timeouts, or reasoning-token responses.
  - Only drops and excludes models that return definite billing, access, or missing-model errors (`401`, `402`, `403`, `404`, `$1 minimum`, insufficient credits).
- **Version-Aware Update Tour**:
  - The 9-step onboarding tour now runs strictly once for first-time users and will not re-trigger on future app updates; updates only highlight new frontend UI additions when present.

## v0.2.4

- **9-Step First-Time Onboarding Tour**:
  - Interactive spotlight tour that dims the rest of the interface and highlights each core control (`New Chat`, `AI Providers`, `API Keys`, `AI Skills`, `Select Folder`, `Model Selector`, `Live Voice`, and the composer) with **Previous**, **Next** / **Finish**, and **Skip** controls.
  - Runs automatically once on first launch and can be replayed anytime.
- **Background Model Filtering & Runtime Exclusion**:
  - **Extract Models** probes provider models in the background with a short `"hi"` check and keeps only models that return real output with token counts.
  - Models that fail at runtime (such as unpaid/$1-minimum or unauthorized models) are automatically excluded from future selection.
- **Auto-Synced Provider Keys & Documentation**:
  - API keys entered in **AI Providers** automatically sync to **API Keys**.
  - Updated `README.md` with step-by-step usage dropdowns and a refreshed dark hero animation.

## v0.1.0

Initial release of EXCO — Autonomous Engineering Intelligence Platform:

- **Automatic Model Routing & Resilient API Key Failover**:
  - Automatic model selection across connected user API keys with smart down-routing of simple/casual prompts to Turbo engines.
  - Immediate error surfacing and seamless failover across working API keys and models whenever a key is invalid, revoked, unauthorized, or hits quota limits.
- **Offline Kokoro-82M Neural Voice & Live Voice Chat**:
  - Bundled offline Kokoro-82M neural voice synthesis with zero external TTS dependencies, 3-second silence threshold for continuous speech, instant barge-in interruption, and speech-synced text reveal.
- **Workspace Agent & Explicit Status Indicators**:
  - Clear completion badges (**Work Done**, **Completed with Errors**, **Work Failed**), step counts, and run outcome banners in Workspace mode, with Agent Models cleanly integrated in the composer bar.
- **Workspace Organizer & Security**:
  - Local-first credential vault, clean workspace organization, Recycle Bin deletion, and bounded process output capture.
