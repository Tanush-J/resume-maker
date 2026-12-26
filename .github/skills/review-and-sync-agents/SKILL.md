---
name: review-and-sync-agents
description: Review repository changes and keep agent instructions synchronized
disable-model-invocation: true
---
1. Read root and active app `AGENTS.md` files plus applicable instruction files.
2. Confirm changes stay in `vite-client/` or `server/`; do not read or modify `client/`.
3. Compare architecture, routes, schemas, environment variables, and workflows with the instruction files.
4. Update relevant instructions in the same change when established facts change.
5. Run `node scripts/check-agent-instructions.mjs` and inspect the instruction diff.
