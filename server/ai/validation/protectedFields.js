'use strict';

const clone = (value) => JSON.parse(JSON.stringify(value));

const validateProtectedFields = (source, updated, change) => {
  const original = clone(source);
  const candidate = clone(updated);
  if (!candidate.content || !original.content) return;

  const findItem = (sections, sectionId, itemId) =>
    sections.find((section) => section.id === sectionId)?.items
      ?.find((item) => item.id === itemId);

  if (change.operation === 'update_summary') {
    const item = findItem(candidate.content.sections, 'summary', change.itemId);
    const originalItem = findItem(original.content.sections, 'summary', change.itemId);
    if (item && originalItem) item.text = originalItem.text;
  } else if (change.operation === 'update_experience_description') {
    const item = findItem(candidate.content.sections, 'experience', change.itemId);
    const originalItem = findItem(original.content.sections, 'experience', change.itemId);
    if (item && originalItem) item.description = originalItem.description;
  } else if (change.operation === 'update_project_description') {
    const item = findItem(candidate.content.sections, 'projects', change.itemId);
    const originalItem = findItem(original.content.sections, 'projects', change.itemId);
    if (item && originalItem) item.description = originalItem.description;
  } else if (change.operation === 'update_skills') {
    const item = candidate.content.sections.find((section) => section.id === 'skills')?.items?.[0];
    const originalItem = original.content.sections.find((section) => section.id === 'skills')?.items?.[0];
    if (item && originalItem) item.tags = originalItem.tags;
  } else if (change.operation === 'update_achievement_description') {
    const item = findItem(candidate.content.sections, 'achievements', change.itemId);
    const originalItem = findItem(original.content.sections, 'achievements', change.itemId);
    if (item && originalItem) item.description = originalItem.description;
  }

  if (JSON.stringify(original) !== JSON.stringify(candidate)) {
    const error = new Error('The AI edit changed protected resume fields.');
    error.statusCode = 422;
    error.code = 'AI_PROTECTED_FIELDS_CHANGED';
    throw error;
  }
};

module.exports = { validateProtectedFields };
