# Changelog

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
