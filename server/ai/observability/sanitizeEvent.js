'use strict';

const ALLOWED_FIELDS = new Set([
  'requestId',
  'operation',
  'environment',
  'provider',
  'model',
  'promptId',
  'promptVersion',
  'status',
  'errorCode',
  'retryCount',
  'tokenCount',
  'inputTokens',
  'outputTokens',
  'latencyMs',
  'cost',
  'durationMs',
  'privacyDetectorVersion',
  'maskedEntityCount',
  'validationStatus',
  'stage',
  'timestamp',
  'responseStatus',
  'mode',
]);

const FORBIDDEN_FIELDS = new Set([
  'uid',
  'firebaseUid',
  'userId',
  'authorization',
  'apiKey',
  'secret',
  'prompt',
  'completion',
  'rawResume',
  'resume',
  'instruction',
  'placeholderMap',
  'mapping',
  'payload',
  'providerPayload',
]);

const sanitizeEvent = (event) => {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return {};
  const output = {};
  for (const [key, value] of Object.entries(event)) {
    if (FORBIDDEN_FIELDS.has(key) || !ALLOWED_FIELDS.has(key)) continue;
    if (
      typeof value === 'string'
      || typeof value === 'number'
      || typeof value === 'boolean'
      || value === null
    ) {
      output[key] = value;
    }
  }
  return output;
};

const containsForbiddenTelemetryData = (event) => {
  if (!event || typeof event !== 'object') return false;
  for (const [key, value] of Object.entries(event)) {
    if (FORBIDDEN_FIELDS.has(key) || !ALLOWED_FIELDS.has(key)) return true;
    if (typeof value === 'object' && value !== null) {
      if (containsForbiddenTelemetryData(value)) return true;
    }
  }
  return false;
};

module.exports = { ALLOWED_FIELDS, FORBIDDEN_FIELDS, sanitizeEvent, containsForbiddenTelemetryData };
