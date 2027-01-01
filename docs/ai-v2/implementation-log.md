# AI v2 Implementation Log

## Phase 0: Discovery and baseline

- Status: complete
- Runtime production changes: none
- Frontend changes: none
- Frozen `client/` changes: none

### Changes

- Created `docs/ai-v2/current-state.md`.
- Created `docs/ai-v2/api-contract.md`.
- Recorded the baseline and implementation gaps for the AI v2 migration.

### Repository findings

- The active frontend is `vite-client/`; the active backend is `server/`.
- The AI flow is already split across `ai/routes.js`, `ai/service.js`, `ai/privacy.js`, `ai/providers.js`, `ai/schema.js`, and `ai/diagnostics.js`.
- Gemini and OpenRouter provider adapters, shared/BYO-key handling, request-scoped placeholders, patch validation, proposal preview, stale-draft detection, and usage quotas already exist.
- The repository does not yet have a compatibility application service, cloud telemetry, prompt registry, modular context budget, or hybrid evaluator.
- The plan's assumed "legacy service internals" are more accurately a direct monolithic service plus provider/schema/privacy helpers rather than a separate pre-v2 pipeline.

### Baseline commands and results

```text
cd server
npm test
21 tests passed, 0 failed
```

The PDF/font test passed with all required fonts and zero non-data network requests. It reported the missing optional Font Awesome `.ttf` fallback while WOFF2 sources remained available.

```text
cd vite-client
npm run build
TypeScript and Vite build passed
```

Vite reported an existing large-chunk warning for the main bundle.

### Decisions and deviations

- Implemented only Phase 0, as required by the plan's first task and compatibility constraints.
- Did not introduce a feature flag or compatibility adapter before documenting baseline behavior.
- Did not change provider or prompt behavior.
- Did not modify PDF, resume, Firestore, or frontend proposal behavior.
- Did not claim latency, token, or quality baselines because no provider call or production trace was available.
- Added no synthetic external-provider data because provider credentials and live accounts were not available/validated.

### Known risks

- `correlationId` is derived partly from UID prefix and should be replaced with a random request ID.
- Privacy matching is layered and useful but not a complete PII detector.
- Address recognition is weak or absent.
- `sanitizeResume()` masks many values broadly, but overlap resolution and final post-hydration leakage scanning need stronger implementation.
- Patch validation protects operation shape but needs independent protected-field/factual-support checks.
- Diagnostics remain local console logs; no cloud observability abstraction exists.
- Model names in `.env.example` may be placeholders and must be confirmed before provider calls.

### Next task

Phase 1 should create a compatibility shell and server-side feature flag defaulting to the existing implementation. Contract tests should cover settings, usage, provider test, edit success, ownership, quota, malformed output, provider timeout/rate-limit, and BYO-key behavior before any new internals are enabled.

## Phase 1: Compatibility shell

- Status: implemented
- Runtime production behavior: unchanged with `AI_V2_ENABLED=false`
- Frontend behavior: unchanged
- Frozen `client/` changes: none

### Changes

- Added `server/ai/index.js` exposing `resumeAI.execute()`.
- Added request, response, and error compatibility adapters.
- Added `server/ai/application/executeResumeAI.js` as the internal application entry point.
- Routed AI usage, provider-test, and edit operations through `resumeAI.execute()`.
- Added `AI_V2_ENABLED=false` to `server/.env.example`.
- Replaced UID-prefix correlation IDs with a random UUID, preserving an optional caller-provided request ID.
- Updated server instructions for the AI v2 compatibility boundary.

### Rollout behavior

- `AI_V2_ENABLED=false` is the default compatibility path.
- `AI_V2_ENABLED=true` is reserved as a reversible rollout switch but currently also delegates to the existing service.
- This phase does not introduce a second provider pipeline or dual-send real resumes.
- Public routes, request shapes, response shapes, status codes, quota behavior, provider selection, and proposal flow remain unchanged.

### Contract and implementation tests

- Compatibility-shell tests verify flag parsing and legacy delegation.
- Request/error adapters are tested for field preservation and fallback normalization.
- Random request metadata is verified to contain a UUID and no UID-derived value.

### Commands and actual results

```text
cd server
npm test
24 tests passed, 0 failed
```

The backend suite passed, including compatibility-shell and adapter tests. The existing optional `.ttf` Font Awesome fallback warning remains.

```text
cd vite-client
npm run build
TypeScript and Vite production build passed
```

The frontend build passed in 23.53 seconds with the existing large-chunk warning.

```text
cd <repository root>
node scripts/check-agent-instructions.mjs
```

The instruction check remains blocked by the pre-existing missing `.github/prompts/review-and-sync-agents.prompt.md` file.

### Next task

Phase 2 should extract request normalization, intent resolution, context building, prompt registry, provider normalization, and parser/protected-field retry behavior. It must keep `AI_V2_ENABLED=false` until contract and golden-suite parity is reviewed.

## Phase 2: Extract orchestration stages

- Status: implemented
- Runtime production behavior: staged extraction active behind existing service; default flag remains off
- Frontend behavior: unchanged
- Frozen `client/` changes: none

### Changes

- Added normalized edit-request handling.
- Added intent resolution for summary, experience, projects, skills, and achievement edits.
- Added target-section context construction and token-budget enforcement.
- Added versioned prompt registry for `resume-edit@v1`.
- Added provider-neutral provider registry and provider-error normalization.
- Added bounded retry configuration using `AI_MAX_RETRIES`.
- Added standalone structured-output parsing.
- Added protected-field comparison before a proposal can be returned.
- Integrated the stages into the existing edit service while preserving public routes and response shapes.
- Added `AI_CONTEXT_BUDGET_DEFAULT=12000` and `AI_MAX_RETRIES=1` to the environment template.

### Compatibility and risk

- The public API contract and proposal/accept flow are unchanged.
- Provider selection and BYO-key/shared-key policy remain unchanged.
- The provider now receives target-section context instead of the full sanitized resume.
- Budget pressure currently falls back to target-only context.
- Protected-field checks are structural, not yet a factual-support evaluator.
- `AI_V2_ENABLED=true` remains a compatibility rollout switch and does not enable a separate pipeline until later phases.

### Commands and actual results

```text
cd server
npm test
28 tests passed, 0 failed
```

The suite includes normalization, intent/context, prompt registry, retry, parser, and protected-field tests.

```text
cd vite-client
npm run build
TypeScript and Vite production build passed
```

The frontend build passed in 28.72 seconds with the existing large-chunk warning.

### Next task

Phase 3 should harden local privacy with overlap resolution, detector-independent recognizers, address and Indian identifier coverage, guaranteed cleanup, placeholder integrity, and final output leakage scanning.

## Phase 3: Local privacy hardening

- Status: implemented
- External AI behavior: privacy processing remains enabled and fail-closed by default
- Frontend behavior: unchanged
- Frozen `client/` changes: none

### Changes

- Added request-scoped placeholder mappings with explicit destruction.
- Added entity policy for masking personal identifiers and preserving professional context.
- Added overlap-aware detection resolution for email, phone, address, PAN, Aadhaar, and name candidates.
- Added synthetic address and Indian identifier recognition.
- Added post-hydration sensitive identifier leakage checks.
- Added `AI_PRIVACY_ENABLED=true` and `AI_PRIVACY_FAIL_CLOSED=true` configuration.
- Updated server instructions for privacy fail-closed behavior.

### Privacy limitations

- Regex-based detection is layered, not a complete PII detector.
- Address recognition is limited to recognizable street/address markers and lower-confidence text.
- PAN/Aadhaar-like patterns are identifiers or identifier-like strings, not proof of validity or ownership.
- Presidio or a comparable detector is not added in this phase.

### Commands and actual results

```text
cd server
npm test
32 tests passed, 0 failed
```

The suite includes overlap resolution, Indian identifier/address masking, employer preservation, leakage blocking, and mapping cleanup tests.

### Next task

Run the backend and frontend suites, then document final Phase 3 results before starting cloud observability.

## Phase 4: Cloud observability

- Status: implemented
- Cloud telemetry: off by default
- Prompt/completion capture: disabled
- Frontend behavior: unchanged
- Frozen `client/` changes: none

### Changes

- Added a provider-neutral telemetry interface.
- Added allowlist-based event sanitization and forbidden-field detection.
- Added bounded Langfuse-compatible ingestion with Basic authentication.
- Added a random trace/request ID with no UID derivation.
- Added start, stage, validation, and completion events.
- Made network, timeout, configuration, and HTTP failures best-effort.
- Added `AI_OBSERVABILITY_ENABLED=false` and bounded timeout configuration.
- Added synthetic telemetry canary tests for resume, prompt, completion, UID, placeholder, and credential fields.

### Commands and actual results

```text
cd server
npm test
35 tests passed, 0 failed
```

The suite confirms forbidden fields are excluded and telemetry failures are non-fatal.

### Next task

Phase 5 should add the golden evaluation corpus, deterministic safety/factuality gates, explainable writing rules, and an independently switchable structured judge.

## Phase 5: Hybrid evaluation

- Status: implemented
- Judge and evaluation switches: off by default
- Frontend behavior: unchanged
- Frozen `client/` changes: none

### Changes

- Added a 24-case synthetic/de-identified golden dataset.
- Added deterministic writing rules for vague wording, repeated words, bullet length, and overused verbs.
- Added factual metric extraction and source/instruction support checks.
- Added a deterministic runner that validates patch, protected fields, facts, and writing.
- Added a structured LLM judge rubric with strict JSON parsing and 0.6 per-criterion threshold.
- Added `AI_EVALUATION_ENABLED=false` and `AI_JUDGE_ENABLED=false`.
- Wired the judge only when both switches are enabled and deterministic checks have passed.

### Commands and actual results

```text
cd server
npm test
40 tests passed, 0 failed
```

The suite includes golden corpus, writing, factual-support, protected-field, and judge parsing coverage.

### Next task

Phase 6 should optimize required/supporting/optional context, add operation-specific budgets, preserve BYO-key routing, and measure actual cost/latency/provider failures.

## Phase 6: Context optimization and routing

- Status: implemented
- Provider fallback: disabled
- BYO-key switching: prohibited
- Frontend behavior: unchanged
- Frozen `client/` changes: none

### Changes

- Added required/supporting/optional context tiers.
- Added operation-specific context budgets.
- Added target-only context fallback under budget pressure.
- Added normalized provider routing policy.
- Added BYO-key-pinned provider selection.
- Added bounded retry policy and fallback-disabled metadata.
- Added cost to the allowlisted observability shape.
- Added `AI_PROVIDER_FALLBACK_ENABLED=false`.

### Commands and actual results

```text
cd server
npm test
44 tests passed, 0 failed
```

The suite includes context budget, supporting-context, provider policy, retry, fallback, cost, and latency allowlist coverage.

### Next task

Phase 7 should add internal/synthetic rollout validation, flag-off/flag-on comparison, rollback procedure, monitoring thresholds, and only then remove legacy internals after parity.

## Phase 7: Controlled rollout and cleanup

- Status: implemented
- AI v2 flag: off by default
- Dual-send of real resumes: prohibited
- Legacy internals: retained until parity approval
- Frontend behavior: unchanged
- Frozen `client/` changes: none

### Changes

- Added rollout status and threshold helpers.
- Added synthetic rollout fixture loading and legacy/staged parity comparison.
- Added explicit `rollbackToLegacy()` guidance.
- Added monitoring thresholds for validation, privacy, latency, and provider errors.
- Added `AI_ROLLBACK_ON_VALIDATION_FAILURE=true`.
- Kept legacy internals as the only active implementation.

### Rollback

Set `AI_V2_ENABLED=false` and restart the server. Preserve provider credentials, privacy settings, API contracts, and proposal approval behavior.

Rollback is recommended when validation failure rate exceeds `2%`, privacy failure rate exceeds `0.1%`, p95 latency exceeds `30000ms`, or provider error rate exceeds `5%`.

### Commands and actual results

```text
cd server
npm test
47 tests passed, 0 failed
```

The suite includes synthetic rollout status, metric threshold, and legacy/staged parity fixture checks.

### Definition of done before cleanup

No legacy internals may be removed until synthetic comparison, contract fixtures, privacy canaries, rollback drills, and an agreed observation window pass. Real resumes must not be dual-sent to providers during rollout.

## Phase 8: Optional resume intelligence

- Status: implemented
- Feature switch: `AI_RESUME_INTELLIGENCE_ENABLED=false`
- Frontend behavior: unchanged
- Frozen `client/` changes: none

### Changes

- Added local action-verb detection.
- Added repeated action-verb and duplicate-content checks.
- Added dense-bullet detection.
- Added a local technical vocabulary allowlist.
- Kept all rules deterministic and independent of provider/Judge calls.

### Commands and actual results

```text
cd server
npm test
48 tests passed, 0 failed
```

The suite includes action verb, duplicate achievement/content, and technical allowlist checks.

## Remaining repository-verifiable work

- Status: implemented
- External provider/vendor rollout: not performed

### Additional changes

- `AI_V2_ENABLED=true` now branches to the staged edit wrapper; flag-off retains the direct legacy wrapper.
- Added startup AI configuration validation for boolean flags and retry limits.
- Added bounded same-provider transient retry for timeout/rate-limit/provider-outage errors.
- Added provider-neutral estimated cost configuration and Firestore usage metadata.
- Made `AI_RESUME_INTELLIGENCE_ENABLED` control optional writing rules.
- Added tests for staged flag branching, optional intelligence, transient retry recognition, and configuration validation.

### Commands and actual results

```text
cd server
npm test
51 tests passed, 0 failed
```

### External prerequisites intentionally not claimed

- Presidio deployment and privacy precision/recall benchmarking require infrastructure and labelled fixtures.
- Langfuse vendor account, credentials, retention review, and dashboard setup remain external.
- Live Gemini/OpenRouter quality, cost, and latency benchmarks remain unavailable without provider credentials.
- Production rollout and observation-window approval remain deployment decisions.
- Legacy internal cleanup remains blocked until staged/legacy parity is approved.

## Code sanitization and evaluation completion

- Status: implemented
- Frontend behavior: unchanged
- Frozen `client/` changes: none

### Changes

- Removed no-op pass-through wrappers (`executeV2ResumeAI.js`, `requestAdapter.js`, `responseAdapter.js`) and discarded `resolveFallback` / unused imports in `service.js`.
- Updated `diagnosticsRecord.resumeContext` to store the minimal sanitized `context` rather than the full `sanitized` resume.
- Fixed `tokenBudget.js` (`getOperationBudget` now honors operation-specific budgets first; `enforceTokenBudget` drops `optional` then `supporting` before touching `target` items).
- Fixed `validateFacts.js` currency regex so `\$`-prefixed amounts (e.g. `$120k`) are detected.
- Wired `TECHNICAL_ALLOWLIST` into `writingRules.js` repeated-word checks.
- Expanded `golden.json` from 24 to 50 synthetic/de-identified cases and added `runGoldenEval.js` (`npm run eval:ai`).
- Added `runPrivacyBenchmark.js` (`npm run eval:privacy`) measuring precision/recall on labelled synthetic PII + preserved professional/technical entities.
- Refactored privacy detection into an in-process modular Node.js privacy engine (`server/ai/privacy/` with `privacyService`, `entityPolicies`, `placeholderStore`, `detectPII`, `resolveOverlaps`, `mask`, `hydrate`, `leakageScan`, and `recognizers/`) and removed all Docker/Presidio sidecar dependencies (`docker-compose.presidio.yml`, `presidioClient.js`, `AI_PRIVACY_DETECTOR`, `PRESIDIO_*`).

## Privacy & Runtime Hardening Pass

- Status: implemented
- Frontend behavior: unchanged
- Frozen `client/` changes: none

### Changes

- **Dual-input PII detection**: Updated `server/ai/privacy/privacyService.js` and `detectPII.js` so both `resume` and `instruction` are scanned using a single request-scoped `PlaceholderManager`.
- **Global placeholder reservation & safe hydration**: Reserved placeholder-like tokens across both `resume` and `instruction` before allocating new placeholders; updated `hydrate.js` to use single-pass regex token replacement and `placeholderStore.js` to distinguish issued placeholders from reserved literals.
- **Production privacy enforcement**: Updated `privacyService.js` (`assertPrivacyAllowed`) and `validateConfig.js` to require `AI_PRIVACY_ENABLED=true` and reject `AI_PRIVACY_FAIL_CLOSED=false` when `NODE_ENV=production`.
- **Single active orchestration (`AI_V2_ENABLED` cleanup)**: Removed misleading `AI_V2_ENABLED` rollback guidance from `server/AGENTS.md` and `docs/ai-v2/api-contract.md`; documented deployment rollback and `AI_SHARED_MONTHLY_REQUEST_LIMIT=0`.
- **Pre-hydration leakage & placeholder integrity**: Added `assertNoMalformedPlaceholders` and `assertNoPreHydrationLeak` in `leakageScan.js` (including `addressRecognizer`) and updated `service.js` (`validateAndApplyResponse`) to validate before hydration.
- **Clause-scoped passport recognizer**: Scoped `passportRecognizer` in `recognizers/indianIdentifiers.js` to the local clause so adjacent build tags are not false-positived.
- **Cost accounting & observability**: Updated `service.js` (`aggregateUsage`, `resolvePricing`, `estimateRequestCost`) to aggregate token usage across provider attempts without double-counting, validate pricing values, support optional `AI_MODEL_PRICING_JSON`, and distinguish `estimatedCostUsd` vs `successfulCostUsd`. Made `diagnostics.js` and `mask.js` null-safe on `manager`.
- **Expanded privacy benchmark & regression suite**: Expanded `runPrivacyBenchmark.js` to 83 synthetic cases (`precision=1`, `recall=1`, `TP=383`, `FN=0`, `FP=0`) and added `server/test/aiHardening.test.js`.
