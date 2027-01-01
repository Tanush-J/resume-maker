'use strict';

const crypto = require('node:crypto');
const {
  propagateAttributes,
  startActiveObservation,
  startObservation,
} = require('@langfuse/tracing');
const { createObservabilityClient } = require('./client');
const { sanitizeEvent } = require('./sanitizeEvent');

const startTrace = ({ requestId, operation = 'edit', provider, model, env, client } = {}) => {
  const effectiveEnv = env || process.env;
  const observability = client || createObservabilityClient({ env: effectiveEnv });
  const trace = {
    requestId: requestId || crypto.randomUUID(),
    operation,
    provider: typeof provider === 'string' ? provider : null,
    model: typeof model === 'string' ? model : null,
    environment: effectiveEnv.NODE_ENV || 'development',
    promptId: 'resume-edit',
    promptVersion: 'v1',
    privacyDetectorVersion: 'node-v2',
    timestamp: new Date().toISOString(),
  };

  return {
    trace,
    addStage(stage, details = {}) {
      void observability.send({
        ...trace,
        stage,
        timestamp: new Date().toISOString(),
        ...details,
      }).catch(() => undefined);
    },
    complete(details = {}) {
      return observability.send({
        ...trace,
        status: details.status || 'success',
        timestamp: new Date().toISOString(),
        ...details,
      }).catch(() => undefined);
    },
  };
};

const toStringRecord = (obj = {}) => {
  const record = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null) continue;
    record[key] = typeof value === 'string' ? value : String(value);
  }
  return record;
};

const withResumeAiTrace = async ({
  name = 'resume-ai-edit',
  requestId,
  userId,
  sessionId,
  operation = 'edit',
  provider,
  mode,
  tags = [],
  metadata = {},
}, fn) => {
  const safeMetadata = sanitizeEvent({
    requestId,
    operation,
    provider,
    mode,
    ...metadata,
  });
  const normalizedUserId = typeof userId === 'string' && userId.trim()
    ? userId.trim().slice(0, 200)
    : undefined;
  const normalizedSessionId = typeof sessionId === 'string' && sessionId.trim()
    ? sessionId.trim().slice(0, 200)
    : undefined;

  return startActiveObservation(name, async (rootSpan) => {
    rootSpan.update({
      input: {
        operation,
        provider: provider || null,
        mode: mode || null,
      },
      metadata: safeMetadata,
    });

    return propagateAttributes(
      {
        traceName: name,
        ...(normalizedUserId ? { userId: normalizedUserId } : {}),
        ...(normalizedSessionId ? { sessionId: normalizedSessionId } : {}),
        metadata: toStringRecord(safeMetadata),
        tags: tags.filter(Boolean),
      },
      async () => fn(rootSpan),
    );
  });
};

const withObservedSpan = async (name, { asType = 'span', input, metadata } = {}, fn) => {
  return startActiveObservation(
    name,
    async (span) => {
      if (input !== undefined || metadata !== undefined) {
        span.update({
          ...(input !== undefined ? { input } : {}),
          ...(metadata !== undefined ? { metadata: sanitizeEvent(metadata) } : {}),
        });
      }
      try {
        return await fn(span);
      } catch (error) {
        span.update({
          level: 'ERROR',
          statusMessage: error?.code || error?.message || 'Span failed',
        });
        throw error;
      }
    },
    { asType },
  );
};

const startGenerationObservation = ({
  name = 'llm-edit-generation',
  model,
  modelParameters,
  input,
  metadata,
} = {}) => {
  return startObservation(
    name,
    {
      model: model || undefined,
      modelParameters,
      input,
      metadata: metadata ? sanitizeEvent(metadata) : undefined,
    },
    { asType: 'generation' },
  );
};

const buildUsageDetails = (usage) => {
  if (!usage || typeof usage !== 'object') return undefined;
  const details = {};
  if (typeof usage.inputTokens === 'number' && Number.isFinite(usage.inputTokens)) {
    details.input = usage.inputTokens;
  }
  if (typeof usage.outputTokens === 'number' && Number.isFinite(usage.outputTokens)) {
    details.output = usage.outputTokens;
  }
  return Object.keys(details).length > 0 ? details : undefined;
};

module.exports = {
  buildUsageDetails,
  startGenerationObservation,
  startTrace,
  withObservedSpan,
  withResumeAiTrace,
};
