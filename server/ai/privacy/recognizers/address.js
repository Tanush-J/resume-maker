'use strict';

const { createCustomRecognizer } = require('./custom');

// Contextual street/postal address recognizer.
// Limitation: Free-text city/state names without street markers or PIN codes are not masked
// unless present in structured header.location / item.location fields.
const addressRecognizer = createCustomRecognizer({
  name: 'address',
  category: 'ADDRESS',
  pattern: /\b\d{1,5}\s+[A-Za-z][A-Za-z0-9 .,'-]*(?:Road|Rd|Street|St|Lane|Ln|Nagar|Colony|Avenue|Ave|Block|Sector)(?:\s*,?\s*[1-9]\d{5})?\b/gi,
});

module.exports = { addressRecognizer };
