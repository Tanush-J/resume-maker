'use strict';

const { emailRecognizer } = require('./recognizers/email');
const { phoneRecognizer } = require('./recognizers/phone');
const { panRecognizer, aadhaarRecognizer, passportRecognizer } = require('./recognizers/indianIdentifiers');
const { addressRecognizer } = require('./recognizers/address');

const LEAKAGE_RECOGNIZERS = Object.freeze([
  emailRecognizer,
  phoneRecognizer,
  panRecognizer,
  aadhaarRecognizer,
  passportRecognizer,
  addressRecognizer,
]);

const KNOWN_CATEGORY_PREFIXES = '(?:NAME|PERSON|EMAIL|PHONE|LOCATION|ADDRESS|PAN|AADHAAR|PASSPORT|URL|CUSTOM)';
const MALFORMED_PLACEHOLDER_PATTERNS = [
  new RegExp(`\\[\\[${KNOWN_CATEGORY_PREFIXES}_[0-9]+\\]\\]`),
  new RegExp(`\\[${KNOWN_CATEGORY_PREFIXES}_[0-9]+_[0-9]+\\]`),
  new RegExp(`\\[${KNOWN_CATEGORY_PREFIXES}_(?:\\]|$)`),
  new RegExp(`\\[${KNOWN_CATEGORY_PREFIXES}_[0-9]+(?![0-9\\]])`),
  new RegExp(`(^|[^\\[])${KNOWN_CATEGORY_PREFIXES}_[0-9]+\\]`),
  new RegExp(`\\[(?:${KNOWN_CATEGORY_PREFIXES.toLowerCase()})_[0-9]+\\]`),
];

const scanStrings = (value, visitor) => {
  if (typeof value === 'string') {
    visitor(value);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry) => scanStrings(entry, visitor));
    return;
  }
  if (value && typeof value === 'object') {
    Object.values(value).forEach((entry) => scanStrings(entry, visitor));
  }
};

const assertNoMalformedPlaceholders = (value) => {
  scanStrings(value, (text) => {
    for (const pattern of MALFORMED_PLACEHOLDER_PATTERNS) {
      if (pattern.test(text)) {
        const err = new Error('The AI output contains a malformed or corrupted placeholder.');
        err.statusCode = 422;
        err.code = 'MALFORMED_PLACEHOLDER';
        throw err;
      }
    }
  });
};

const assertNoPreHydrationLeak = (value, mapping, { recognizers = LEAKAGE_RECOGNIZERS } = {}) => {
  const originals = [...mapping.values()].filter((v) => typeof v === 'string' && v.trim().length > 0);
  scanStrings(value, (text) => {
    for (const original of originals) {
      if (original.length >= 4 && text.includes(original)) {
        const err = new Error('The AI output exposed original sensitive information.');
        err.statusCode = 422;
        err.code = 'AI_OUTPUT_PII_LEAK';
        err.leakType = 'original_pii_exposed';
        throw err;
      }
    }
    for (const recognizer of recognizers) {
      for (const detection of recognizer.detect(text)) {
        const matched = detection.text;
        const isOriginal = originals.some((original) => original === matched || original.includes(matched));
        const err = new Error(
          isOriginal
            ? 'The AI output exposed original sensitive information.'
            : 'The AI output leaked a newly generated sensitive identifier.',
        );
        err.statusCode = 422;
        err.code = 'AI_OUTPUT_PII_LEAK';
        err.leakType = isOriginal ? 'original_pii_exposed' : 'fabricated_pii';
        throw err;
      }
    }
  });
};

const assertNoSensitiveLeak = (value, mapping, { recognizers = LEAKAGE_RECOGNIZERS } = {}) => {
  const knownOriginals = [...mapping.values()];
  scanStrings(value, (entry) => {
    for (const recognizer of recognizers) {
      for (const detection of recognizer.detect(entry)) {
        const matched = detection.text;
        if (!knownOriginals.some((original) => original === matched || original.includes(matched))) {
          const err = new Error('The AI output leaked a sensitive identifier.');
          err.statusCode = 422;
          err.code = 'AI_OUTPUT_PII_LEAK';
          err.leakType = 'fabricated_pii';
          throw err;
        }
      }
    }
  });
};

module.exports = {
  LEAKAGE_RECOGNIZERS,
  assertNoMalformedPlaceholders,
  assertNoPreHydrationLeak,
  assertNoSensitiveLeak,
};
