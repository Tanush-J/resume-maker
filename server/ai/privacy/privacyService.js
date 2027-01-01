'use strict';

const { DEFAULT_ENTITY_POLICY, createEntityPolicy } = require('./entityPolicies');
const { PlaceholderManager } = require('./placeholderStore');
const {
  detectAndMaskResume,
  detectAndMaskText,
  registerAllReservedTokens,
} = require('./detectPII');
const { DEFAULT_RECOGNIZERS } = require('./recognizers');
const { sanitizeValue } = require('./mask');

const DETECTOR_VERSION = 'node-v2';

const privacyError = (error, message = 'Local privacy processing failed.') => {
  const err = new Error(message);
  err.statusCode = 422;
  err.code = 'AI_PRIVACY_FAILED';
  err.cause = error;
  return err;
};

const assertPrivacyAllowed = (env = process.env) => {
  const isProd = env.NODE_ENV === 'production';
  const rawEnabled = env.AI_PRIVACY_ENABLED;
  const rawFailClosed = env.AI_PRIVACY_FAIL_CLOSED;

  if (isProd) {
    if (rawEnabled === undefined || String(rawEnabled).trim() === '') {
      const err = new Error('AI_PRIVACY_ENABLED must be explicitly set to true in production.');
      err.statusCode = 500;
      err.code = 'AI_PRIVACY_REQUIRED';
      throw err;
    }
    if (String(rawEnabled).trim().toLowerCase() !== 'true') {
      const err = new Error('AI_PRIVACY_ENABLED cannot be disabled in production.');
      err.statusCode = 500;
      err.code = 'AI_PRIVACY_REQUIRED';
      throw err;
    }
    if (String(rawFailClosed || 'true').trim().toLowerCase() === 'false') {
      const err = new Error('AI_PRIVACY_FAIL_CLOSED cannot be disabled in production.');
      err.statusCode = 500;
      err.code = 'AI_PRIVACY_REQUIRED';
      throw err;
    }
    return true;
  }

  return String(rawEnabled ?? 'true').trim().toLowerCase() !== 'false';
};

const resolveRecognizers = (customRecognizers) => (
  customRecognizers ? [...DEFAULT_RECOGNIZERS, ...customRecognizers] : DEFAULT_RECOGNIZERS
);

const sanitizeResume = (resume, options = {}) => {
  const env = options.env || process.env;
  if (!assertPrivacyAllowed(env)) {
    const disabledManager = new PlaceholderManager();
    disabledManager.active = false;
    return { sanitized: resume, manager: disabledManager };
  }

  const policy = options.policy ? createEntityPolicy(options.policy) : DEFAULT_ENTITY_POLICY;
  const recognizers = resolveRecognizers(options.customRecognizers);

  const manager = new PlaceholderManager({ policy });
  try {
    detectAndMaskResume(resume, manager, recognizers);
    return { sanitized: sanitizeValue(resume, manager), manager };
  } catch (error) {
    manager.destroy();
    if (env.NODE_ENV !== 'production' && String(env.AI_PRIVACY_FAIL_CLOSED || 'true').toLowerCase() === 'false') {
      throw error;
    }
    throw privacyError(error);
  }
};

const sanitizeInstruction = (instruction, manager, options = {}) => {
  if (typeof instruction !== 'string' || !instruction) return '';
  if (!manager || !manager.active) return instruction;
  const recognizers = resolveRecognizers(options.customRecognizers);
  manager.registerReservedText(instruction);
  detectAndMaskText(instruction, manager, recognizers);
  return sanitizeValue(instruction, manager);
};

const privacyService = {
  detectorVersion: DETECTOR_VERSION,

  async sanitize({ resume, instruction = '', env = process.env, policy, customRecognizers } = {}) {
    const startedAt = Date.now();
    if (!assertPrivacyAllowed(env)) {
      const disabledManager = new PlaceholderManager();
      disabledManager.active = false;
      return {
        sanitized: resume,
        sanitizedInstruction: typeof instruction === 'string' ? instruction : '',
        manager: disabledManager,
        metadata: {
          detectorVersion: DETECTOR_VERSION,
          durationMs: Date.now() - startedAt,
          entityCounts: disabledManager.entityCounts(),
          status: 'disabled',
        },
      };
    }

    const effectivePolicy = policy ? createEntityPolicy(policy) : DEFAULT_ENTITY_POLICY;
    const recognizers = resolveRecognizers(customRecognizers);
    const manager = new PlaceholderManager({ policy: effectivePolicy });

    try {
      // Reserve all placeholder-like tokens across BOTH resume and instruction before allocating any new ones.
      registerAllReservedTokens(resume, manager);
      if (typeof instruction === 'string' && instruction.length > 0) {
        manager.registerReservedText(instruction);
      }

      detectAndMaskResume(resume, manager, recognizers);
      if (typeof instruction === 'string' && instruction.length > 0) {
        detectAndMaskText(instruction, manager, recognizers);
      }

      const sanitized = sanitizeValue(resume, manager);
      const sanitizedInstruction = typeof instruction === 'string' && instruction.length > 0
        ? sanitizeValue(instruction, manager)
        : '';

      return {
        sanitized,
        sanitizedInstruction,
        manager,
        metadata: {
          detectorVersion: DETECTOR_VERSION,
          durationMs: Date.now() - startedAt,
          entityCounts: manager.entityCounts(),
          status: 'masked',
        },
      };
    } catch (error) {
      manager.destroy();
      if (env.NODE_ENV !== 'production' && String(env.AI_PRIVACY_FAIL_CLOSED || 'true').toLowerCase() === 'false') {
        throw error;
      }
      throw privacyError(error);
    }
  },
};

module.exports = {
  DETECTOR_VERSION,
  assertPrivacyAllowed,
  privacyError,
  privacyService,
  sanitizeInstruction,
  sanitizeResume,
};
