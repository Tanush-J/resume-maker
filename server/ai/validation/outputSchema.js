'use strict';

const parseModelJson = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    const match = String(text || '').match(/\{[\s\S]*\}/);
    if (!match) {
      const error = new Error('The AI provider returned invalid JSON.');
      error.statusCode = 422;
      error.code = 'MALFORMED_AI_RESPONSE';
      throw error;
    }
    try {
      return JSON.parse(match[0]);
    } catch {
      const error = new Error('The AI provider returned invalid JSON.');
      error.statusCode = 422;
      error.code = 'MALFORMED_AI_RESPONSE';
      throw error;
    }
  }
};

module.exports = { parseModelJson };
