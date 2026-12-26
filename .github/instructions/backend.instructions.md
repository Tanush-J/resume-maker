---
applyTo: "server/**/*.js"
---

Read root `AGENTS.md` and `server/AGENTS.md` before changing backend code.
Never log resume contents, raw prompts, provider payloads, API keys, or placeholder mappings.
AI prompt diagnostics are sanitized structured logs captured from the actual provider request. Defaults are full in development and metadata-only in production; full logging requires explicit opt-in in production.
Validate and limit untrusted input; keep provider selection allowlisted and patch application deterministic.
