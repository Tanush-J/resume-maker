'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { sanitizeResume, sanitizeInstruction } = require('../ai/privacy');
const { validatePatch } = require('../ai/schema');
const { getPromptLogLevel, sanitizeDiagnosticValue } = require('../ai/diagnostics');

const sampleResume = {
  schemaVersion: 2,
  id: 'resume-1',
  ownerId: 'user-1',
  name: 'Test Resume',
  templateId: 'classic',
  templateVersion: 1,
  content: {
    header: {
      name: 'Rahul Sharma',
      title: 'Software Engineer',
      contact: '+91 9876543210',
      email: 'rahul@example.com',
      link: 'https://linkedin.com/in/rahul',
      location: 'Mumbai',
    },
    sections: [
      {
        id: 'summary',
        record: 'SummarySection',
        enabled: true,
        column: 0,
        name: 'Summary',
        items: [{ id: 'summary-1', text: 'Rahul Sharma built payments at Acme Technologies.' }],
      },
      {
        id: 'skills',
        record: 'SkillsSection',
        enabled: true,
        column: 0,
        name: 'Skills',
        items: [{ id: 'skills-1', tags: ['JavaScript'] }],
      },
    ],
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

test('privacy masking replaces direct identifiers and repeated values', () => {
  const { sanitized, manager } = sanitizeResume(sampleResume);

  assert.notEqual(sanitized.content.header.name, 'Rahul Sharma');
  assert.notEqual(sanitized.content.header.email, 'rahul@example.com');
  assert.notEqual(sanitized.content.header.contact, '+91 9876543210');
  assert.equal(sanitized.content.sections[0].items[0].text.includes('[NAME_'), true);
  assert.equal(sanitized.content.sections[0].items[0].text.includes('[PHONE_'), false);
});

test('privacy hydration restores exact placeholders only', () => {
  const { sanitized, manager } = sanitizeResume(sampleResume);
  const namePlaceholder = sanitized.content.header.name;
  assert.equal(manager.hydrate(`Hello ${namePlaceholder}`), 'Hello Rahul Sharma');

  assert.throws(
    () => manager.assertNoUnknownPlaceholders('Keep [PERSON_999].'),
    (error) => error.code === 'UNKNOWN_PLACEHOLDER',
  );
});

test('AI patch validation allows only supported operations', () => {
  const valid = validatePatch({
    explanation: 'Improved the summary.',
    changes: [{ operation: 'update_summary', itemId: 'summary-1', text: 'Concise summary.' }],
  });
  assert.equal(valid.change.operation, 'update_summary');

  assert.throws(
    () => validatePatch({
      explanation: 'Unsafe edit.',
      changes: [{ operation: 'replace_resume', resume: {} }],
    }),
    (error) => error.code === 'INVALID_AI_OPERATION',
  );
});

test('AI patch validation rejects protected whole-resume changes', () => {
  assert.throws(
    () => validatePatch({
      explanation: 'Replace everything.',
      changes: [{ operation: 'update_header', name: 'Mallory' }],
    }),
    (error) => error.code === 'INVALID_AI_OPERATION',
  );
});

test('privacy masking is order-independent and instruction values share the mapping', () => {
  const resume = {
    ...sampleResume,
    content: {
      header: sampleResume.content.header,
      sections: [
        {
          id: 'experience',
          record: 'ExperienceSection',
          enabled: true,
          column: 0,
          name: 'Experience',
          items: [{ id: 'experience-1', company: 'Acme Technologies', description: ['Rahul Sharma led Acme Technologies.'] }],
        },
        ...sampleResume.content.sections,
      ],
    },
  };
  const { sanitized, manager } = sanitizeResume(resume);
  const serialized = JSON.stringify(sanitized);
  assert.equal(serialized.includes('Rahul Sharma'), false);
  assert.equal(serialized.includes('rahul@example.com'), false);
  assert.equal(serialized.includes('Acme Technologies'), false);
  const instruction = sanitizeInstruction('Make Rahul Sharma emphasize Acme Technologies.', manager);
  assert.equal(instruction.includes('Rahul Sharma'), false);
  assert.equal(instruction.includes('Acme Technologies'), false);
});

test('AI patch validation rejects extra operation keys', () => {
  assert.throws(
    () => validatePatch({
      explanation: 'Unsafe edit.',
      changes: [{ operation: 'update_summary', itemId: 'summary-1', text: 'Text', ownerId: 'attacker' }],
    }),
    (error) => error.code === 'INVALID_AI_OPERATION',
  );
});

test('AI diagnostic logging defaults and fail-closed sanitization', () => {
  const previousEnv = {
    NODE_ENV: process.env.NODE_ENV,
    AI_PROMPT_LOGGING: process.env.AI_PROMPT_LOGGING,
    AI_PROMPT_LOG_LEVEL: process.env.AI_PROMPT_LOG_LEVEL,
  };
  try {
    process.env.NODE_ENV = 'development';
    delete process.env.AI_PROMPT_LOGGING;
    delete process.env.AI_PROMPT_LOG_LEVEL;
    assert.equal(getPromptLogLevel(), 'full');

    process.env.NODE_ENV = 'production';
    delete process.env.AI_PROMPT_LOGGING;
    assert.equal(getPromptLogLevel(), 'metadata');

    process.env.AI_PROMPT_LOGGING = 'false';
    assert.equal(getPromptLogLevel(), 'off');

    const { sanitized, manager } = sanitizeResume(sampleResume);
    const payload = {
      authorization: 'Bearer secret',
      model: 'gemini',
      resume: sanitized,
    };
    const safe = sanitizeDiagnosticValue(payload, manager);
    assert.equal(safe.authorization, undefined);
    assert.equal(JSON.stringify(safe).includes('Rahul Sharma'), false);
  } finally {
    Object.entries(previousEnv).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  }
});
