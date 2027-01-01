'use strict';

const sanitizeValue = (value, manager) => {
  if (!manager?.mapping) return value;
  if (typeof value === 'string') {
    let output = value;
    const entries = [...manager.mapping.entries()].sort((a, b) => b[1].length - a[1].length);
    for (const [placeholder, original] of entries) {
      if (original && original.length >= 2) {
        output = output.split(original).join(placeholder);
      }
    }
    return output;
  }
  if (Array.isArray(value)) return value.map((entry) => sanitizeValue(entry, manager));
  if (value && typeof value === 'object') {
    const result = {};
    for (const [key, entry] of Object.entries(value)) {
      result[key] = sanitizeValue(entry, manager);
    }
    return result;
  }
  return value;
};

module.exports = { sanitizeValue };
