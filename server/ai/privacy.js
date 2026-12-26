'use strict';

class PlaceholderManager {
  constructor() {
    this.mapping = new Map();
    this.counts = {};
  }

  mask(value, category) {
    if (typeof value !== 'string' || !value.trim()) return value;
    const existing = [...this.mapping.entries()].find(([, original]) => original === value);
    if (existing) return existing[0];

    this.counts[category] = (this.counts[category] || 0) + 1;
    let placeholder = `[${category}_${this.counts[category]}]`;
    while (this.mapping.has(placeholder)) {
      this.counts[category] += 1;
      placeholder = `[${category}_${this.counts[category]}]`;
    }
    this.mapping.set(placeholder, value);
    return placeholder;
  }

  hydrate(value) {
    if (typeof value !== 'string') return value;
    let output = value;
    for (const [placeholder, original] of [...this.mapping.entries()].sort((a, b) => b[0].length - a[0].length)) {
      output = output.split(placeholder).join(original);
    }
    return output;
  }

  assertNoUnknownPlaceholders(value) {
    if (Array.isArray(value)) {
      value.forEach((item) => this.assertNoUnknownPlaceholders(item));
      return;
    }
    if (value && typeof value === 'object') {
      Object.values(value).forEach((item) => this.assertNoUnknownPlaceholders(item));
      return;
    }
    if (typeof value !== 'string') return;
    for (const placeholder of value.match(/\[[A-Z][A-Z0-9]*(?:_[0-9]+)\]/g) || []) {
      if (!this.mapping.has(placeholder)) {
        const err = new Error('The model returned an unknown placeholder.');
        err.statusCode = 422;
        err.code = 'UNKNOWN_PLACEHOLDER';
        throw err;
      }
    }
  }

  values() {
    return Object.fromEntries(this.mapping);
  }
}

const collectCandidateStrings = (resume, manager) => {
  const header = resume?.content?.header;
  if (header) {
    manager.mask(header.name, 'NAME');
    manager.mask(header.title, 'TITLE');
    manager.mask(header.email, 'EMAIL');
    manager.mask(header.contact, 'PHONE');
    manager.mask(header.location, 'LOCATION');
    manager.mask(header.link, 'URL');
  }

  for (const section of resume?.content?.sections || []) {
    for (const item of section.items || []) {
      for (const [field, category] of Object.entries({
        company: 'COMPANY',
        institution: 'INSTITUTION',
        location: 'LOCATION',
        link: 'URL',
        title: 'TITLE',
        degree: 'EDUCATION',
        name: 'PERSON',
      })) {
        const value = item[field];
        if (typeof value === 'string') manager.mask(value, category);
        if (Array.isArray(value)) value.forEach((entry) => {
          if (typeof entry === 'string') manager.mask(entry, 'TEXT');
        });
      }
    }
  }

  const patterns = [
    [/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, 'EMAIL'],
    [/(?:\+[0-9]{1,3}[()\s.-]*)?[0-9][0-9\s().-]{6}[0-9]/g, 'PHONE'],
    [/\b(?:https?:\/\/|www\.)[^\s,;]+/gi, 'URL'],
    [/\b[A-Z]{5}[0-9]{4}[A-Z]\b/g, 'PAN'],
    [/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, 'AADHAAR'],
  ];
  const scan = (value) => {
    if (typeof value === 'string') {
      for (const [pattern, category] of patterns) {
        for (const match of value.match(pattern) || []) manager.mask(match, category);
      }
      return;
    }
    if (Array.isArray(value)) value.forEach(scan);
    else if (value && typeof value === 'object') Object.values(value).forEach(scan);
  };
  scan(resume);
};

const sanitizeValue = (value, manager) => {
  if (typeof value === 'string') {
    let output = value;
    for (const [placeholder, original] of [...manager.mapping.entries()].sort((a, b) => b[1].length - a[1].length)) {
      if (original.length >= 2) output = output.split(original).join(placeholder);
    }
    return output;
  }
  if (Array.isArray(value)) return value.map((entry) => sanitizeValue(entry, manager));
  if (value && typeof value === 'object') {
    const result = {};
    for (const [key, entry] of Object.entries(value)) result[key] = sanitizeValue(entry, manager);
    return result;
  }
  return value;
};

const sanitizeResume = (resume) => {
  const manager = new PlaceholderManager();
  collectCandidateStrings(resume, manager);
  return { sanitized: sanitizeValue(resume, manager), manager };
};

const sanitizeInstruction = (instruction, manager) =>
  sanitizeValue(instruction, manager);

module.exports = { PlaceholderManager, sanitizeResume, sanitizeInstruction, sanitizeValue };
