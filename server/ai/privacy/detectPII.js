'use strict';

const { DEFAULT_RECOGNIZERS } = require('./recognizers');
const { resolveOverlappingDetections } = require('./resolveOverlaps');

const detectTextPII = (text, recognizers = DEFAULT_RECOGNIZERS) => {
  if (typeof text !== 'string' || !text) return [];
  const rawDetections = [];
  for (const recognizer of recognizers) {
    rawDetections.push(...recognizer.detect(text));
  }
  return resolveOverlappingDetections(rawDetections);
};

const collectStructuredEntities = (resume, manager) => {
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
        if (Array.isArray(value)) {
          value.forEach((entry) => {
            if (typeof entry === 'string') manager.mask(entry, 'TEXT');
          });
        }
      }
    }
  }
};

const registerAllReservedTokens = (value, manager) => {
  if (typeof value === 'string') {
    manager.registerReservedText(value);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry) => registerAllReservedTokens(entry, manager));
    return;
  }
  if (value && typeof value === 'object') {
    Object.values(value).forEach((entry) => registerAllReservedTokens(entry, manager));
  }
};

const detectAndMaskText = (text, manager, recognizers = DEFAULT_RECOGNIZERS) => {
  if (typeof text !== 'string' || !text) return;
  for (const detection of detectTextPII(text, recognizers)) {
    manager.mask(detection.text, detection.category);
  }
};

const detectAndMaskResume = (resume, manager, recognizers = DEFAULT_RECOGNIZERS) => {
  registerAllReservedTokens(resume, manager);
  collectStructuredEntities(resume, manager);

  const scanValue = (value) => {
    if (typeof value === 'string') {
      detectAndMaskText(value, manager, recognizers);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(scanValue);
      return;
    }
    if (value && typeof value === 'object') {
      Object.values(value).forEach(scanValue);
    }
  };

  scanValue(resume);
};

module.exports = {
  collectStructuredEntities,
  detectAndMaskResume,
  detectAndMaskText,
  detectTextPII,
  registerAllReservedTokens,
};
