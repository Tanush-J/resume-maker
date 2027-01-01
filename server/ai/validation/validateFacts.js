'use strict';

const extractFacts = (text) => {
  if (typeof text !== 'string') return [];
  const facts = new Set();
  for (const match of text.match(/\b(?:19|20)\d{2}\b/g) || []) facts.add(match);
  for (const match of text.match(/\b\d+(?:\.\d+)?%/g) || []) facts.add(match);
  for (const match of text.match(/(?:[$]|\bRs\.?\s*)\d+(?:[\d,.]*)(?:[kKmMbB])?\b/g) || []) facts.add(match);
  for (const match of text.match(/\b\d+(?:x|X)\b/g) || []) facts.add(match);
  return [...facts];
};

const collectSourceFacts = (resume) => {
  const source = JSON.stringify(resume?.content || resume || {});
  return new Set([
    ...extractFacts(source),
  ]);
};

const validateFacts = ({ sourceResume, instruction, patch }) => {
  const sourceFacts = collectSourceFacts(sourceResume);
  for (const fact of extractFacts(instruction)) sourceFacts.add(fact);

  const changedValue =
    patch.change.text
    ?? patch.change.description
    ?? patch.change.tags
    ?? '';
  const unsupported = extractFacts(
    Array.isArray(changedValue) ? changedValue.join(' ') : String(changedValue),
  ).filter((fact) => !sourceFacts.has(fact));

  if (unsupported.length > 0) {
    const error = new Error('The AI edit introduced unsupported factual claims.');
    error.statusCode = 422;
    error.code = 'AI_UNSUPPORTED_FACT';
    error.unsupportedFacts = unsupported;
    throw error;
  }
  return { pass: true, unsupportedFacts: [] };
};

module.exports = { extractFacts, validateFacts };
