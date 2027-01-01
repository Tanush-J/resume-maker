'use strict';

const validateBoolean = (value, name) => {
  if (value === undefined || value === '') return true;
  if (!['true', 'false'].includes(String(value).trim().toLowerCase())) {
    const error = new Error(`${name} must be true or false.`);
    error.statusCode = 500;
    error.code = 'AI_INVALID_CONFIG';
    throw error;
  }
  return true;
};

const validateAiConfig = (env = process.env) => {
  for (const name of [
    'AI_PRIVACY_ENABLED',
    'AI_PRIVACY_FAIL_CLOSED',
    'AI_OBSERVABILITY_ENABLED',
    'AI_EVALUATION_ENABLED',
    'AI_JUDGE_ENABLED',
    'AI_PROVIDER_FALLBACK_ENABLED',
    'AI_RESUME_INTELLIGENCE_ENABLED',
  ]) validateBoolean(env[name], name);

  if (env.NODE_ENV === 'production') {
    if (String(env.AI_PRIVACY_ENABLED || '').trim().toLowerCase() !== 'true') {
      const error = new Error('AI_PRIVACY_ENABLED must be explicitly set to true in production.');
      error.statusCode = 500;
      error.code = 'AI_INVALID_CONFIG';
      throw error;
    }
    if (String(env.AI_PRIVACY_FAIL_CLOSED || 'true').trim().toLowerCase() === 'false') {
      const error = new Error('AI_PRIVACY_FAIL_CLOSED cannot be false in production.');
      error.statusCode = 500;
      error.code = 'AI_INVALID_CONFIG';
      throw error;
    }
  }

  const retryCount = Number(env.AI_MAX_RETRIES || 1);
  if (!Number.isInteger(retryCount) || retryCount < 0 || retryCount > 2) {
    const error = new Error('AI_MAX_RETRIES must be an integer from 0 to 2.');
    error.statusCode = 500;
    error.code = 'AI_INVALID_CONFIG';
    throw error;
  }

  for (const priceVar of ['AI_INPUT_COST_PER_MILLION_USD', 'AI_OUTPUT_COST_PER_MILLION_USD']) {
    const raw = env[priceVar];
    if (raw !== undefined && String(raw).trim() !== '') {
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed < 0) {
        const error = new Error(`${priceVar} must be a non-negative finite number.`);
        error.statusCode = 500;
        error.code = 'AI_INVALID_CONFIG';
        throw error;
      }
    }
  }
  return true;
};

module.exports = { validateAiConfig, validateBoolean };
