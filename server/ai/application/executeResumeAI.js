'use strict';

const crypto = require('node:crypto');
const aiService = require('../service');

const createRequestMetadata = (env = process.env) => ({
  requestId: crypto.randomUUID(),
  environment: env.NODE_ENV || 'development',
});

const executeResumeAI = async (input, dependencies = {}) => {
  const service = dependencies.service || dependencies.legacyService || aiService;
  const env = dependencies.env || process.env;

  if (input.operation === 'usage') {
    return service.getUsage(input.db, input.userId);
  }

  if (input.operation === 'testProvider') {
    return service.testProvider({
      ...(input.userId !== undefined ? { uid: input.userId } : {}),
      provider: input.provider,
      byokKey: input.byokKey,
      ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
    });
  }

  if (input.operation === 'edit') {
    const sessionId = typeof input.sessionId === 'string' && input.sessionId.trim()
      ? input.sessionId.trim()
      : undefined;
    const requestMetadata = input.requestMetadata || {
      ...createRequestMetadata(env),
      ...(sessionId ? { sessionId } : {}),
    };
    return service.editResume({
      db: input.db,
      uid: input.userId,
      resumeId: input.resumeId,
      resume: input.resume,
      instruction: input.instruction,
      provider: input.provider,
      byokKey: input.byokKey,
      requestMetadata,
    });
  }

  const error = new Error('Unsupported Resume AI operation.');
  error.statusCode = 422;
  error.code = 'INVALID_AI_OPERATION';
  throw error;
};

module.exports = {
  createRequestMetadata,
  executeResumeAI,
};
