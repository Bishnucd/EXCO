# Changelog

## v0.2.8

- **Duplicate Skills Elimination & `Popular` Pinning (`842` Skills)**:
  - Stripped the leading `skills/` repository prefix when syncing `Bishnucd/free-ai-skills` and added automatic `v2` cache migration (`exco-remote-skills.json`) so synced skills merge cleanly into their 21 categories instead of creating a duplicate `skills (842)` bucket.
  - Added cross-source deduplication by normalized ID and skill name in both main (`getActiveSkills`) and renderer (`getResolvedSkills`), prioritized custom user skills, pinned **Popular (50)** to the top, and refreshed bundled `builtInSkills.json` to all `842` skills.
- **Custom GitHub Repository Auto-Sync & Direct **Check & Update****:
  - Added incremental background synchronization (`exco-custom-repos-cache.json`) for user-imported GitHub skill repositories (`gh:owner/repo/...`) on startup, every 15 minutes, and when opening the AI Skills page.
  - Added a live **`GitHub v·<sha>`** badge and **Check & Update** button on the AI Skills page with `cache: 'no-store'` fetching, non-`main` default branch support, and strict GitHub `owner`/`repo` and path-traversal validation.

## v0.2.7

- **Kilo Gateway (`api.kilo.ai/api/gateway`) & Free Catalog Filtering**:
  - Updated Kilo Gateway Base URL to `https://api.kilo.ai/api/gateway`, recognized `kilo-auto/free` + `:free` models, and automatically excluded models returning `You need to sign in to use this model`.
- **Cloudflare Workers AI `@cf/` Models & UUID Filtering**:
  - Resolved Cloudflare `/ai/models/search` internal UUIDs to their `@cf/...` model IDs and filtered catalog entries to `Text Generation` tasks.
- **API Key Validation (`404`/`405`) & Error Exclusion**:
  - Normalized Base URLs during key validation with a `POST /chat/completions` auth fallback for endpoints that reject `GET /models` with `404`/`405` (such as Zhipu / Z.AI).
  - Added `Model not found` (spaces) and `invalid model` to permanent model exclusion for providers like Gonka Broker.

## v0.2.6

- **Universal Base URL Normalization**:
  - Automatically strips accidental `{` / `}` or `%7B` / `%7D` braces (such as Cloudflare `{account_id}`), removes pasted `/chat/completions`, `/completions`, or `/models` suffixes, and converts Cloudflare `/ai` or `/ai/run` URLs to `/ai/v1` so any pasted Base URL works cleanly for model extraction and chat.

## v0.2.5

- **Z.AI (`/v4`) & Versioned Base URL Fix**:
  - Updated `OpenAIProvider.buildEndpoint()` to support any `/vN` versioned Base URL (such as Z.AI's `https://api.z.ai/api/paas/v4`), fixing `404 Not Found` during chat and model extraction.
- **API Key Resolution & Keyless Provider Guard**:
  - Skipped keyed providers from `keylessProviders` in `model-router.ts` and added a saved-key fallback before sending requests, fixing `Missing API key` (`runcrate`) and `Authentication parameter not received in Header` (`z-ai`) errors.

## v0.2.4

- **Preserved Extracted / Ticked Models (Gemini, Z.AI, etc.)**:
  - Explicitly extracted and ticked models are now strictly preserved in the chat Model Selector and Auto-router without being re-filtered out, and the Model Selector refreshes immediately after saving.
- **Full-Layer Extract Models Popup**:
  - Rendered the **Extract Models** selection popup via a top-level portal (`z-[9999]`) so it never gets clipped by drawers or panels.

## v0.2.3

- **Live GitHub Skills Sync & 12 Animation Style Skills**:
  - Added all 12 animation video-style skills (`bean-stickman-3d`, `chalk-pavement-3d`, `editorial-ink-graphic`, `full-3d-cinematic-drama`, `lego-brickfilm-3d`, `lineless-flat-vector`, `pixelated-3d-hud`, `realistic-3d-humans`, `roblox-3d`, `shadow-puppet-theatre`, `watercolor-cutout`, `western-motion-comic`) from `Bishnucd/free-ai-skills`.
  - Added incremental background GitHub sync so new and updated skills from `Bishnucd/free-ai-skills` pull automatically without requiring an app update.
- **AI Providers Models Dropdown**:
  - Every AI Provider card now includes a collapsible **Models** dropdown with tick-box multi-delete, single-model delete, and inline model adding.
- **Chat Reliability, Clipboard & Prompt Editing**:
  - Fixed system clipboard copy across Chat, Work Mode, and Voice Transcript cards using native Electron `clipboard.writeText()`.
  - Stripped leaked reasoning/thinking blocks and CoT planning preambles (such as `aion-labs/aion-3.5-mini`) from visible responses.
  - Added **Copy**, **Edit**, and **`← / →`** Back/Forward version navigation on sent user messages.

## v0.2.2

- **Extract Models Selection Popup (All Providers)**:
  - Clicking **Extract Models** on any provider opens a tick-box popup categorized into **Free** and **Paid** from the provider's official catalog, with a search bar and **Select All** toggles (global and per-category).
  - Only the ticked models are saved and shown in the chat Model Selector, Auto-router, and Overview.
- **OpenRouter Free Catalog Filtering**:
  - OpenRouter defaults strictly to free models (`:free` / `$0` pricing) unless paid models are explicitly ticked.
- **Failover & Error Isolation**:
  - Permanently excludes `410 Gone` / decommissioned models (e.g. retired NVIDIA NIM models).
  - Isolates model-level `Unauthorized` errors on NVIDIA NIM so one restricted model does not disable the entire NVIDIA API key.
  - Raised failover attempt timeout from 15s to 22s for slower free-tier models.

## v0.2.1

- **OpenRouter `/v1/credits` Balance Check**:
  - Checks OpenRouter's `/v1/credits` balance in addition to `/v1/auth/key` so `$0` balance accounts keep only `:free` / `$0`-pricing models.
- **Cleaner Chat Model Selector**:
  - Removed `Free` / `Paid` tags from the chat space Model Selector while keeping them visible in **Overview**.

## v0.2.0

- **Strict Extracted Models Everywhere**:
  - After running **Extract Models**, only the extracted working models appear in the chat Model Selector, Auto-router, and Overview — unextracted models are completely hidden and never re-fetched behind the scenes.
- **Settings: Clear Data & Uninstall**:
  - **Clear Local Data** deletes all local chats, API keys, providers, voice cache, and settings.
  - **Uninstall EXCO** provides **Uninstall with Data** (removes local data + uninstalls) and **Uninstall without Data** (keeps local data + uninstalls).
- **9-Step First-Time Onboarding Tour & Version-Aware Updates**:
  - Spotlight onboarding tour runs once for first-time users; future updates only highlight new frontend UI additions when present.
- **Hybrid Extract Models & Auto-Synced Provider Keys**:
  - Preserves manually added models and keeps models on temporary `429`/timeout errors while dropping definite billing, access, or missing-model errors.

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
