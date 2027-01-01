'use strict';

const { createCustomRecognizer } = require('./custom');

const normalizePhoneDigits = (raw) => String(raw || '').replace(/\D/g, '');

const isValidPhoneCandidate = (match) => {
  const digits = normalizePhoneDigits(match);
  if (digits.length < 10 || digits.length > 15) return false;
  // Reject year ranges or dotted version-like strings without country/area cues
  if (/^\d{4}[-.]\d{4}$/.test(match.trim())) return false;
  return true;
};

const phoneRecognizer = createCustomRecognizer({
  name: 'phone',
  category: 'PHONE',
  pattern: /(?:\+91[\s-]?)?[6-9]\d{9}\b|(?:\+\d{1,3}[\s.-])?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b|\+\d{1,3}[\s.-]?\d{8,12}\b/g,
  validate: isValidPhoneCandidate,
});

module.exports = { isValidPhoneCandidate, normalizePhoneDigits, phoneRecognizer };
