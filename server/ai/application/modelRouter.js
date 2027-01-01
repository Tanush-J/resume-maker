'use strict';

const normalizeProviderPolicy = ({ provider, byokKey, env = process.env }) => {
  if (!['gemini', 'openrouter'].includes(provider)) {
    const error = new Error('Unsupported AI provider.');
    error.statusCode = 422;
    error.code = 'INVALID_PROVIDER';
    throw error;
  }

  if (byokKey) {
    return {
      provider,
      mode: 'byok',
      allowFallback: false,
      reason: 'explicit-byo-key',
    };
  }

  const preferred = provider || env.AI_DEFAULT_PROVIDER || 'gemini';
  const allowed = ['gemini', 'openrouter'].includes(preferred) ? preferred : 'gemini';
  return {
    provider: allowed,
    mode: 'shared',
    allowFallback: false,
    reason: 'explicit-shared-provider',
  };
};

module.exports = { normalizeProviderPolicy };
