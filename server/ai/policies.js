'use strict';

const clampRetryCount = (value) => {
  const count = Number(value);
  return Number.isFinite(count) && count >= 0 ? Math.min(Math.floor(count), 2) : 0;
};

const resolveRetryPolicy = (env = process.env) => ({
  maxRetries: clampRetryCount(env.AI_MAX_RETRIES || 1),
  retryTransientOnly: true,
  allowProviderFallback: false,
});

const isTransientProviderError = (error) =>
  error?.code === 'AI_PROVIDER_TIMEOUT'
  || error?.code === 'AI_PROVIDER_RATE_LIMIT'
  || error?.statusCode === 429
  || error?.statusCode === 502
  || error?.statusCode === 503
  || error?.statusCode === 504;

module.exports = {
  clampRetryCount,
  isTransientProviderError,
  resolveRetryPolicy,
};
