'use strict';

const DEFAULT_ENTITY_POLICY = Object.freeze({
  NAME: 'mask',
  PERSON: 'mask',
  EMAIL: 'mask',
  PHONE: 'mask',
  LOCATION: 'mask',
  ADDRESS: 'mask',
  PAN: 'mask',
  AADHAAR: 'mask',
  PASSPORT: 'mask',
  URL: 'mask',
  CUSTOM: 'mask',
  COMPANY: 'preserve',
  INSTITUTION: 'preserve',
  EDUCATION: 'preserve',
  TITLE: 'preserve',
  SKILL: 'preserve',
  DATE: 'preserve',
  METRIC: 'preserve',
  TEXT: 'preserve',
});

const createEntityPolicy = (overrides = {}) => Object.freeze({
  ...DEFAULT_ENTITY_POLICY,
  ...overrides,
});

const shouldMaskCategory = (category, policy = DEFAULT_ENTITY_POLICY) =>
  policy[category] === 'mask';

module.exports = {
  DEFAULT_ENTITY_POLICY,
  ENTITY_POLICY: DEFAULT_ENTITY_POLICY,
  createEntityPolicy,
  shouldMaskCategory,
};
