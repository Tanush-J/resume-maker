'use strict';

const { ENTITY_POLICY, DEFAULT_ENTITY_POLICY, createEntityPolicy } = require('./entityPolicies');
const { PlaceholderManager } = require('./placeholderStore');
const { resolveOverlappingDetections } = require('./resolveOverlaps');
const { sanitizeValue } = require('./mask');
const { hydrateValue, assertNoUnknownPlaceholders } = require('./hydrate');
const {
  assertNoMalformedPlaceholders,
  assertNoPreHydrationLeak,
  assertNoSensitiveLeak,
} = require('./leakageScan');
const { detectTextPII, detectAndMaskResume } = require('./detectPII');
const { createCustomRecognizer } = require('./recognizers/custom');
const {
  DETECTOR_VERSION,
  privacyService,
  sanitizeResume,
  sanitizeInstruction,
} = require('./privacyService');

module.exports = {
  DETECTOR_VERSION,
  DEFAULT_ENTITY_POLICY,
  ENTITY_POLICY,
  PlaceholderManager,
  assertNoMalformedPlaceholders,
  assertNoPreHydrationLeak,
  assertNoSensitiveLeak,
  assertNoUnknownPlaceholders,
  createCustomRecognizer,
  createEntityPolicy,
  detectAndMaskResume,
  detectTextPII,
  hydrateValue,
  privacyService,
  resolveOverlappingDetections,
  sanitizeInstruction,
  sanitizeResume,
  sanitizeValue,
};
