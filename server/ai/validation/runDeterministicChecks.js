'use strict';

const { validatePatch } = require('../schema');
const { validateProtectedFields } = require('./protectedFields');
const { validateFacts } = require('./validateFacts');
const { runWritingRules } = require('./writingRules');

const runDeterministicChecks = ({ sourceResume, instruction, rawPatch, updatedResume, changeContext }) => {
  const patch = validatePatch(rawPatch);
  validateProtectedFields(sourceResume, updatedResume, patch.change);
  validateFacts({ sourceResume, instruction, patch });

  const changedValue =
    patch.change.text
    ?? patch.change.description
    ?? patch.change.tags
    ?? '';
  const writing = String(changeContext?.env?.AI_RESUME_INTELLIGENCE_ENABLED
    || process.env.AI_RESUME_INTELLIGENCE_ENABLED
    || 'false').toLowerCase() === 'true'
    ? runWritingRules(changedValue)
    : { pass: true, violations: [] };
  if (!writing.pass) {
    const error = new Error('The AI edit failed deterministic writing checks.');
    error.statusCode = 422;
    error.code = 'AI_WRITING_RULE_FAILED';
    error.violations = writing.violations;
    throw error;
  }

  return {
    pass: true,
    patch,
    writing,
    changeContext: changeContext || null,
  };
};

module.exports = { runDeterministicChecks };
