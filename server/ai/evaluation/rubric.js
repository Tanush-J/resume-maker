'use strict';

const JUDGE_RUBRIC = Object.freeze({
  criteria: [
    'instruction_adherence',
    'clarity',
    'concision',
    'professional_tone',
    'relevance',
    'factual_support',
  ],
  outputShape: {
    pass: 'boolean',
    scores: {
      instruction_adherence: '0-1',
      clarity: '0-1',
      concision: '0-1',
      professional_tone: '0-1',
      relevance: '0-1',
      factual_support: '0-1',
    },
    rationale: 'short string',
  },
});

module.exports = { JUDGE_RUBRIC };
