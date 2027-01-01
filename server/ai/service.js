'use strict';

const crypto = require('node:crypto');
const { privacyService, sanitizeValue } = require('./privacy');
const { validatePatch } = require('./schema');
const { validateResume } = require('../validation');
const { logAiDiagnostics } = require('./diagnostics');
const { normalizeEditRequest } = require('./application/normalizeRequest');
const { resolveIntent } = require('./application/resolveIntent');
const { buildContext } = require('./application/buildContext');
const { getPrompt } = require('./prompts/registry');
const { createProvider } = require('./providers');
const { parseModelJson } = require('./validation/outputSchema');
const { isTransientProviderError, resolveRetryPolicy } = require('./policies');
const {
  buildUsageDetails,
  startGenerationObservation,
  withObservedSpan,
  withResumeAiTrace,
} = require('./observability/traceAIRequest');
const { sanitizeEvent } = require('./observability/sanitizeEvent');
const { runDeterministicChecks } = require('./validation/runDeterministicChecks');
const { runJudge, isJudgeEnabled } = require('./evaluation/runJudge');
const { normalizeProviderPolicy } = require('./application/modelRouter');

const activeRequests = new Set();

const normalizeProviderError = (error) => {
  if (error?.code) return error;
  const normalized = new Error(error?.message || 'The AI provider request failed.');
  normalized.statusCode = error?.statusCode || 502;
  normalized.code = 'AI_PROVIDER_ERROR';
  return normalized;
};

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.statusCode = status;
  err.code = code;
  return err;
};

const monthKey = () => new Date().toISOString().slice(0, 7);

const clone = (value) => JSON.parse(JSON.stringify(value));

const applyPatch = (resume, patch, manager) => {
  const updated = clone(resume);
  const change = patch.change;
  const uniqueItem = (sectionId, itemId) => {
    const section = updated.content.sections.find((item) => item.id === sectionId);
    const matches = (section?.items || []).filter((entry) => entry.id === itemId);
    if (matches.length !== 1) throw httpError(matches.length ? 422 : 404,
      matches.length ? 'AI_TARGET_AMBIGUOUS' : 'AI_TARGET_NOT_FOUND',
      `The requested ${sectionId} item is missing or ambiguous.`);
    return { section, item: matches[0] };
  };

  const hydrateText = (value) => {
    manager.assertNoUnknownPlaceholders(value);
    return Array.isArray(value)
      ? value.map((item) => manager.hydrate(item))
      : manager.hydrate(value);
  };

  if (change.operation === 'update_summary') {
    const summary = uniqueItem('summary', change.itemId).item;
    summary.text = hydrateText(change.text);
  } else if (change.operation === 'update_experience_description') {
    const item = uniqueItem('experience', change.itemId).item;
    item.description = hydrateText(change.description);
  } else if (change.operation === 'update_project_description') {
    const item = uniqueItem('projects', change.itemId).item;
    item.description = hydrateText(change.description);
  } else if (change.operation === 'update_skills') {
    const section = updated.content.sections.find((item) => item.id === 'skills');
    const item = section?.items?.[0];
    if (!item) throw httpError(404, 'AI_TARGET_NOT_FOUND', 'The skills section was not found.');
    item.tags = hydrateText(change.tags);
  } else if (change.operation === 'update_achievement_description') {
    const item = uniqueItem('achievements', change.itemId).item;
    item.description = hydrateText(change.description);
  }

  validateResume(updated);
  return updated;
};

const getUsage = async (db, uid) => {
  const snapshot = await db.doc(`users/${uid}/aiUsage/current`).get();
  return snapshot.exists ? snapshot.data() : { month: monthKey(), sharedUsed: 0 };
};

const consumeSharedQuota = async (db, uid) => {
  const limit = Number(process.env.AI_SHARED_MONTHLY_REQUEST_LIMIT || 10);
  const ref = db.doc(`users/${uid}/aiUsage/current`);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const data = snapshot.exists ? snapshot.data() : {};
    const currentMonth = monthKey();
    const used = data.month === currentMonth ? Number(data.sharedUsed || 0) : 0;
    if (used >= limit) {
      throw httpError(429, 'SHARED_QUOTA_EXCEEDED', 'The monthly shared AI allowance has been used.');
    }
    transaction.set(ref, {
      month: currentMonth,
      sharedUsed: used + 1,
      updatedAt: new Date().toISOString(),
    }, { merge: true });
  });
};

const recordUsage = async (db, uid, record) => {
  const ref = db.collection(`users/${uid}/aiUsage/requests`).doc();
  await ref.set({
    timestamp: new Date().toISOString(),
    provider: record.provider,
    model: record.model,
    mode: record.mode,
    status: record.status,
    errorCode: record.errorCode || null,
    inputTokens: record.inputTokens ?? null,
    outputTokens: record.outputTokens ?? null,
    estimatedCostUsd: record.estimatedCostUsd ?? null,
    successfulCostUsd: record.successfulCostUsd ?? null,
  });
};

const parseNonNegativePrice = (raw) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return Number.NaN;
  return parsed;
};

const resolvePricing = ({ model, env = process.env } = {}) => {
  if (env.AI_MODEL_PRICING_JSON && String(env.AI_MODEL_PRICING_JSON).trim()) {
    try {
      const table = JSON.parse(env.AI_MODEL_PRICING_JSON);
      if (model && table && typeof table === 'object' && table[model]) {
        const entry = table[model];
        const input = parseNonNegativePrice(entry.input);
        const output = parseNonNegativePrice(entry.output);
        if (Number.isNaN(input) || Number.isNaN(output) || input === null || output === null) {
          return { invalid: true };
        }
        return { input, output, invalid: false };
      }
    } catch {
      return { invalid: true };
    }
  }

  const input = parseNonNegativePrice(env.AI_INPUT_COST_PER_MILLION_USD);
  const output = parseNonNegativePrice(env.AI_OUTPUT_COST_PER_MILLION_USD);
  if (Number.isNaN(input) || Number.isNaN(output)) return { invalid: true };
  if (input === null && output === null) return null;
  return {
    input: input ?? 0,
    output: output ?? 0,
    invalid: false,
  };
};

const aggregateUsage = (attempts = []) => {
  let hasInput = false;
  let hasOutput = false;
  let inputTokens = 0;
  let outputTokens = 0;

  for (const attempt of attempts) {
    if (!attempt || typeof attempt !== 'object') continue;
    const inTok = attempt.inputTokens;
    const outTok = attempt.outputTokens;
    if (typeof inTok === 'number' && Number.isFinite(inTok) && inTok >= 0) {
      inputTokens += inTok;
      hasInput = true;
    }
    if (typeof outTok === 'number' && Number.isFinite(outTok) && outTok >= 0) {
      outputTokens += outTok;
      hasOutput = true;
    }
  }

  return {
    inputTokens: hasInput ? inputTokens : null,
    outputTokens: hasOutput ? outputTokens : null,
    hasUsage: hasInput || hasOutput,
  };
};

const estimateRequestCost = (providerRecord, env = process.env) => {
  if (!providerRecord || typeof providerRecord !== 'object') return null;
  const pricing = resolvePricing({ model: providerRecord.model, env });
  if (!pricing || pricing.invalid) return null;

  const usage = Array.isArray(providerRecord.attempts)
    ? aggregateUsage(providerRecord.attempts)
    : aggregateUsage([{
      inputTokens: providerRecord.inputTokens,
      outputTokens: providerRecord.outputTokens,
    }]);

  if (!usage.hasUsage) return null;

  const inTok = usage.inputTokens ?? 0;
  const outTok = usage.outputTokens ?? 0;
  const cost = (inTok / 1_000_000) * pricing.input + (outTok / 1_000_000) * pricing.output;
  return Number(cost.toFixed(8));
};

const getProviderConfig = (provider, byokKey) => {
  if (byokKey) {
    return { key: byokKey, mode: 'byok' };
  }
  if (provider === 'gemini') {
    const key = process.env.GEMINI_API_KEY;
    if (!key) throw httpError(503, 'AI_NOT_CONFIGURED', 'The shared Gemini provider is not configured.');
    return { key, mode: 'shared' };
  }
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw httpError(503, 'AI_NOT_CONFIGURED', 'The shared OpenRouter provider is not configured.');
  return { key, mode: 'shared' };
};

const RETRYABLE_VALIDATION_CODES = new Set([
  'MALFORMED_AI_RESPONSE',
  'INVALID_AI_OPERATION',
  'UNKNOWN_PLACEHOLDER',
  'MALFORMED_PLACEHOLDER',
  'AI_OUTPUT_PII_LEAK',
]);

const validateAndApplyResponse = ({ rawText, sourceResume, uid, instruction, manager }) => {
  const patch = validatePatch(parseModelJson(rawText));
  // Validate placeholder integrity and leakage BEFORE hydrating any output.
  manager.assertNoPreHydrationLeak(rawText);
  manager.assertNoPreHydrationLeak(patch);
  const updatedResume = applyPatch({ ...sourceResume, ownerId: uid }, patch, manager);
  manager.assertNoSensitiveLeak(updatedResume);
  runDeterministicChecks({
    sourceResume,
    instruction,
    rawPatch: { explanation: patch.explanation, changes: [patch.change] },
    updatedResume,
    changeContext: { env: process.env },
  });
  return { patch, updatedResume };
};

const systemPrompt = getPrompt('resume-edit', 'v1').systemPrompt;

const editResume = async ({ db, uid, resumeId, resume, instruction, provider = 'gemini', byokKey, requestMetadata }) => {
  const normalized = normalizeEditRequest({
    resumeId,
    resume,
    instruction,
    provider,
    byokKey,
    requestMetadata,
  });
  resumeId = normalized.resumeId;
  resume = normalized.resume;
  instruction = normalized.instruction;
  provider = normalized.provider;
  byokKey = normalized.byokKey;
  requestMetadata = normalized.requestMetadata;
  if (activeRequests.has(uid)) {
    throw httpError(429, 'AI_REQUEST_IN_PROGRESS', 'An AI edit is already in progress.');
  }

  activeRequests.add(uid);
  const startedAt = Date.now();
  const correlationId = requestMetadata?.requestId || crypto.randomUUID();
  const mode = byokKey ? 'byok' : 'shared';
  let result;
  let providerRecord = { provider, mode, status: 'error' };
  let diagnosticsManager = null;
  let diagnosticsRecord = {
    requestId: correlationId,
    provider,
    model: providerRecord.model,
    timestamp: new Date().toISOString(),
    retryCount: 0,
    responseStatus: null,
    validationStatus: 'pending',
    systemPrompt: null,
    userPrompt: null,
    resumeContext: null,
    finalProviderPayload: null,
    generationConfig: null,
    sanitizedModelResponse: null,
  };

  return withResumeAiTrace({
    name: 'resume-ai-edit',
    requestId: correlationId,
    userId: uid,
    sessionId: requestMetadata?.sessionId || resumeId,
    operation: 'edit',
    provider,
    mode,
    tags: [provider, mode, 'edit'],
    metadata: {
      environment: process.env.NODE_ENV || 'development',
      promptId: 'resume-edit',
      promptVersion: 'v1',
      privacyDetectorVersion: 'node-v2',
    },
  }, async (rootSpan) => {
    try {
      if (resume.id !== resumeId) throw httpError(422, 'INVALID_RESUME', 'The resume draft ID does not match the route resume ID.');
      if (resume.ownerId && resume.ownerId !== uid) throw httpError(403, 'permission-denied', 'Resume ownership mismatch.');

      const snapshot = await db.collection('users').doc(uid).collection('resumes').doc(resumeId).get();
      if (!snapshot.exists) throw httpError(404, 'resume/not-found', 'Resume not found.');
      const persisted = snapshot.data();
      if (persisted.ownerId !== uid) throw httpError(403, 'permission-denied', 'Resume ownership mismatch.');
      validateResume({ ...resume, ownerId: uid });

      const config = getProviderConfig(provider, byokKey);
      if (config.mode === 'shared') await consumeSharedQuota(db, uid);

      const {
        sanitized,
        sanitizedInstruction,
        manager,
        metadata: privacyMetadata,
      } = await withObservedSpan(
        'privacy-sanitize',
        { asType: 'guardrail', input: { operation: 'edit' } },
        async (span) => {
          const out = await privacyService.sanitize({
            resume: { ...resume, ownerId: uid },
            instruction: instruction.trim(),
          });
          span.update({
            output: {
              maskedEntityCount: out.manager.mapping.size,
              privacyDetectorVersion: out.metadata.detectorVersion,
              durationMs: out.metadata.durationMs,
            },
          });
          return out;
        },
      );
      diagnosticsManager = manager;
      const routingPolicy = normalizeProviderPolicy({ provider, byokKey, env: process.env });
      const retryPolicy = resolveRetryPolicy(process.env);
      const { intent, context } = await withObservedSpan(
        'intent-and-context',
        { asType: 'span', input: { operation: 'edit' } },
        async (span) => {
          const resolvedIntent = resolveIntent(sanitizedInstruction, sanitized);
          const builtContext = buildContext(sanitized, resolvedIntent);
          span.update({
            output: {
              operation: resolvedIntent.operation,
              targetSection: resolvedIntent.sectionId,
            },
          });
          return { intent: resolvedIntent, context: builtContext };
        },
      );
      const timeoutMs = Number(process.env.AI_REQUEST_TIMEOUT_MS || 30000);
      const aiProvider = createProvider({ provider, apiKey: config.key, timeoutMs });
      providerRecord.model = provider === 'gemini'
        ? (process.env.GEMINI_MODEL || 'gemini-4-hydrogen')
        : (process.env.OPENROUTER_MODEL || 'openrouter/free');
      diagnosticsRecord.model = providerRecord.model;
      diagnosticsRecord.systemPrompt = systemPrompt;
      diagnosticsRecord.resumeContext = context;
      diagnosticsRecord.userPrompt = sanitizedInstruction;

      const maxOutputTokens = Number(process.env.AI_MAX_OUTPUT_TOKENS || 800);
      const usageAttempts = [];
      let providerResult;
      try {
        let providerAttempt = 0;
        while (true) {
          const generation = startGenerationObservation({
            name: providerAttempt === 0 ? 'llm-edit-generation' : 'llm-edit-generation-retry',
            model: providerRecord.model,
            modelParameters: {
              temperature: 0.2,
              maxOutputTokens,
            },
            input: {
              operation: 'edit',
              targetSection: intent.sectionId,
              promptId: 'resume-edit',
              promptVersion: 'v1',
            },
            metadata: {
              provider,
              mode: routingPolicy.mode,
              retryCount: providerAttempt,
            },
          });
          try {
            providerResult = await aiProvider.generateEdit({
              systemPrompt,
              resume: context,
              instruction: sanitizedInstruction,
            });
            usageAttempts.push(providerResult.usage || {});
            const attemptCost = estimateRequestCost({
              model: providerRecord.model,
              inputTokens: providerResult.usage?.inputTokens,
              outputTokens: providerResult.usage?.outputTokens,
            });
            generation.update({
              output: {
                responseStatus: providerResult.providerDiagnostics?.responseStatus || 200,
                textLength: providerResult.text.length,
              },
              usageDetails: buildUsageDetails(providerResult.usage),
              ...(attemptCost !== null ? { costDetails: { total: attemptCost } } : {}),
            });
            generation.end();
            break;
          } catch (providerError) {
            generation.update({
              level: 'ERROR',
              statusMessage: providerError?.code || providerError?.message || 'Provider error',
              metadata: {
                errorCode: providerError?.code || 'AI_PROVIDER_ERROR',
                responseStatus: providerError?.providerDiagnostics?.responseStatus || null,
              },
            });
            generation.end();
            if (
              providerAttempt < retryPolicy.maxRetries
              && isTransientProviderError(providerError)
            ) {
              providerAttempt += 1;
              diagnosticsRecord.retryCount = providerAttempt;
              continue;
            }
            throw providerError;
          }
        }
        diagnosticsRecord.finalProviderPayload = providerResult.providerDiagnostics?.payload || null;
        diagnosticsRecord.generationConfig = providerResult.providerDiagnostics?.generationConfig || null;
        diagnosticsRecord.responseStatus = providerResult.providerDiagnostics?.responseStatus || null;
      } catch (error) {
        diagnosticsRecord.finalProviderPayload = error.providerDiagnostics?.payload || null;
        diagnosticsRecord.generationConfig = error.providerDiagnostics?.generationConfig || null;
        diagnosticsRecord.responseStatus = error.providerDiagnostics?.responseStatus || null;
        if (error.code === 'INVALID_PROVIDER') throw error;
        throw normalizeProviderError(error);
      }

      let patch;
      let updatedResume;
      try {
        ({ patch, updatedResume } = await withObservedSpan(
          'validate-and-hydrate',
          { asType: 'guardrail', input: { operation: 'edit' } },
          async (span) => {
            const validated = validateAndApplyResponse({
              rawText: providerResult.text,
              sourceResume: resume,
              uid,
              instruction,
              manager,
            });
            span.update({
              output: {
                validationStatus: 'passed',
                operation: validated.patch?.change?.operation || null,
              },
            });
            return validated;
          },
        ));
      } catch (firstError) {
        if (!RETRYABLE_VALIDATION_CODES.has(firstError.code)) {
          throw firstError;
        }
        const allowedRetries = retryPolicy.maxRetries;
        if (allowedRetries < 1) throw firstError;
        diagnosticsRecord.retryCount = Math.max(diagnosticsRecord.retryCount, 1);
        diagnosticsRecord.validationStatus = 'retrying';
        const retryGeneration = startGenerationObservation({
          name: 'llm-edit-generation-validation-retry',
          model: providerRecord.model,
          modelParameters: {
            temperature: 0.2,
            maxOutputTokens,
          },
          input: {
            operation: 'edit',
            targetSection: intent.sectionId,
            promptId: 'resume-edit',
            promptVersion: 'v1',
          },
          metadata: {
            provider,
            mode: routingPolicy.mode,
            retryCount: diagnosticsRecord.retryCount,
          },
        });
        let retryResult;
        try {
          retryResult = await aiProvider.generateEdit({
            systemPrompt: `${systemPrompt}\nYour previous response was rejected. Return only valid JSON with exactly one supported operation, no leaked PII, and no unknown or malformed placeholders.`,
            resume: context,
            instruction: sanitizedInstruction,
          });
          const retryCost = estimateRequestCost({
            model: providerRecord.model,
            inputTokens: retryResult.usage?.inputTokens,
            outputTokens: retryResult.usage?.outputTokens,
          });
          retryGeneration.update({
            output: {
              responseStatus: retryResult.providerDiagnostics?.responseStatus || 200,
              textLength: retryResult.text.length,
            },
            usageDetails: buildUsageDetails(retryResult.usage),
            ...(retryCost !== null ? { costDetails: { total: retryCost } } : {}),
          });
          retryGeneration.end();
        } catch (retryError) {
          retryGeneration.update({
            level: 'ERROR',
            statusMessage: retryError?.code || retryError?.message || 'Retry provider error',
          });
          retryGeneration.end();
          throw retryError;
        }
        usageAttempts.push(retryResult.usage || {});
        providerResult = retryResult;
        diagnosticsRecord.finalProviderPayload = retryResult.providerDiagnostics?.payload || null;
        diagnosticsRecord.generationConfig = retryResult.providerDiagnostics?.generationConfig || null;
        diagnosticsRecord.responseStatus = retryResult.providerDiagnostics?.responseStatus || null;
        ({ patch, updatedResume } = await withObservedSpan(
          'validate-and-hydrate-retry',
          { asType: 'guardrail', input: { operation: 'edit', retryCount: diagnosticsRecord.retryCount } },
          async (span) => {
            const validated = validateAndApplyResponse({
              rawText: providerResult.text,
              sourceResume: resume,
              uid,
              instruction,
              manager,
            });
            span.update({
              output: {
                validationStatus: 'passed',
                operation: validated.patch?.change?.operation || null,
              },
            });
            return validated;
          },
        ));
      }

      if (
        String(process.env.AI_EVALUATION_ENABLED || 'false').toLowerCase() === 'true'
        && isJudgeEnabled(process.env)
      ) {
        const judge = await withObservedSpan(
          'llm-judge',
          { asType: 'evaluator', input: { provider, model: providerRecord.model } },
          async (span) => {
            const judgeResult = await runJudge({
              provider,
              sourceResume: sanitized,
              instruction: sanitizedInstruction,
              patch,
              providerImpl: aiProvider,
              env: process.env,
            });
            span.update({
              output: {
                pass: judgeResult.pass,
                scores: judgeResult.scores,
              },
            });
            return judgeResult;
          },
        );
        if (!judge.pass) {
          const error = new Error('The AI judge rejected the proposal.');
          error.statusCode = 422;
          error.code = 'AI_JUDGE_REJECTED';
          throw error;
        }
      }
      diagnosticsRecord.sanitizedModelResponse = sanitizeValue(providerResult.text, manager);
      diagnosticsRecord.validationStatus = 'passed';
      providerRecord.status = 'success';
      const aggregatedUsage = aggregateUsage(usageAttempts);
      providerRecord.inputTokens = aggregatedUsage.inputTokens;
      providerRecord.outputTokens = aggregatedUsage.outputTokens;
      providerRecord.attempts = usageAttempts;
      providerRecord.estimatedCostUsd = estimateRequestCost({
        model: providerRecord.model,
        attempts: usageAttempts,
      });
      providerRecord.successfulCostUsd = estimateRequestCost({
        model: providerRecord.model,
        inputTokens: providerResult.usage?.inputTokens,
        outputTokens: providerResult.usage?.outputTokens,
      });
      result = {
        patch,
        updatedResume,
        explanation: patch.explanation,
        privacy: {
          mode: 'standard',
          maskedCategories: ['direct-identifiers', 'free-text-identifiers', 'india-identifiers'],
        },
      };
    } catch (error) {
      providerRecord.errorCode = error.code || 'AI_REQUEST_FAILED';
      diagnosticsRecord.validationStatus = RETRYABLE_VALIDATION_CODES.has(error.code)
        ? 'failed'
        : diagnosticsRecord.validationStatus;
      diagnosticsRecord.error = {
        code: error.code || 'AI_REQUEST_FAILED',
        message: error.message || 'Unable to complete the AI edit.',
      };
      if (error.providerDiagnostics) {
        diagnosticsRecord.finalProviderPayload = error.providerDiagnostics.payload || diagnosticsRecord.finalProviderPayload;
        diagnosticsRecord.generationConfig = error.providerDiagnostics.generationConfig || diagnosticsRecord.generationConfig;
        diagnosticsRecord.responseStatus = error.providerDiagnostics.responseStatus || diagnosticsRecord.responseStatus;
      }
      throw error;
    } finally {
      activeRequests.delete(uid);
      diagnosticsRecord.durationMs = Date.now() - startedAt;
      try {
        logAiDiagnostics(diagnosticsRecord, diagnosticsManager);
      } catch {
        // Diagnostics are best-effort and must never change AI editing behavior.
      }
      try {
        await recordUsage(db, uid, providerRecord);
      } catch (usageError) {
        console.error('AI usage metadata write failed:', usageError.code || usageError.message);
      }
      try {
        rootSpan.update({
          output: {
            status: providerRecord.status,
            validationStatus: diagnosticsRecord.validationStatus,
            retryCount: diagnosticsRecord.retryCount,
            errorCode: providerRecord.errorCode || null,
          },
          level: providerRecord.status === 'error' ? 'ERROR' : 'DEFAULT',
          ...(providerRecord.errorCode ? { statusMessage: providerRecord.errorCode } : {}),
          metadata: sanitizeEvent({
            requestId: correlationId,
            operation: 'edit',
            provider,
            model: providerRecord.model || null,
            mode: providerRecord.mode,
            retryCount: diagnosticsRecord.retryCount,
            durationMs: diagnosticsRecord.durationMs,
            responseStatus: diagnosticsRecord.responseStatus,
            validationStatus: diagnosticsRecord.validationStatus,
            inputTokens: providerRecord.inputTokens ?? null,
            outputTokens: providerRecord.outputTokens ?? null,
            cost: providerRecord.estimatedCostUsd ?? null,
            errorCode: providerRecord.errorCode || null,
          }),
        });
      } catch {
        // Cloud observability is best-effort and must never change AI behavior.
      }
      if (diagnosticsManager) diagnosticsManager.destroy();
    }

    return result;
  });
};

const testProvider = async ({ uid, provider, byokKey, sessionId }) => {
  const config = getProviderConfig(provider, byokKey);
  const model = provider === 'gemini'
    ? (process.env.GEMINI_MODEL || 'gemini-4-hydrogen')
    : (process.env.OPENROUTER_MODEL || 'openrouter/free');

  return withResumeAiTrace({
    name: 'resume-ai-test-provider',
    requestId: crypto.randomUUID(),
    userId: uid,
    sessionId,
    operation: 'testProvider',
    provider,
    mode: config.mode,
    tags: [provider, config.mode, 'testProvider'],
    metadata: {
      environment: process.env.NODE_ENV || 'development',
      model,
    },
  }, async (rootSpan) => {
    const aiProvider = createProvider({
      provider,
      apiKey: config.key,
      timeoutMs: Number(process.env.AI_REQUEST_TIMEOUT_MS || 30000),
    });
    const generation = startGenerationObservation({
      name: 'llm-test-connection',
      model,
      modelParameters: { temperature: 0, maxOutputTokens: 8 },
      input: { operation: 'testProvider', provider },
    });
    try {
      await aiProvider.testConnection();
      generation.update({ output: { connected: true } });
      generation.end();
      rootSpan.update({ output: { connected: true, provider, mode: config.mode } });
      return { provider, mode: config.mode };
    } catch (error) {
      generation.update({
        level: 'ERROR',
        statusMessage: error?.code || error?.message || 'Connection test failed',
      });
      generation.end();
      rootSpan.update({
        level: 'ERROR',
        statusMessage: error?.code || error?.message || 'Connection test failed',
        output: { connected: false, errorCode: error?.code || 'AI_PROVIDER_ERROR' },
      });
      throw error;
    }
  });
};

module.exports = {
  aggregateUsage,
  editResume,
  estimateRequestCost,
  getUsage,
  resolvePricing,
  testProvider,
};
