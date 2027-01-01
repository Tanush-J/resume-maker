# AI v2 Phase 0: Current State

## Scope and baseline

Phase 0 is documentation-only. No frontend or runtime backend behavior was changed.

- Baseline branch: `ai-harness`
- Backend: `npm test` in `server/`
- Frontend: `npm run build` in `vite-client/`
- Frozen legacy `client/` directory was not read or modified.

## AI data flow

1. `BuildResume` sends the current resume draft and editing instruction through `vite-client/src/components/resumeBuilder/aiService.ts`.
2. The frontend authenticates with the Firebase ID token and calls `POST /api/ai/edit`.
3. `server/server.js` mounts `createAiRouter()` at `/api/ai`.
4. `server/ai/routes.js` validates provider, resume ID, and draft presence, then delegates to `server/ai/service.js`.
5. `server/ai/service.js` verifies the submitted draft, persisted ownership, resume shape, quota, and provider configuration.
6. `server/ai/privacy.js` masks direct identifiers and detected identifier patterns with request-scoped placeholders.
7. `server/ai/providers.js` sends the masked resume/context and instruction to Gemini or OpenRouter.
8. `server/ai/schema.js` validates exactly one supported patch operation.
9. `server/ai/service.js` applies the patch to a cloned submitted draft, hydrates placeholders, validates the resulting resume, and returns it.
10. `BuildResume` keeps the result as a proposal overlay and requires explicit accept/reject. Draft changes mark proposals stale.

The result is not silently persisted. Save remains a separate user action.

## Existing implementation inventory

### Frontend

- Existing routes and proposal UX are unchanged.
- `aiService.ts` provides settings, usage, provider test, and edit calls.
- `BuildResume` tracks draft revision/hash while generation is in flight.
- Stale proposals cannot be applied.
- Accept applies only the supported patch to the current local draft.
- Reject/discard removes proposal state.
- AI proposal state is not sent to the PDF renderer.

### Backend API

- Firebase Bearer-token authentication is required for every AI route.
- Provider allowlist: `gemini`, `openrouter`.
- Shared and BYO-key modes are supported.
- Shared requests consume a monthly Firestore quota.
- Only the submitted current draft is used for AI generation and validation.
- The persisted resume is checked for existence and ownership, but not substituted for the submitted draft.

### Privacy and diagnostics

- `PlaceholderManager` stores reversible mappings only in a request-scoped object.
- Masking covers header name, title, email, contact, location, link and selected section fields.
- Free-text patterns cover email, phone, URL, PAN, and Aadhaar-like values.
- Repeated values reuse the same placeholder.
- Output placeholder names are restricted to placeholders already in the mapping.
- Provider payloads include sanitized resume context and sanitized instructions.
- Hydration occurs only after patch validation and is followed by resume validation.
- `diagnostics.js` supports `off`, `metadata`, and `full` prompt logging.
- Development defaults to full logging; production defaults to metadata.
- Full logging explicitly requires opt-in in production.
- Secret keys and raw placeholder originals are removed/blocked from diagnostics.
- Logging and usage-record writes are best-effort and do not replace the AI result.

## Current gaps versus the v2 target architecture

- There is no internal `resumeAI.execute()` compatibility application service.
- Request, response, and error handling are coupled directly to `ai/routes.js` and `ai/service.js`.
- There is no server-side old/new internal feature flag.
- There is no modular context builder or token-budget stage.
- The system prompt is hard-coded in `service.js`; there is no prompt registry or version catalog.
- Provider adapters exist but are classes in `providers.js`, not normalized provider interface modules.
- Privacy detection is regex/candidate-span based and does not have overlap resolution or a detector-independent interface.
- There is no address recognizer, confidence policy, Presidio benchmark, or precision/recall corpus.
- Placeholder integrity and leakage checks are partial: unknown placeholders and regex sanitization exist, but there is no explicit post-hydration leak scan or deterministic fact-support gate.
- Protected-field validation is mostly prompt-level plus supported operation schema; patch application does not independently compare protected source facts.
- There is no cloud observability provider abstraction or Langfuse integration.
- There is no structured LLM judge or golden-dataset runner.
- Context is effectively the entire submitted resume rather than operation-specific required/supporting/optional context.
- Retry is limited to one malformed/invalid/unknown-placeholder response retry.
- Provider fallback across Gemini/OpenRouter is not implemented.
- Correlation IDs use a UID prefix, contrary to the v2 recommendation for user-independent correlation IDs.
- There is no API contract fixture suite or AI v2 implementation log before this Phase 0 baseline.

## Baseline validation

- Server test suite: 21 tests passed, 0 failed.
- Frontend production build: passed in 41.55 seconds.
- Baseline warning: Vite reports a 500 kB chunk-size warning for the main bundle.
- Baseline warning: the server font asset loader reports that `fa-brands-400.ttf` is missing but continues using WOFF2 sources.
- No PII, provider key, or user resume fixture was sent to external providers during the baseline.
- Live latency, token usage, retry, and provider failure baselines are unavailable because no provider call was made in the test environment.

## Phase 1 recommendation

Add only an internal compatibility shell:

1. Introduce `server/ai/compatibility/` and `server/ai/application/executeResumeAI.js`.
2. Add `resumeAI.execute()` without changing route paths or response shapes.
3. Make the existing service the flag-off implementation initially.
4. Add `AI_V2_ENABLED=false` and preserve all quota/provider/BYO-key behavior.
5. Add contract tests for settings, usage, provider test, edit success, and known error categories.
6. Generate a random correlation ID that contains no UID-derived value.

Do not change the frontend, resume schema, prompt behavior, or PDF/Pagination contracts in Phase 1.
