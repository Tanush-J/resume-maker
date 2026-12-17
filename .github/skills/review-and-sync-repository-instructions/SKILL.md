---
name: review-and-sync-repository-instructions
description: Reconcile AGENTS.md and Copilot instructions with the actual repository.
disable-model-invocation: true
---
Review the current Git diff and affected source files.

1. Read root `AGENTS.md`.
2. Read every applicable nested `AGENTS.md`.
3. Read `.github/copilot-instructions.md` and applicable `.github/instructions/*.instructions.md`.
4. Compare instructions against implementation, package scripts, routes, configuration, schemas, and tests.
5. Update the smallest set of instruction files needed.
6. Do not modify `client/`.
7. Run `node scripts/check-agent-instructions.mjs`.
8. Inspect `git status --short` and `git diff -- AGENTS.md server/AGENTS.md vite-client/AGENTS.md .github/`.

Finish with instruction files changed, stale statements corrected, gaps remaining, and checks executed.
