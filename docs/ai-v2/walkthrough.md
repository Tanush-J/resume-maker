# AI Privacy & Runtime Hardening Walkthrough

## 1. What Was Changed

- **Dual-input PII detection (`server/ai/privacy/privacyService.js`, `detectPII.js`)**: Both `resume` and `instruction` are now independently scanned and masked using one shared request-scoped `PlaceholderManager`.
- **Global placeholder collision prevention & safe hydration (`server/ai/privacy/hydrate.js`, `placeholderStore.js`, `privacyService.js`)**: All placeholder-like tokens across both `resume` and `instruction` are reserved before any new placeholders are allocated. Hydration uses single-pass `PLACEHOLDER_REGEX` replacement and only replaces placeholders issued by the current request's manager.
- **Fail-closed production privacy enforcement (`server/ai/privacy/privacyService.js`, `server/ai/application/validateConfig.js`)**: `NODE_ENV=production` now requires `AI_PRIVACY_ENABLED=true` and rejects `AI_PRIVACY_FAIL_CLOSED=false` at both config validation and `privacyService.sanitize()` runtime.
- **Removed misleading `AI_V2_ENABLED` rollback docs (`server/AGENTS.md`, `docs/ai-v2/api-contract.md`)**: `server/ai/service.js` is the single active orchestration path; documented actual recovery (deployment rollback or `AI_SHARED_MONTHLY_REQUEST_LIMIT=0`).
- **Pre-hydration leakage & placeholder integrity (`server/ai/privacy/leakageScan.js`, `placeholderStore.js`, `service.js`)**: Added `assertNoMalformedPlaceholders` and `assertNoPreHydrationLeak` (including `addressRecognizer`), executed before `applyPatch` hydrates output.
- **Clause-scoped passport recognizer (`server/ai/privacy/recognizers/indianIdentifiers.js`)**: Scoped contextual `passport` keyword matching to the local clause (`;`, `.`, `\n` boundaries) to eliminate false positives on adjacent build/release tags.
- **Retry-aware cost accounting (`server/ai/service.js`, `validateConfig.js`)**: Added `aggregateUsage`, `resolvePricing` (supporting `AI_MODEL_PRICING_JSON` with fallback to `AI_INPUT_COST_PER_MILLION_USD` / `AI_OUTPUT_COST_PER_MILLION_USD`), and `estimateRequestCost` with finite non-negative validation, `0`-cost free-tier support, and `estimatedCostUsd` vs `successfulCostUsd`.
- **Null-safe diagnostics (`server/ai/diagnostics.js`, `server/ai/privacy/mask.js`)**: Guarded against `null` manager when privacy fails before manager creation.
- **Expanded privacy benchmark (`server/ai/evaluation/runPrivacyBenchmark.js`)**: Expanded from 3 to 83 labelled synthetic cases covering Indian/international PII, resume content preservation, and adversarial cases.

## 2. Security Issues Fixed

1. **Instruction-only PII bypass (P0)**: Emails, phones, PAN/Aadhaar/passport numbers, addresses, and custom recognizer matches appearing only in `instruction` are now detected and masked before provider invocation.
2. **Placeholder collision & hydration hijacking (P0)**: Literal `[EMAIL_1]` / `[PHONE_1]` tokens in `instruction` or `resume` are reserved before allocation and never hydrated into another field's original PII.
3. **Production privacy bypass (P0)**: Missing or `false` `AI_PRIVACY_ENABLED` (or `AI_PRIVACY_FAIL_CLOSED=false`) in `production` now fails closed before any provider call.
4. **Post-generation leakage & validation ordering (P1)**: Malformed placeholders, exposed original PII, and newly fabricated email/phone/PAN/Aadhaar/passport/address patterns are now checked before hydration.

## 3. Files Modified

- `server/ai/privacy/privacyService.js`
- `server/ai/privacy/detectPII.js`
- `server/ai/privacy/placeholderStore.js`
- `server/ai/privacy/hydrate.js`
- `server/ai/privacy/leakageScan.js`
- `server/ai/privacy/mask.js`
- `server/ai/privacy/index.js`
- `server/ai/privacy/recognizers/indianIdentifiers.js`
- `server/ai/service.js`
- `server/ai/diagnostics.js`
- `server/ai/application/validateConfig.js`
- `server/ai/evaluation/runPrivacyBenchmark.js`
- `server/test/ai.test.js`
- `server/test/aiHardening.test.js` (new)
- `server/AGENTS.md`
- `docs/ai-v2/api-contract.md`
- `docs/ai-v2/implementation-log.md`
- `docs/ai-v2/walkthrough.md` (new)

## 4. New Test Cases

Added `server/test/aiHardening.test.js` covering:
- Email, phone, Indian identifiers (PAN, Aadhaar), address, and custom recognizer in `instruction`.
- Shared placeholder reuse and deterministic numbering across `resume` and `instruction`.
- Literal `[EMAIL_1]` / `[PHONE_1]` reservation in `instruction` and `resume`, unknown/malformed placeholders, and concurrent request isolation.
- Production privacy enforcement (`AI_PRIVACY_ENABLED` missing/false), detector failure, masking failure, and verification that `fetch` is never invoked after a privacy failure.
- `resumeAI.execute` single-path delegation regardless of `AI_V2_ENABLED`.
- Pre-hydration leakage detection (exposed original PII, fabricated email/phone/PAN/address) and preservation of valid resume content (companies, universities, tech stack, metrics, dates).
- Cost accounting: normal, zero tokens, missing usage, invalid pricing, free-tier vs model-specific pricing (`AI_MODEL_PRICING_JSON`), multi-attempt aggregation, and end-to-end retry usage capture.
- Observability client allowlisting and non-fatal behavior.

## 5. Actual Test Results

- `cd server; node --test test/ai.test.js test/aiHardening.test.js test/templates.test.js`: **56 passed, 0 failed**.
- `cd server; npm test` (baseline): `test/pdfFonts.test.js` failed in the sandbox due to `cosmiconfig` traversing above the workspace root (`EPERM: operation not permitted, open 'D:\Projects\package.json'`), while all 47 other tests passed.
- `cd server; npm run eval:ai`: **Golden Eval: 50/50 passed**.
- `cd server; npm run eval:privacy`: **Privacy Benchmark: cases=83 precision=1 recall=1 (TP=383, FN=0, FP=0)**.
- `cd vite-client; npm run build`: Failed in sandbox (`tsc -b` referenced `D:/Projects/node_modules/@types/*` outside the workspace).

## 6. Privacy Benchmark Metrics

- **Test cases**: 83 (synthetic labelled corpus)
- **True Positives (TP)**: 383
- **False Negatives (FN)**: 0
- **False Positives (FP)**: 0
- **Precision**: 1.0
- **Recall**: 1.0

*(Note: Precision/recall of 1.0 is measured on the synthetic benchmark corpus and does not imply 100% real-world detection accuracy.)*

## 7. Configuration Changes

- `AI_PRIVACY_ENABLED=true` is mandatory when `NODE_ENV=production` (missing or `false` fails config validation and runtime sanitization).
- `AI_PRIVACY_FAIL_CLOSED` cannot be `false` when `NODE_ENV=production`.
- Optional `AI_MODEL_PRICING_JSON` supported for per-model input/output pricing per million tokens, falling back to `AI_INPUT_COST_PER_MILLION_USD` and `AI_OUTPUT_COST_PER_MILLION_USD`.

## 8. Remaining Known Limitations

- Free-text city/state names without street markers or PIN codes are not masked unless present in structured `header.location` / `item.location` fields.
- Free-text personal names that are not present in `header.name` or `item.name` are not masked by a general NER model (the engine is deterministic/regex-based in-process Node.js).
- `server/package.json` has no `build` script (`npm run build` is only defined in `vite-client/package.json`).

## 9. Deployment Considerations

- Ensure `AI_PRIVACY_ENABLED=true` and `AI_PRIVACY_FAIL_CLOSED=true` are explicitly set in production environment variables before starting the server.
- Configure `AI_INPUT_COST_PER_MILLION_USD` / `AI_OUTPUT_COST_PER_MILLION_USD` (or `AI_MODEL_PRICING_JSON`) if cost estimates are desired in Firestore usage records.
