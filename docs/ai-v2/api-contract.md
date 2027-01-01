# AI v2 Phase 0: API Contract

All endpoints require `Authorization: Bearer <Firebase ID token>`.

## Runtime Architecture

`server/ai/index.js` (`resumeAI.execute()`) delegates directly to `server/ai/service.js`. There is no separate legacy pipeline or `AI_V2_ENABLED` runtime switch. Recovery from an AI regression uses deployment rollback or disabling shared AI (`AI_SHARED_MONTHLY_REQUEST_LIMIT=0` / removing shared keys), while `AI_PRIVACY_ENABLED=true` and `AI_PRIVACY_FAIL_CLOSED=true` remain mandatory in production.

## Phase 2 rollout configuration

- `AI_CONTEXT_BUDGET_DEFAULT` controls the target-section context budget; the default is `12000` estimated characters/4 token units.
- `AI_MAX_RETRIES` bounds malformed-output repair attempts; the default is `1`, with a hard maximum of `2`.
- The existing provider and response contract remain unchanged.

## Phase 3 privacy configuration

- `AI_PRIVACY_ENABLED=true` enables request-scoped masking and leakage checks.
- `AI_PRIVACY_FAIL_CLOSED=true` blocks external generation when local privacy processing fails.
- Reversible mappings are destroyed after the request, including diagnostics/usage cleanup.

## Phase 4 observability configuration

- `AI_OBSERVABILITY_ENABLED=false` disables cloud telemetry by default.
- `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, and `LANGFUSE_BASE_URL` configure the optional Langfuse-compatible endpoint.
- `AI_OBSERVABILITY_TIMEOUT_MS` bounds cloud telemetry requests and defaults to `1500` milliseconds.
- Cloud payloads contain allowlisted metadata only. Prompt/completion, resume, instructions, placeholder maps, Firebase UID, and credentials are never included.

## Phase 5 evaluation configuration

- `AI_EVALUATION_ENABLED=false` disables evaluation execution.
- `AI_JUDGE_ENABLED=false` disables the optional structured LLM judge.
- Deterministic checks run before optional judging and cannot be overridden by a judge score.
- Real resumes are not replayed to evaluation providers by default.

## Authentication and common errors

- Missing bearer token: `401` `{ "message": "Missing Firebase ID token." }`
- Invalid/expired Firebase token: `401` `{ "message": "Invalid Firebase ID token." }`
- Route-specific errors use `{ "code": string, "message": string }`.
- Validation and provider errors generally use status `422`, `429`, `502`, `503`, or `504` as described below.

## GET `/api/ai/settings`

Response:

```json
{
  "defaultProvider": "gemini",
  "sharedConfigured": true,
  "byokSupported": ["gemini", "openrouter"],
  "keyStorage": "session-only"
}
```

`defaultProvider` and `sharedConfigured` depend on `AI_DEFAULT_PROVIDER` and its matching shared key.

## GET `/api/ai/usage`

Response:

```json
{
  "month": "2026-12",
  "sharedUsed": 2,
  "sharedLimit": 10,
  "sharedRemaining": 8
}
```

Usage is per Firebase UID and per UTC month key. A usage read failure uses `500`/`AI_USAGE_FAILED` where possible.

## POST `/api/ai/settings/test`

Request:

```json
{
  "provider": "gemini",
  "byokKey": "session-only-user-key"
}
```

Success:

```json
{
  "provider": "gemini",
  "mode": "byok"
}
```

Known errors:

- Unsupported provider: `422` `INVALID_PROVIDER`
- Missing key: `422` `BYOK_KEY_REQUIRED`
- Provider timeout: `504` `AI_PROVIDER_TIMEOUT`
- Provider rate limit: `429` `AI_PROVIDER_RATE_LIMIT`
- Provider unavailable/HTTP failure: `502` `AI_PROVIDER_ERROR`

## POST `/api/ai/edit`

Request:

```json
{
  "resumeId": "resume-1",
  "instruction": "Make the summary more concise.",
  "provider": "gemini",
  "byokKey": "optional-session-only-key",
  "resume": {}
}
```

`resume` must be the current submitted draft. `resumeId` must be a non-empty string and match `resume.id`. `resume.ownerId`, when present, must match the authenticated UID.

Success:

```json
{
  "patch": {
    "explanation": "Shortened the summary.",
    "change": {
      "operation": "update_summary",
      "itemId": "summary-1",
      "text": "Concise professional summary."
    }
  },
  "updatedResume": {},
  "explanation": "Shortened the summary.",
  "privacy": {
    "mode": "standard",
    "maskedCategories": [
      "direct-identifiers",
      "free-text-identifiers",
      "india-identifiers"
    ]
  }
}
```

Supported change operations:

- `update_summary`
- `update_experience_description`
- `update_project_description`
- `update_skills`
- `update_achievement_description`

Exactly one change is returned. Header, owner, dates, education, employers, links, section configuration, and other protected fields are not supported operations.

## Edit error contract

| Status | Code | Meaning |
|---|---|---|
| 422 | `INVALID_PROVIDER` | Unsupported provider |
| 422 | `INVALID_RESUME_ID` | Resume ID missing |
| 422 | `INVALID_RESUME` | Draft missing or mismatch |
| 422 | `INVALID_INSTRUCTION` | Instruction missing or over 1500 characters |
| 422 | `INVALID_AI_OPERATION` | Provider output is malformed or outside the supported schema |
| 422 | `MALFORMED_AI_RESPONSE` | Provider did not return parseable JSON |
| 422 | `UNKNOWN_PLACEHOLDER` | Provider output references an undeclared placeholder |
| 403 | `permission-denied` | Draft or persisted resume ownership mismatch |
| 404 | `resume/not-found` | Persisted resume missing |
| 404 | `AI_TARGET_NOT_FOUND` | Target item missing |
| 422 | `AI_TARGET_AMBIGUOUS` | Target item ID matched more than one item |
| 429 | `AI_REQUEST_IN_PROGRESS` | Another edit is active for the UID |
| 429 | `SHARED_QUOTA_EXCEEDED` | Shared monthly allowance exhausted |
| 503 | `AI_NOT_CONFIGURED` | Shared provider key missing |
| 502 | `EMPTY_AI_RESPONSE` | Provider returned no text |
| 502 | `AI_PROVIDER_ERROR` | Provider HTTP failure |
| 429 | `AI_PROVIDER_RATE_LIMIT` | Provider rate limit |
| 504 | `AI_PROVIDER_TIMEOUT` | Provider timeout |
| 500 | `AI_REQUEST_FAILED` | Other AI request failure |

## Quota and key policy

- BYO key use is session-only in the frontend and does not consume shared quota.
- Shared mode consumes quota once provider configuration is known and before provider generation.
- The provider quota is checked atomically in Firestore.
- A BYO key is never replaced with a shared key in `editResume()`.
- Key values are not returned by settings or usage.

## Retry behavior

There is currently one bounded retry after parse/schema/unknown-placeholder rejection. The retry supplies the sanitized context and instruction again, plus a short correction instruction. Provider success is revalidated before hydration.

Transient provider retries or cross-provider fallback are not currently implemented. One provider call is used for normal generation unless the first patch is rejected by local validation.

## Proposal behavior

AI edits are proposals. The API returns a hydrated updated resume, but the frontend only applies a proposal after explicit accept. Rejected, stale, or resume-mismatched proposals must not mutate the draft.

## Phase 6 routing configuration

- `AI_CONTEXT_BUDGET_DEFAULT` remains the default context budget; operation-specific defaults exist for summary, experience, projects, skills, and achievement edits.
- `AI_MAX_RETRIES` is capped at `2`.
- `AI_PROVIDER_FALLBACK_ENABLED=false` prevents provider fallback.
- BYO-key requests remain pinned to the explicitly selected provider and never fall back to a shared key or provider.

## Recovery and Rollback

- There is no `AI_V2_ENABLED` runtime switch; `server/ai/service.js` is the single active orchestration path.
- For incident recovery, revert the server deployment or set `AI_SHARED_MONTHLY_REQUEST_LIMIT=0` while keeping `AI_PRIVACY_ENABLED=true` and `AI_PRIVACY_FAIL_CLOSED=true`.
- Public AI API contracts and proposal approval behavior do not change.

## Optional Phase 8 configuration

- `AI_RESUME_INTELLIGENCE_ENABLED=false` keeps optional local resume-writing heuristics disabled unless explicitly enabled.
- The feature is local-only and does not replace protected-field, factual-support, privacy, or judge gates.

## Remaining implementation configuration

- `AI_INPUT_COST_PER_MILLION_USD` optionally estimates input-token cost.
- `AI_OUTPUT_COST_PER_MILLION_USD` optionally estimates output-token cost.
- Invalid AI boolean flags or retry counts outside `0` to `2` fail configuration validation.
- Transient provider timeout/rate-limit/provider-outage errors use only the selected provider and its existing credentials.
