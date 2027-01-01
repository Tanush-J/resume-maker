'use strict';

const PLACEHOLDER_REGEX = /\[[A-Z][A-Z0-9]*(?:_[0-9]+)\]/g;

const hydrateValue = (value, mapping) => {
  if (typeof value !== 'string' || !mapping || mapping.size === 0) return value;
  return value.replace(PLACEHOLDER_REGEX, (token) => (
    mapping.has(token) ? mapping.get(token) : token
  ));
};

const assertNoUnknownPlaceholders = (value, mapping, reservedTokens = new Set()) => {
  if (Array.isArray(value)) {
    value.forEach((item) => assertNoUnknownPlaceholders(item, mapping, reservedTokens));
    return;
  }
  if (value && typeof value === 'object') {
    Object.values(value).forEach((item) => assertNoUnknownPlaceholders(item, mapping, reservedTokens));
    return;
  }
  if (typeof value !== 'string') return;
  for (const placeholder of value.match(PLACEHOLDER_REGEX) || []) {
    if (!mapping.has(placeholder) && !reservedTokens.has(placeholder)) {
      const err = new Error('The model returned an unknown placeholder.');
      err.statusCode = 422;
      err.code = 'UNKNOWN_PLACEHOLDER';
      throw err;
    }
  }
};

module.exports = {
  PLACEHOLDER_REGEX,
  assertNoUnknownPlaceholders,
  hydrateValue,
};
