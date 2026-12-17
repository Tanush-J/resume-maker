# Copilot Repository Instructions

Read [AGENTS.md](/AGENTS.md) and the closest nested `AGENTS.md` before editing.

- Frontend changes belong in `vite-client/`; backend and PDF changes belong in `server/`.
- Never read or modify `client/`; it is frozen legacy code.
- Preserve resume model, template adapter, layout-plan, and PDF contracts.
- Never log resume contents, prompts, provider bodies, API keys, or placeholder maps.
- AI edits must use the submitted current draft, remain preview-only, and pass strict server validation.
- Update applicable instructions in the same task and run `node scripts/check-agent-instructions.mjs`.
