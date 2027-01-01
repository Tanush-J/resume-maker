'use strict';

const { createCustomRecognizer } = require('./custom');

const panRecognizer = createCustomRecognizer({
  name: 'indian-pan',
  category: 'PAN',
  pattern: /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g,
});

const aadhaarRecognizer = createCustomRecognizer({
  name: 'indian-aadhaar',
  category: 'AADHAAR',
  pattern: /\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b|\b1\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/g,
});

const passportRecognizer = createCustomRecognizer({
  name: 'indian-passport',
  category: 'PASSPORT',
  pattern: /\b[A-Z][0-9]{7}\b/g,
  validate: (_match, fullText, index) => {
    const windowStart = Math.max(0, index - 40);
    const windowEnd = Math.min(fullText.length, index + 48);
    const before = fullText.slice(windowStart, index);
    const after = fullText.slice(index, windowEnd);
    const clauseBefore = before.slice(Math.max(before.lastIndexOf(';'), before.lastIndexOf('.'), before.lastIndexOf('\n')) + 1);
    const sepAfter = after.search(/[;.\n]/);
    const clauseAfter = sepAfter === -1 ? after : after.slice(0, sepAfter);
    return /\b(?:passport|travel\s*doc(?:ument)?)\b/i.test(`${clauseBefore}${clauseAfter}`);
  },
});

module.exports = {
  aadhaarRecognizer,
  panRecognizer,
  passportRecognizer,
};
