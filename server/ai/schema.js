'use strict';

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.statusCode = status;
  err.code = code;
  return err;
};

const isPlainObject = (value) => value && typeof value === 'object' && !Array.isArray(value);

const assertString = (value, field, maxLength) => {
  if (typeof value !== 'string') {
    throw httpError(422, 'INVALID_AI_OPERATION', `${field} must be a string.`);
  }
  if (value.length > maxLength) {
    throw httpError(422, 'INVALID_AI_OPERATION', `${field} exceeds ${maxLength} characters.`);
  }
};

const validatePatch = (rawPatch) => {
  if (!isPlainObject(rawPatch)) {
    throw httpError(422, 'INVALID_AI_OPERATION', 'AI output must be an object.');
  }
  if (Object.keys(rawPatch).some((key) => key !== 'explanation' && key !== 'changes')) {
    throw httpError(422, 'INVALID_AI_OPERATION', 'AI output contains unexpected keys.');
  }
  if (typeof rawPatch.explanation !== 'string' || rawPatch.explanation.length > 500) {
    throw httpError(422, 'INVALID_AI_OPERATION', 'The explanation is missing or too long.');
  }
  if (!Array.isArray(rawPatch.changes) || rawPatch.changes.length !== 1) {
    throw httpError(422, 'INVALID_AI_OPERATION', 'The AI output must contain exactly one change.');
  }

  const change = rawPatch.changes[0];
  if (!isPlainObject(change)) {
    throw httpError(422, 'INVALID_AI_OPERATION', 'The change must be an object.');
  }
  if (typeof change.operation !== 'string') {
    throw httpError(422, 'INVALID_AI_OPERATION', 'The operation is required.');
  }

  switch (change.operation) {
    case 'update_summary':
      if (Object.keys(change).some((key) => !['operation', 'itemId', 'text'].includes(key))) throw httpError(422, 'INVALID_AI_OPERATION', 'summary change contains unexpected keys.');
      if (typeof change.itemId !== 'string') throw httpError(422, 'INVALID_AI_OPERATION', 'summary itemId is required.');
      assertString(change.text, 'summary text', 3000);
      break;
    case 'update_experience_description':
      if (Object.keys(change).some((key) => !['operation', 'itemId', 'description'].includes(key))) throw httpError(422, 'INVALID_AI_OPERATION', 'experience change contains unexpected keys.');
      if (typeof change.itemId !== 'string') throw httpError(422, 'INVALID_AI_OPERATION', 'experience itemId is required.');
      if (!Array.isArray(change.description) || change.description.length > 20) {
        throw httpError(422, 'INVALID_AI_OPERATION', 'experience description must be an array of at most 20 bullets.');
      }
      change.description.forEach((bullet, index) => assertString(bullet, `experience description[${index}]`, 1000));
      break;
    case 'update_project_description':
      if (Object.keys(change).some((key) => !['operation', 'itemId', 'description'].includes(key))) throw httpError(422, 'INVALID_AI_OPERATION', 'project change contains unexpected keys.');
      if (typeof change.itemId !== 'string') throw httpError(422, 'INVALID_AI_OPERATION', 'project itemId is required.');
      if (!Array.isArray(change.description) || change.description.length > 20) {
        throw httpError(422, 'INVALID_AI_OPERATION', 'project description must be an array of at most 20 bullets.');
      }
      change.description.forEach((bullet, index) => assertString(bullet, `project description[${index}]`, 1000));
      break;
    case 'update_skills':
      if (Object.keys(change).some((key) => !['operation', 'tags'].includes(key))) throw httpError(422, 'INVALID_AI_OPERATION', 'skills change contains unexpected keys.');
      if (!Array.isArray(change.tags) || change.tags.length > 50) {
        throw httpError(422, 'INVALID_AI_OPERATION', 'skills tags must be an array of at most 50 items.');
      }
      change.tags.forEach((tag, index) => assertString(tag, `skill tag[${index}]`, 100));
      break;
    case 'update_achievement_description':
      if (Object.keys(change).some((key) => !['operation', 'itemId', 'description'].includes(key))) throw httpError(422, 'INVALID_AI_OPERATION', 'achievement change contains unexpected keys.');
      if (typeof change.itemId !== 'string') throw httpError(422, 'INVALID_AI_OPERATION', 'achievement itemId is required.');
      assertString(change.description, 'achievement description', 2000);
      break;
    default:
      throw httpError(422, 'INVALID_AI_OPERATION', `Unsupported AI operation: ${change.operation}.`);
  }

  return { explanation: rawPatch.explanation, change };
};

module.exports = { validatePatch };
