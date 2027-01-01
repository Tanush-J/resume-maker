'use strict';

const { sanitizeEvent } = require('./sanitizeEvent');

const isObservabilityEnabled = (env = process.env) =>
  String(env.AI_OBSERVABILITY_ENABLED || 'false').trim().toLowerCase() === 'true';

const createObservabilityClient = ({ env = process.env, fetchImpl = globalThis.fetch } = {}) => {
  const enabled = isObservabilityEnabled(env);

  return {
    async send(event) {
      if (!enabled) return { delivered: false, reason: 'disabled' };

      const publicKey = env.LANGFUSE_PUBLIC_KEY;
      const secretKey = env.LANGFUSE_SECRET_KEY;
      if (!publicKey || !secretKey) {
        return { delivered: false, reason: 'not-configured' };
      }

      const baseUrl = String(env.LANGFUSE_BASE_URL || 'https://cloud.langfuse.com').replace(/\/+$/, '');
      const timeoutMs = Math.min(
        Math.max(Number(env.AI_OBSERVABILITY_TIMEOUT_MS || 1500), 100),
        5000,
      );
      const sanitized = sanitizeEvent(event);
      if (Object.keys(sanitized).length === 0) {
        return { delivered: false, reason: 'empty' };
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(`${baseUrl}/api/public/ingestion`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Basic ${Buffer.from(`${publicKey}:${secretKey}`).toString('base64')}`,
          },
          body: JSON.stringify({
            batch: [{
              id: sanitized.requestId,
              timestamp: sanitized.timestamp || new Date().toISOString(),
              type: 'event',
              name: 'resume-ai-request',
              input: null,
              output: null,
              metadata: sanitized,
            }],
          }),
          signal: controller.signal,
        });
        if (!response.ok) return { delivered: false, reason: `http-${response.status}` };
        return { delivered: true };
      } catch (error) {
        return {
          delivered: false,
          reason: error?.name === 'AbortError' ? 'timeout' : 'network-error',
        };
      } finally {
        clearTimeout(timeout);
      }
    },
  };
};

module.exports = { createObservabilityClient, isObservabilityEnabled };
