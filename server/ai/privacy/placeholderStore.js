'use strict';

const { DEFAULT_ENTITY_POLICY, shouldMaskCategory } = require('./entityPolicies');
const { hydrateValue, assertNoUnknownPlaceholders } = require('./hydrate');
const {
  assertNoMalformedPlaceholders,
  assertNoPreHydrationLeak,
  assertNoSensitiveLeak,
} = require('./leakageScan');

class PlaceholderManager {
  constructor({ policy = DEFAULT_ENTITY_POLICY, reservedText = '' } = {}) {
    this.mapping = new Map();
    this.counts = {};
    this.active = true;
    this.policy = policy;
    this.reservedTokens = new Set(
      typeof reservedText === 'string'
        ? (reservedText.match(/\[[A-Z][A-Z0-9]*_[0-9]+\]/g) || [])
        : [],
    );
  }

  registerReservedText(text) {
    if (typeof text !== 'string') return;
    for (const token of text.match(/\[[A-Z][A-Z0-9]*_[0-9]+\]/g) || []) {
      this.reservedTokens.add(token);
    }
  }

  mask(value, category) {
    if (typeof value !== 'string' || !value.trim()) return value;
    if (!shouldMaskCategory(category, this.policy)) return value;

    const existing = [...this.mapping.entries()].find(([, original]) => original === value);
    if (existing) return existing[0];

    this.counts[category] = (this.counts[category] || 0) + 1;
    let placeholder = `[${category}_${this.counts[category]}]`;
    while (this.mapping.has(placeholder) || this.reservedTokens.has(placeholder)) {
      this.counts[category] += 1;
      placeholder = `[${category}_${this.counts[category]}]`;
    }
    this.mapping.set(placeholder, value);
    return placeholder;
  }

  hydrate(value) {
    return hydrateValue(value, this.mapping);
  }

  assertNoUnknownPlaceholders(value) {
    if (!this.active) return;
    assertNoUnknownPlaceholders(value, this.mapping, this.reservedTokens);
  }

  isIssuedPlaceholder(token) {
    return this.mapping.has(token);
  }

  isReservedLiteral(token) {
    return this.reservedTokens.has(token) && !this.mapping.has(token);
  }

  assertNoSensitiveLeak(value) {
    if (!this.active) return;
    assertNoSensitiveLeak(value, this.mapping);
  }

  assertNoPreHydrationLeak(value) {
    if (!this.active) return;
    assertNoMalformedPlaceholders(value);
    assertNoUnknownPlaceholders(value, this.mapping, this.reservedTokens);
    assertNoPreHydrationLeak(value, this.mapping);
  }

  entityCounts() {
    return { ...this.counts };
  }

  destroy() {
    this.mapping.clear();
    this.counts = {};
    this.reservedTokens.clear();
  }

  values() {
    return Object.fromEntries(this.mapping);
  }
}

module.exports = { PlaceholderManager };
