---
applyTo: "vite-client/src/**/*.ts,vite-client/src/**/*.tsx"
---

Read root `AGENTS.md` and `vite-client/AGENTS.md` before changing frontend code.
Preserve resume state, template adapters, layout pagination, and PDF contracts.
Do not modify `client/`. AI output must remain a proposed edit until the user explicitly applies it.
Render AI proposals as editor-only overlays through the existing template adapters; never persist or send proposal-only UI state to the PDF renderer.
