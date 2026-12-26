'use strict';

const { sanitizeResume, sanitizeInstruction, sanitizeValue } = require('./privacy');
const { validatePatch } = require('./schema');
const { createProvider } = require('./providers');
const { validateResume } = require('../validation');
const { logAiDiagnostics } = require('./diagnostics');

const activeRequests = new Set();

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

const parseModelJson = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) throw httpError(422, 'MALFORMED_AI_RESPONSE', 'The AI provider returned invalid JSON.');
    try {
      return JSON.parse(match[0]);
    } catch {
      throw httpError(422, 'MALFORMED_AI_RESPONSE', 'The AI provider returned invalid JSON.');
    }
  }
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
    inputTokens: record.inputTokens || null,
    outputTokens: record.outputTokens || null,
  });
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

const systemPrompt = `You are a resume editing assistant. Return exactly one safe JSON edit operation.
Allowed operations:
{"operation":"update_summary","itemId":"string","text":"string"}
{"operation":"update_experience_description","itemId":"string","description":["string"]}
{"operation":"update_project_description","itemId":"string","description":["string"]}
{"operation":"update_skills","tags":["string"]}
{"operation":"update_achievement_description","itemId":"string","description":"string"}
Return {"explanation":"string","changes":[{operation object}]}.
Do not alter protected fields, names, contact details, dates, employers, education, links, or section configuration.
If the resume contains placeholders such as [PERSON_1] or [COMPANY_1], preserve them exactly whenever relevant.
Return concise, professional resume writing. Never include markdown or extra keys.`;

const editResume = async ({ db, uid, resumeId, resume, instruction, provider = 'gemini', byokKey }) => {
  if (typeof instruction !== 'string' || !instruction.trim()) {
    throw httpError(422, 'INVALID_INSTRUCTION', 'An editing instruction is required.');
  }
  if (instruction.length > 1500) {
    throw httpError(422, 'INVALID_INSTRUCTION', 'The editing instruction exceeds 1500 characters.');
  }
  if (activeRequests.has(uid)) {
    throw httpError(429, 'AI_REQUEST_IN_PROGRESS', 'An AI edit is already in progress.');
  }

  activeRequests.add(uid);
  const startedAt = Date.now();
  const correlationId = `${uid.slice(0, 8)}-${Date.now().toString(36)}`;
  let result;
  let providerRecord = { provider, mode: byokKey ? 'byok' : 'shared', status: 'error' };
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
  try {
    if (!resume || typeof resume !== 'object') throw httpError(422, 'INVALID_RESUME', 'A current resume draft is required.');
    if (resume.id !== resumeId) throw httpError(422, 'INVALID_RESUME', 'The resume draft ID does not match the route resume ID.');
    if (resume.ownerId && resume.ownerId !== uid) throw httpError(403, 'permission-denied', 'Resume ownership mismatch.');

    const snapshot = await db.collection('users').doc(uid).collection('resumes').doc(resumeId).get();
    if (!snapshot.exists) throw httpError(404, 'resume/not-found', 'Resume not found.');
    const persisted = snapshot.data();
    if (persisted.ownerId !== uid) throw httpError(403, 'permission-denied', 'Resume ownership mismatch.');
    validateResume({ ...resume, ownerId: uid });

    const config = getProviderConfig(provider, byokKey);
    if (config.mode === 'shared') await consumeSharedQuota(db, uid);

    const { sanitized, manager } = sanitizeResume({ ...resume, ownerId: uid });
    diagnosticsManager = manager;
    const sanitizedInstruction = sanitizeInstruction(instruction.trim(), manager);
    const timeoutMs = Number(process.env.AI_REQUEST_TIMEOUT_MS || 30000);
    const aiProvider = createProvider({ provider, apiKey: config.key, timeoutMs });
    providerRecord.model = provider === 'gemini'
      ? (process.env.GEMINI_MODEL || 'gemini-4-hydrogen')
      : (process.env.OPENROUTER_MODEL || 'openrouter/free');
    diagnosticsRecord.model = providerRecord.model;
    diagnosticsRecord.systemPrompt = systemPrompt;
    diagnosticsRecord.resumeContext = sanitized;
    diagnosticsRecord.userPrompt = sanitizedInstruction;

    let providerResult;
    try {
      providerResult = await aiProvider.generateEdit({
        systemPrompt,
        resume: sanitized,
        instruction: sanitizedInstruction,
      });
      diagnosticsRecord.finalProviderPayload = providerResult.providerDiagnostics?.payload || null;
      diagnosticsRecord.generationConfig = providerResult.providerDiagnostics?.generationConfig || null;
      diagnosticsRecord.responseStatus = providerResult.providerDiagnostics?.responseStatus || null;
    } catch (error) {
      diagnosticsRecord.finalProviderPayload = error.providerDiagnostics?.payload || null;
      diagnosticsRecord.generationConfig = error.providerDiagnostics?.generationConfig || null;
      diagnosticsRecord.responseStatus = error.providerDiagnostics?.responseStatus || null;
      if (error.code === 'INVALID_PROVIDER') throw error;
      throw error;
    }

    let patch;
    let updatedResume;
    try {
      patch = validatePatch(parseModelJson(providerResult.text));
      updatedResume = applyPatch({ ...resume, ownerId: uid }, patch, manager);
    } catch (firstError) {
      if (!['MALFORMED_AI_RESPONSE', 'INVALID_AI_OPERATION', 'UNKNOWN_PLACEHOLDER'].includes(firstError.code)) {
        throw firstError;
      }
      diagnosticsRecord.retryCount = 1;
      diagnosticsRecord.validationStatus = 'retrying';
      const retryResult = await aiProvider.generateEdit({
        systemPrompt: `${systemPrompt}\nYour previous response was rejected. Return only valid JSON with exactly one supported operation and no unknown placeholders.`,
        resume: sanitized,
        instruction: sanitizedInstruction,
      });
      providerResult = retryResult;
      diagnosticsRecord.finalProviderPayload = retryResult.providerDiagnostics?.payload || null;
      diagnosticsRecord.generationConfig = retryResult.providerDiagnostics?.generationConfig || null;
      diagnosticsRecord.responseStatus = retryResult.providerDiagnostics?.responseStatus || null;
      patch = validatePatch(parseModelJson(providerResult.text));
      updatedResume = applyPatch({ ...resume, ownerId: uid }, patch, manager);
    }

    manager.assertNoUnknownPlaceholders(providerResult.text);
    diagnosticsRecord.sanitizedModelResponse = sanitizeValue(providerResult.text, manager);
    diagnosticsRecord.validationStatus = 'passed';
    providerRecord.status = 'success';
    providerRecord.inputTokens = providerResult.usage?.inputTokens;
    providerRecord.outputTokens = providerResult.usage?.outputTokens;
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
    diagnosticsRecord.validationStatus = ['MALFORMED_AI_RESPONSE', 'INVALID_AI_OPERATION', 'UNKNOWN_PLACEHOLDER'].includes(error.code)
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
  }

  return result;
};

const testProvider = async ({ provider, byokKey }) => {
  const config = getProviderConfig(provider, byokKey);
  const aiProvider = createProvider({
    provider,
    apiKey: config.key,
    timeoutMs: Number(process.env.AI_REQUEST_TIMEOUT_MS || 30000),
  });
  await aiProvider.testConnection();
  return { provider, mode: config.mode };
};

module.exports = {
  editResume,
  getUsage,
  testProvider,
};
