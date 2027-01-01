'use strict';

const { sanitizeValue } = require('./privacy');

const SECRET_KEYS = new Set([
  'authorization',
  'x-goog-api-key',
  'api-key',
  'apikey',
  'token',
  'secret',
]);

const getPromptLogLevel = () => {
  if (String(process.env.AI_PROMPT_LOGGING || '').toLowerCase() === 'false') return 'off';
  const configured = String(process.env.AI_PROMPT_LOG_LEVEL || '').toLowerCase();
  if (['off', 'metadata', 'full'].includes(configured)) {
    if (configured === 'off') return 'off';
  }
  if (String(process.env.AI_PROMPT_LOGGING || '').toLowerCase() === 'true') {
    return ['full', 'metadata'].includes(configured) ? configured : 'metadata';
  }
  return process.env.NODE_ENV === 'production' ? 'metadata' : 'full';
};

const sanitizeDiagnosticValue = (value, manager, depth = 0) => {
  if (depth > 20) throw new Error('Diagnostic payload nesting is too deep.');
  if (typeof value === 'string') {
    let sanitized = manager?.mapping ? sanitizeValue(value, manager) : value;
    const originals = manager?.mapping ? new Set(manager.mapping.values()) : new Set();
    for (const original of originals) {
      if (original && sanitized.includes(original)) {
        throw new Error('Unsanitized resume data was found in AI diagnostics.');
      }
    }
    return sanitized
      .replace(/[\w.+-]+@[\w.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
      .replace(/(?:\+[0-9]{1,3}[()\s.-]*)?[0-9][0-9\s().-]{6}[0-9]/g, '[REDACTED_PHONE]')
      .replace(/\b[A-Z]{5}[0-9]{4}[A-Z]\b/g, '[REDACTED_PAN]')
      .replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, '[REDACTED_AADHAAR]');
  }
  if (Array.isArray(value)) return value.map((entry) => sanitizeDiagnosticValue(entry, manager, depth + 1));
  if (value && typeof value === 'object') {
    const result = {};
    for (const [key, entry] of Object.entries(value)) {
      if (SECRET_KEYS.has(key.toLowerCase())) continue;
      result[key] = sanitizeDiagnosticValue(entry, manager, depth + 1);
    }
    return result;
  }
  return value;
};

const logAiDiagnostics = (record, manager) => {
  const level = getPromptLogLevel();
  if (level === 'off') return;

  try {
    const output = {
      event: 'AI_DIAGNOSTICS',
      requestId: record.requestId,
      provider: record.provider,
      model: record.model,
      timestamp: record.timestamp,
      durationMs: record.durationMs,
      retryCount: record.retryCount,
      responseStatus: record.responseStatus,
      validationStatus: record.validationStatus,
      error: record.error || null,
      promptLogging: level,
    };
    if (level === 'full') {
      output.sanitizedSystemPrompt = sanitizeDiagnosticValue(record.systemPrompt, manager);
      output.sanitizedUserPrompt = sanitizeDiagnosticValue(record.userPrompt, manager);
      output.sanitizedResumeContext = sanitizeDiagnosticValue(record.resumeContext, manager);
      output.finalProviderPayload = sanitizeDiagnosticValue(record.finalProviderPayload, manager);
      output.generationConfig = sanitizeDiagnosticValue(record.generationConfig, manager);
      if (record.sanitizedModelResponse) {
        output.sanitizedModelResponse = sanitizeDiagnosticValue(record.sanitizedModelResponse, manager);
      }
    }
    console.log('[AI_DIAGNOSTICS]', JSON.stringify(output));
  } catch (error) {
    console.error('[AI_DIAGNOSTICS] Diagnostic logging failed safely:', error.code || error.message);
  }
};

module.exports = { getPromptLogLevel, sanitizeDiagnosticValue, logAiDiagnostics };
