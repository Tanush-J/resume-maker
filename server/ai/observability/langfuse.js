'use strict';

const { NodeSDK } = require('@opentelemetry/sdk-node');
const { LangfuseSpanProcessor } = require('@langfuse/otel');
const { isObservabilityEnabled } = require('./client');
const { FORBIDDEN_FIELDS } = require('./sanitizeEvent');

let sdkInstance = null;
let spanProcessorInstance = null;

const SENSITIVE_KEY_PATTERN = /(uid|user_?id|api_?key|secret|(?:access|auth|bearer|id|refresh|firebase)_?token|authorization|password|resume|instruction|prompt|completion|placeholder|mapping|payload)/i;

const redactSensitiveTelemetry = (data, seen = new WeakSet()) => {
  if (data === null || data === undefined) return data;
  if (typeof data !== 'object') return data;
  if (seen.has(data)) return '[Circular]';
  seen.add(data);

  if (Array.isArray(data)) {
    return data.map((item) => redactSensitiveTelemetry(item, seen));
  }

  const sanitized = {};
  for (const [key, value] of Object.entries(data)) {
    if (FORBIDDEN_FIELDS.has(key) || SENSITIVE_KEY_PATTERN.test(key)) {
      continue;
    }
    sanitized[key] = redactSensitiveTelemetry(value, seen);
  }
  return sanitized;
};

const hasLangfuseCredentials = (env = process.env) =>
  Boolean(String(env.LANGFUSE_PUBLIC_KEY || '').trim())
  && Boolean(String(env.LANGFUSE_SECRET_KEY || '').trim());

const initLangfuse = ({ env = process.env } = {}) => {
  if (sdkInstance) {
    return { enabled: true, processor: spanProcessorInstance, sdk: sdkInstance };
  }
  if (!isObservabilityEnabled(env) || !hasLangfuseCredentials(env)) {
    return { enabled: false, processor: null, sdk: null };
  }

  try {
    const baseUrl = String(env.LANGFUSE_BASE_URL || 'https://cloud.langfuse.com').replace(/\/+$/, '');
    spanProcessorInstance = new LangfuseSpanProcessor({
      publicKey: String(env.LANGFUSE_PUBLIC_KEY).trim(),
      secretKey: String(env.LANGFUSE_SECRET_KEY).trim(),
      baseUrl,
      environment: env.LANGFUSE_TRACING_ENVIRONMENT || env.NODE_ENV || 'development',
      mask: ({ data }) => redactSensitiveTelemetry(data),
    });

    sdkInstance = new NodeSDK({
      spanProcessors: [spanProcessorInstance],
    });
    sdkInstance.start();

    return { enabled: true, processor: spanProcessorInstance, sdk: sdkInstance };
  } catch (error) {
    console.warn('Langfuse observability initialization failed:', error?.message || error);
    sdkInstance = null;
    spanProcessorInstance = null;
    return { enabled: false, processor: null, sdk: null };
  }
};

const isLangfuseActive = () => Boolean(sdkInstance && spanProcessorInstance);

const forceFlushLangfuse = async () => {
  if (!spanProcessorInstance) return;
  await spanProcessorInstance.forceFlush();
};

const shutdownLangfuse = async () => {
  const sdk = sdkInstance;
  sdkInstance = null;
  spanProcessorInstance = null;
  if (!sdk) return;
  await sdk.shutdown();
};

module.exports = {
  forceFlushLangfuse,
  hasLangfuseCredentials,
  initLangfuse,
  isLangfuseActive,
  redactSensitiveTelemetry,
  shutdownLangfuse,
};
