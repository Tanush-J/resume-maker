'use strict';

const clone = (value) => JSON.parse(JSON.stringify(value));

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

class PlaceholderManager {
  constructor() {
    this.mapping = new Map();
    this.counts = {};
  }

  mask(value, category) {
    if (typeof value !== 'string' || !value) return value;
    const existing = [...this.mapping.entries()].find(([, original]) => original === value);
    if (existing) return existing[0];

    this.counts[category] = (this.counts[category] || 0) + 1;
    const placeholder = `[${category}_${this.counts[category]}]`;
    this.mapping.set(placeholder, value);
    return placeholder;
  }

  hydrate(value) {
    if (typeof value !== 'string') return value;
    if (!/\[[A-Z][A-Z0-9]*(?:_[0-9]+)?\]/.test(value)) return value;

    let output = value;
    for (const [placeholder, original] of this.mapping.entries()) {
      output = output.split(placeholder).join(original);
    }
    return output;
  }

  assertNoUnknownPlaceholders(value) {
    if (Array.isArray(value)) {
      value.forEach((item) => this.assertNoUnknownPlaceholders(item));
      return;
    }
    if (typeof value !== 'string') return;
    const placeholders = value.match(/\[[A-Z][A-Z0-9]*_[0-9]+\]/g) || [];
    for (const placeholder of placeholders) {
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

const maskTextPatterns = (text, manager) => {
  if (typeof text !== 'string') return text;
  let output = text;

  for (const [placeholder, original] of manager.mapping.entries()) {
    if (original.length >= 3) {
      output = output.split(original).join(placeholder);
    }
  }

  const patterns = [
    [/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, 'EMAIL'],
    [/(?:\+91[\s-]?)?[6-9]\d{9}/g, 'PHONE'],
    [/\b(?:https?:\/\/|www\.)[^\s,;]+/gi, 'URL'],
    [/\b[A-Z]{5}[0-9]{4}[A-Z]\b/g, 'PAN'],
    [/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, 'AADHAAR'],
  ];

  for (const [pattern, category] of patterns) {
    output = output.replace(pattern, (match) => manager.mask(match, category));
  }

  return output;
};

const sanitizeResume = (resume) => {
  const manager = new PlaceholderManager();
  const sanitized = clone(resume);

  const header = sanitized.content?.header;
  if (header) {
    for (const field of ['name', 'email', 'contact', 'location', 'link']) {
      if (header[field]) header[field] = manager.mask(header[field], field.toUpperCase());
    }
  }

  for (const section of sanitized.content?.sections || []) {
    if (section.id === 'experience') {
      for (const item of section.items || []) {
        if (item.company) item.company = manager.mask(item.company, 'COMPANY');
        if (item.location) item.location = manager.mask(item.location, 'LOCATION');
        if (item.link) item.link = manager.mask(item.link, 'URL');
        item.description = (item.description || []).map((text) => maskTextPatterns(text, manager));
      }
    } else if (section.id === 'projects') {
      for (const item of section.items || []) {
        if (item.link) item.link = manager.mask(item.link, 'URL');
        item.description = (item.description || []).map((text) => maskTextPatterns(text, manager));
      }
    } else if (section.id === 'summary') {
      for (const item of section.items || []) {
        item.text = maskTextPatterns(item.text, manager);
      }
    } else if (section.id === 'education') {
      for (const item of section.items || []) {
        if (item.degree) item.degree = manager.mask(item.degree, 'EDUCATION');
        if (item.location) item.location = maskTextPatterns(item.location, manager);
      }
    } else if (section.id === 'social') {
      for (const item of section.items || []) {
        if (item.link) item.link = manager.mask(item.link, 'URL');
      }
    } else if (section.id === 'trainingCourses') {
      for (const item of section.items || []) {
        if (item.title) item.title = manager.mask(item.title, 'EDUCATION');
        if (item.link) item.link = manager.mask(item.link, 'URL');
      }
    } else if (section.id === 'achievements') {
      for (const item of section.items || []) {
        item.description = maskTextPatterns(item.description, manager);
      }
    }
  }

  return { sanitized, manager };
};

module.exports = {
  PlaceholderManager,
  sanitizeResume,
};
