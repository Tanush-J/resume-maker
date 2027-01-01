'use strict';

const normalizeEditRequest = ({ resumeId, resume, instruction, provider, byokKey, requestMetadata }) => {
  if (typeof resumeId !== 'string' || !resumeId.trim()) {
    const error = new Error('A resume ID is required.');
    error.statusCode = 422;
    error.code = 'INVALID_RESUME_ID';
    throw error;
  }
  if (!resume || typeof resume !== 'object' || Array.isArray(resume)) {
    const error = new Error('A current resume draft is required.');
    error.statusCode = 422;
    error.code = 'INVALID_RESUME';
    throw error;
  }
  if (typeof instruction !== 'string' || !instruction.trim()) {
    const error = new Error('An editing instruction is required.');
    error.statusCode = 422;
    error.code = 'INVALID_INSTRUCTION';
    throw error;
  }
  if (instruction.trim().length > 1500) {
    const error = new Error('The editing instruction exceeds 1500 characters.');
    error.statusCode = 422;
    error.code = 'INVALID_INSTRUCTION';
    throw error;
  }

  return {
    resumeId: resumeId.trim(),
    resume,
    instruction: instruction.trim(),
    provider: ['gemini', 'openrouter'].includes(provider) ? provider : 'gemini',
    byokKey: typeof byokKey === 'string' ? byokKey.trim() || undefined : undefined,
    requestMetadata: requestMetadata || null,
  };
};

module.exports = { normalizeEditRequest };
