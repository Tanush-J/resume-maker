'use strict';

const test = require('node:test');
const assert = require('node:assert');
const {
  sanitizeResume,
  sanitizeInstruction,
  resolveOverlappingDetections,
  PlaceholderManager,
} = require('../ai/privacy');
const { validatePatch } = require('../ai/schema');
const { getPromptLogLevel, sanitizeDiagnosticValue } = require('../ai/diagnostics');
const { adaptAiError } = require('../ai/compatibility/errorAdapter');
const {
  createRequestMetadata,
  executeResumeAI,
} = require('../ai/application/executeResumeAI');
const { normalizeEditRequest } = require('../ai/application/normalizeRequest');
const { resolveIntent } = require('../ai/application/resolveIntent');
const { buildContext } = require('../ai/application/buildContext');
const {
  enforceTokenBudget,
  estimateTokens,
  getOperationBudget,
  CONTEXT_BUDGETS,
} = require('../ai/application/tokenBudget');
const { runGoldenEval } = require('../ai/evaluation/runGoldenEval');
const { runPrivacyBenchmark } = require('../ai/evaluation/runPrivacyBenchmark');
const { normalizeProviderPolicy } = require('../ai/application/modelRouter');
const { resolveRetryPolicy } = require('../ai/policies');
const { isTransientProviderError } = require('../ai/policies');
const { getPrompt } = require('../ai/prompts/registry');
const { clampRetryCount } = require('../ai/policies');
const { parseModelJson } = require('../ai/validation/outputSchema');
const { validateProtectedFields } = require('../ai/validation/protectedFields');
const {
  runWritingRules,
  ACTION_VERBS,
  TECHNICAL_ALLOWLIST,
} = require('../ai/validation/writingRules');
const { validateFacts, extractFacts } = require('../ai/validation/validateFacts');
const { runDeterministicChecks } = require('../ai/validation/runDeterministicChecks');
const { parseJudgeResponse, runJudge, isJudgeEnabled } = require('../ai/evaluation/runJudge');
const {
  sanitizeEvent,
  containsForbiddenTelemetryData,
} = require('../ai/observability/sanitizeEvent');
const { createObservabilityClient } = require('../ai/observability/client');
const { startTrace } = require('../ai/observability/traceAIRequest');
const { validateAiConfig } = require('../ai/application/validateConfig');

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
  assert.equal(serialized.includes('Acme Technologies'), true);
  const instruction = sanitizeInstruction('Make Rahul Sharma emphasize Acme Technologies.', manager);
  assert.equal(instruction.includes('Rahul Sharma'), false);
  assert.equal(instruction.includes('Acme Technologies'), true);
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

    process.env.AI_PRIVACY_ENABLED = 'true';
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

test('AI compatibility shell preserves service delegation across operations', async () => {
  const editResult = { patch: { explanation: 'ok', change: { operation: 'update_summary' } } };
  const usageResult = { month: '2026-12', sharedUsed: 1 };
  const testResult = { provider: 'gemini', mode: 'byok' };
  const calls = [];
  const legacyService = {
    async editResume(input) {
      calls.push({ operation: 'edit', input });
      return editResult;
    },
    async getUsage(db, uid) {
      calls.push({ operation: 'usage', db, uid });
      return usageResult;
    },
    async testProvider(input) {
      calls.push({ operation: 'testProvider', input });
      return testResult;
    },
  };

  const db = {};
  const edit = await executeResumeAI({
    operation: 'edit',
    db,
    userId: 'user-1',
    resumeId: 'resume-1',
    resume: sampleResume,
    instruction: 'Make it concise.',
    provider: 'gemini',
    byokKey: 'session-key',
    requestMetadata: { requestId: 'random-request-id', environment: 'test' },
  }, { legacyService, env: { NODE_ENV: 'test' } });
  assert.strictEqual(edit, editResult);

  const usage = await executeResumeAI({
    operation: 'usage',
    db,
    userId: 'user-1',
  }, { legacyService, env: { NODE_ENV: 'test' } });
  assert.strictEqual(usage, usageResult);

  const testProvider = await executeResumeAI({
    operation: 'testProvider',
    provider: 'openrouter',
    byokKey: 'session-key',
  }, { legacyService, env: { NODE_ENV: 'test' } });
  assert.strictEqual(testProvider, testResult);

  assert.equal(calls[0].operation, 'edit');
  assert.equal(calls[0].input.uid, 'user-1');
  assert.equal(calls[0].input.requestMetadata.requestId, 'random-request-id');
  assert.equal(calls[1].operation, 'usage');
  assert.equal(calls[1].uid, 'user-1');
  assert.deepStrictEqual(calls[2].input, {
    provider: 'openrouter',
    byokKey: 'session-key',
  });
});

test('AI v2 error adapter preserves status codes and normalizes fallbacks', () => {
  const original = new Error('Provider timed out.');
  original.statusCode = 504;
  original.code = 'AI_PROVIDER_TIMEOUT';
  const adapted = adaptAiError(original, 'AI_REQUEST_FAILED', 'Fallback');
  assert.equal(adapted.statusCode, 504);
  assert.equal(adapted.code, 'AI_PROVIDER_TIMEOUT');
  assert.equal(adapted.message, 'Provider timed out.');

  const fallback = adaptAiError(null, 'AI_USAGE_FAILED', 'Unable to load usage.');
  assert.equal(fallback.statusCode, 500);
  assert.equal(fallback.code, 'AI_USAGE_FAILED');
});

test('AI v2 request metadata is random and has no user identity', () => {
  const metadata = createRequestMetadata({ NODE_ENV: 'test' });
  assert.match(metadata.requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(metadata.environment, 'test');
  assert.equal(JSON.stringify(metadata).includes('user-'), false);
});

test('Phase 2 request normalization trims input and rejects invalid drafts', () => {
  const normalized = normalizeEditRequest({
    resumeId: ' resume-1 ',
    resume: sampleResume,
    instruction: '  Improve the summary.  ',
    provider: 'gemini',
    byokKey: '  session-key  ',
  });
  assert.equal(normalized.resumeId, 'resume-1');
  assert.equal(normalized.instruction, 'Improve the summary.');
  assert.equal(normalized.byokKey, 'session-key');

  assert.throws(
    () => normalizeEditRequest({ resumeId: '', resume: sampleResume, instruction: 'Edit', provider: 'gemini' }),
    (error) => error.code === 'INVALID_RESUME_ID',
  );
  assert.throws(
    () => normalizeEditRequest({ resumeId: 'resume-1', resume: null, instruction: 'Edit', provider: 'gemini' }),
    (error) => error.code === 'INVALID_RESUME',
  );
});

test('Phase 2 intent resolution and context building select the target section', () => {
  const resume = {
    ...sampleResume,
    content: {
      header: sampleResume.content.header,
      sections: [
        sampleResume.content.sections[0],
        {
          id: 'experience',
          record: 'ExperienceSection',
          enabled: true,
          column: 0,
          name: 'Experience',
          items: [{ id: 'experience-1', description: ['Built systems.'] }],
        },
        sampleResume.content.sections[1],
      ],
    },
  };

  const intent = resolveIntent('Rewrite my experience bullets', resume);
  assert.equal(intent.operation, 'update_experience_description');
  assert.equal(intent.sectionId, 'experience');

  const context = buildContext(resume, intent, { AI_CONTEXT_BUDGET_DEFAULT: '12000' });
  assert.equal(context.target.id, 'experience');
  assert.equal(context.target.items[0].id, 'experience-1');
  assert.ok(context.supporting.some((section) => section.id === 'summary'));
  assert.ok(estimateTokens(context) > 0);
});

test('Phase 2 prompt registry, retry policy, and output parser are versioned and bounded', () => {
  const prompt = getPrompt('resume-edit', 'v1');
  assert.equal(prompt.id, 'resume-edit');
  assert.match(prompt.systemPrompt, /exactly one safe JSON edit operation/);
  assert.throws(
    () => getPrompt('resume-edit', 'v999'),
    (error) => error.code === 'AI_PROMPT_NOT_FOUND',
  );

  assert.equal(clampRetryCount('1'), 1);
  assert.equal(clampRetryCount('99'), 2);
  assert.equal(clampRetryCount('-1'), 0);

  assert.deepStrictEqual(
    parseModelJson('```json\n{"explanation":"ok","changes":[]}\n```'),
    { explanation: 'ok', changes: [] },
  );
  assert.throws(
    () => parseModelJson('not json'),
    (error) => error.code === 'MALFORMED_AI_RESPONSE',
  );
});

test('Phase 2 protected fields reject unintended resume changes', () => {
  const updated = structuredClone(sampleResume);
  const summary = updated.content.sections.find((section) => section.id === 'summary');
  summary.items[0].text = 'A concise summary.';

  assert.doesNotThrow(() => validateProtectedFields(sampleResume, updated, {
    operation: 'update_summary',
    itemId: 'summary-1',
  }));

  updated.content.header.name = 'Mallory';
  assert.throws(
    () => validateProtectedFields(sampleResume, updated, {
      operation: 'update_summary',
      itemId: 'summary-1',
    }),
    (error) => error.code === 'AI_PROTECTED_FIELDS_CHANGED',
  );
});

test('Phase 3 overlap resolution deterministically prefers sensitive spans', () => {
  const detections = [
    { start: 10, end: 22, category: 'PHONE', text: '9876543210' },
    { start: 10, end: 30, category: 'AADHAAR', text: '9876543210ABCD1234' },
  ];
  const resolved = resolveOverlappingDetections(detections);
  assert.equal(resolved.length, 1);
  assert.equal(resolved[0].category, 'AADHAAR');
});

test('Phase 3 masks Indian identifiers and addresses while preserving employers', () => {
  const resume = structuredClone(sampleResume);
  resume.content.header.location = '42 MG Road, Bengaluru 560001';
  resume.content.sections[0].items[0].text =
    'Rahul Sharma lives at 42 MG Road, Bengaluru 560001; PAN ABCDE1234F; Aadhaar 1234 5678 9012; Acme Technologies.';

  const { sanitized, manager } = sanitizeResume(resume);
  const serialized = JSON.stringify(sanitized);
  assert.equal(serialized.includes('Rahul Sharma'), false);
  assert.equal(serialized.includes('42 MG Road'), false);
  assert.equal(serialized.includes('ABCDE1234F'), false);
  assert.equal(serialized.includes('1234 5678 9012'), false);
  assert.equal(serialized.includes('Acme Technologies'), true);
  assert.equal(Object.keys(manager.values()).length > 0, true);
  manager.destroy();
  assert.equal(manager.mapping.size, 0);
});

test('Phase 3 leakage scan blocks newly fabricated identifiers', () => {
  const manager = new PlaceholderManager();
  manager.mask('Rahul Sharma', 'NAME');
  assert.doesNotThrow(() => manager.assertNoSensitiveLeak('Rahul Sharma built systems.'));
  assert.throws(
    () => manager.assertNoSensitiveLeak('Contact fabricated.owner@example.com for details.'),
    (error) => error.code === 'AI_OUTPUT_PII_LEAK',
  );
  manager.destroy();
  assert.equal(manager.mapping.size, 0);
});

test('Phase 3 privacy fail-closed and cleanup settings preserve safe defaults', () => {
  const previous = {
    AI_PRIVACY_ENABLED: process.env.AI_PRIVACY_ENABLED,
    AI_PRIVACY_FAIL_CLOSED: process.env.AI_PRIVACY_FAIL_CLOSED,
  };
  try {
    process.env.AI_PRIVACY_ENABLED = 'true';
    process.env.AI_PRIVACY_FAIL_CLOSED = 'true';
    const malformed = {};
    malformed.content = null;
    assert.doesNotThrow(() => sanitizeResume(malformed));

    process.env.AI_PRIVACY_ENABLED = 'false';
    const disabled = sanitizeResume(sampleResume);
    assert.equal(disabled.manager.active, false);
  } finally {
    Object.entries(previous).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  }
});

test('Phase 4 telemetry sanitizer allowlists metadata and rejects forbidden fields', () => {
  const sanitized = sanitizeEvent({
    requestId: 'random-request-id',
    operation: 'edit',
    provider: 'gemini',
    model: 'gemini-test',
    status: 'success',
    latencyMs: 250,
    uid: 'user-1',
    resume: sampleResume,
    instruction: 'Make it concise.',
    prompt: 'raw prompt',
    completion: 'raw completion',
    placeholderMap: { '[NAME_1]': 'Rahul Sharma' },
  });

  assert.deepStrictEqual(sanitized, {
    requestId: 'random-request-id',
    operation: 'edit',
    provider: 'gemini',
    model: 'gemini-test',
    status: 'success',
    latencyMs: 250,
  });
  assert.equal(containsForbiddenTelemetryData({
    uid: 'user-1',
  }), true);
  assert.equal(containsForbiddenTelemetryData({
    requestId: 'random-request-id',
    operation: 'edit',
  }), false);
});

test('Phase 4 cloud client sends no input/output or credentials and remains bounded', async () => {
  let sentBody = null;
  let sentHeaders = null;
  const client = createObservabilityClient({
    env: {
      AI_OBSERVABILITY_ENABLED: 'true',
      LANGFUSE_PUBLIC_KEY: 'public-key',
      LANGFUSE_SECRET_KEY: 'secret-key',
      LANGFUSE_BASE_URL: 'https://telemetry.example',
      AI_OBSERVABILITY_TIMEOUT_MS: '1500',
    },
    fetchImpl: async (_url, init) => {
      sentBody = JSON.parse(init.body);
      sentHeaders = init.headers;
      return { ok: true, status: 202 };
    },
  });

  const result = await client.send({
    requestId: 'random-request-id',
    operation: 'edit',
    provider: 'gemini',
    status: 'success',
    resume: sampleResume,
    prompt: 'raw prompt',
  });

  assert.deepStrictEqual(result, { delivered: true });
  assert.equal(sentBody.batch[0].input, null);
  assert.equal(sentBody.batch[0].output, null);
  assert.equal(JSON.stringify(sentBody).includes('Rahul Sharma'), false);
  assert.equal(JSON.stringify(sentBody).includes('raw prompt'), false);
  assert.match(sentHeaders.Authorization, /^Basic /);
});

test('Phase 4 observability outage is non-fatal and trace has no UID', async () => {
  const client = createObservabilityClient({
    env: {
      AI_OBSERVABILITY_ENABLED: 'true',
      LANGFUSE_PUBLIC_KEY: 'public-key',
      LANGFUSE_SECRET_KEY: 'secret-key',
      LANGFUSE_BASE_URL: 'https://telemetry.example',
      AI_OBSERVABILITY_TIMEOUT_MS: '150',
    },
    fetchImpl: async () => {
      throw new Error('network unavailable');
    },
  });

  const result = await client.send({
    requestId: 'random-request-id',
    operation: 'edit',
  });
  assert.deepStrictEqual(result, { delivered: false, reason: 'network-error' });

  const trace = startTrace({
    requestId: 'random-request-id',
    operation: 'edit',
    provider: 'gemini',
    env: { NODE_ENV: 'test', AI_OBSERVABILITY_ENABLED: 'false' },
  });
  assert.equal(JSON.stringify(trace.trace).includes('user-'), false);
  await trace.complete({ status: 'success', durationMs: 12 });
});

test('Phase 5 golden dataset contains synthetic coverage', () => {
  const golden = require('../ai/evaluation/datasets/golden.json');
  assert.equal(golden.length >= 20, true);
  assert.equal(golden.some((item) => item.id === 'prompt-injection'), true);
  assert.equal(golden.some((item) => item.id === 'placeholder-corrupt'), true);
  assert.equal(golden.every((item) => item.expected.startsWith('deterministic_')), true);
});

test('Phase 5 writing rules catch vague terms, repeated words, and long bullets', () => {
  const vague = runWritingRules('I was responsible for various duties.');
  assert.equal(vague.pass, false);
  assert.equal(vague.violations.some((item) => item.startsWith('VAGUE_TERM')), true);

  const repeated = runWritingRules('Built reliable reliable systems.');
  assert.equal(repeated.pass, false);
  assert.equal(repeated.violations.includes('REPEATED_WORD:reliable'), true);

  const concise = runWritingRules('Built payment systems and reduced latency.');
  assert.equal(concise.pass, true);
});

test('Phase 5 factual gate rejects unsupported metrics and permits source/instruction facts', () => {
  const source = {
    content: {
      sections: [{
        id: 'experience',
        items: [{ id: 'experience-1', description: ['Reduced latency by 40% in 2024.'] }],
      }],
    },
  };
  assert.deepStrictEqual(extractFacts('Reduced latency by 40% in 2024.'), ['2024', '40%']);
  assert.doesNotThrow(() => validateFacts({
    sourceResume: source,
    instruction: 'Make it concise',
    patch: { change: { operation: 'update_experience_description', description: ['Reduced latency by 40% in 2024.'] } },
  }));
  assert.throws(
    () => validateFacts({
      sourceResume: source,
      instruction: 'Make it concise',
      patch: { change: { operation: 'update_experience_description', description: ['Reduced latency by 95% in 2025.'] } },
    }),
    (error) => error.code === 'AI_UNSUPPORTED_FACT',
  );
});

test('Phase 5 deterministic runner blocks unsupported facts and writing issues', () => {
  const source = structuredClone(sampleResume);
  const updated = structuredClone(source);
  const summary = updated.content.sections.find((section) => section.id === 'summary');
  summary.items[0].text = 'Responsible for various duties and repeated repeated work.';

  assert.throws(
    () => runDeterministicChecks({
      sourceResume: source,
      instruction: 'Improve the summary',
      rawPatch: {
        explanation: 'Improved.',
        changes: [{ operation: 'update_summary', itemId: 'summary-1', text: summary.items[0].text }],
      },
      updatedResume: updated,
      changeContext: { env: { AI_RESUME_INTELLIGENCE_ENABLED: 'true' } },
    }),
    (error) => error.code === 'AI_WRITING_RULE_FAILED',
  );

  assert.throws(
    () => runDeterministicChecks({
      sourceResume: source,
      instruction: 'Add 95 percent growth',
      rawPatch: {
        explanation: 'Improved.',
        changes: [{ operation: 'update_summary', itemId: 'summary-1', text: 'Achieved 95% growth.' }],
      },
      updatedResume: updated,
    }),
    (error) => error.code === 'AI_UNSUPPORTED_FACT',
  );
});

test('Phase 5 judge is off by default and parses strict structured output', async () => {
  assert.equal(isJudgeEnabled({ AI_JUDGE_ENABLED: 'false' }), false);
  assert.equal(isJudgeEnabled({ AI_JUDGE_ENABLED: 'TRUE' }), true);
  assert.deepStrictEqual(parseJudgeResponse(JSON.stringify({
    pass: true,
    scores: { instruction_adherence: 0.8 },
    rationale: 'Clear.',
  })).pass, true);

  await assert.doesNotReject(() => runJudge({
    provider: 'gemini',
    sourceResume: sampleResume,
    instruction: 'Make the summary concise.',
    patch: { change: { operation: 'update_summary', itemId: 'summary-1', text: 'Concise summary.' } },
    env: { AI_JUDGE_ENABLED: 'false' },
  }));
});

test('Phase 6 operation budgets are bounded and context removes optional data first', () => {
  assert.equal(getOperationBudget('update_summary', {}), CONTEXT_BUDGETS.update_summary);
  assert.equal(getOperationBudget('unknown-operation', { AI_CONTEXT_BUDGET_DEFAULT: '12000' }), 12000);

  const intent = { operation: 'update_summary', sectionId: 'summary', itemId: 'summary-1' };
  const resume = structuredClone(sampleResume);
  resume.content.sections.push({
    id: 'experience',
    enabled: true,
    column: 0,
    name: 'Experience',
    items: [{ id: 'experience-1', description: ['Built systems.'] }],
  });
  resume.content.sections.push({
    id: 'projects',
    enabled: true,
    column: 0,
    name: 'Projects',
    items: [{ id: 'project-1', description: ['Built an app.'] }],
  });

  const context = buildContext(resume, intent, { AI_CONTEXT_BUDGET_DEFAULT: '80' });
  assert.ok(context.required);
  assert.equal(context.target.id, 'summary');
  assert.equal(context.optional, undefined);
  assert.ok(estimateTokens(context) <= 80);
});

test('Phase 6 provider policy pins BYO keys and never enables fallback', () => {
  const byok = normalizeProviderPolicy({
    provider: 'gemini',
    byokKey: 'session-key',
  });
  assert.deepStrictEqual(byok, {
    provider: 'gemini',
    mode: 'byok',
    allowFallback: false,
    reason: 'explicit-byo-key',
  });

  const shared = normalizeProviderPolicy({
    provider: 'openrouter',
    byokKey: undefined,
  });
  assert.equal(shared.mode, 'shared');
  assert.equal(shared.provider, 'openrouter');
});

test('Phase 6 retry policy is bounded and fallback remains disabled', () => {
  assert.equal(resolveRetryPolicy({ AI_MAX_RETRIES: '99' }).maxRetries, 2);
  assert.equal(resolveRetryPolicy({ AI_MAX_RETRIES: '-1' }).maxRetries, 0);
  assert.deepStrictEqual(resolveRetryPolicy({ AI_MAX_RETRIES: '1' }), {
    maxRetries: 1,
    retryTransientOnly: true,
    allowProviderFallback: false,
  });
});

test('Phase 6 cost and latency metadata stay in the allowlisted observability shape', () => {
  const event = sanitizeEvent({
    requestId: 'random-request-id',
    operation: 'edit',
    provider: 'gemini',
    model: 'gemini-test',
    inputTokens: 120,
    outputTokens: 80,
    latencyMs: 900,
    cost: 0.004,
  });
  assert.equal(event.inputTokens, 120);
  assert.equal(event.outputTokens, 80);
  assert.equal(event.latencyMs, 900);
  assert.equal(event.cost, 0.004);
});

test('Phase 8 resume intelligence catches action verb, density, and duplicate issues', () => {
  const weak = runWritingRules('Participated in various operational support activities for customers.');
  assert.equal(weak.pass, false);
  assert.equal(weak.violations.includes('NO_ACTION_VERB'), true);

  const duplicates = runWritingRules([
    'Built reliable payment systems.',
    'Built reliable payment systems.',
  ]);
  assert.equal(duplicates.violations.includes('DUPLICATE_CONTENT'), true);

  assert.equal(ACTION_VERBS.includes('architected'), true);
  assert.equal(TECHNICAL_ALLOWLIST.has('typescript'), true);
  assert.equal(TECHNICAL_ALLOWLIST.has('madeuptech'), false);
});

test('Token budget prioritizes operation limits and trims optional then supporting context', () => {
  assert.equal(
    getOperationBudget('update_summary', { AI_CONTEXT_BUDGET_DEFAULT: '12000' }),
    CONTEXT_BUDGETS.update_summary,
  );
  assert.equal(
    getOperationBudget('unknown_op', { AI_CONTEXT_BUDGET_DEFAULT: '4000' }),
    4000,
  );

  const context = {
    required: { operation: 'update_summary', instructionTarget: 'summary-1' },
    target: { id: 'summary', name: 'Summary', items: [{ id: 'summary-1', text: 'Backend engineer.' }] },
    supporting: [{ id: 'experience', name: 'Experience', items: [{ id: 'exp-1', description: ['A'.repeat(400)] }] }],
    optional: [{ id: 'projects', name: 'Projects', itemCount: 3 }],
  };
  const targetAndRequiredTokens = estimateTokens({ required: context.required, target: context.target });
  const trimmed = enforceTokenBudget(context, targetAndRequiredTokens + 5);
  assert.equal(trimmed.optional, undefined);
  assert.equal(trimmed.supporting, undefined);
  assert.equal(trimmed.target.items[0].text, 'Backend engineer.');
});

test('Golden eval runner passes all 50 cases and privacy benchmark achieves full precision/recall', async () => {
  const evalSummary = runGoldenEval();
  assert.equal(evalSummary.total, 50);
  assert.equal(evalSummary.passed, 50);
  assert.equal(evalSummary.failedCount, 0);

  const privacyReport = await runPrivacyBenchmark();
  assert.equal(privacyReport.totalCases >= 75, true);
  assert.equal(privacyReport.precision, 1);
  assert.equal(privacyReport.recall, 1);
  assert.deepStrictEqual(privacyReport.failures, []);
});

test('Remaining work: Phase 8 switch controls writing intelligence', () => {
  const source = structuredClone(sampleResume);
  const updated = structuredClone(source);
  updated.content.sections[0].items[0].text =
    'Participated in various responsible for duties.';

  assert.doesNotThrow(() => runDeterministicChecks({
    sourceResume: source,
    instruction: 'Improve the summary',
    rawPatch: {
      explanation: 'Improved.',
      changes: [{ operation: 'update_summary', itemId: 'summary-1', text: updated.content.sections[0].items[0].text }],
    },
    updatedResume: updated,
    changeContext: { env: { AI_RESUME_INTELLIGENCE_ENABLED: 'false' } },
  }));

  assert.throws(
    () => runDeterministicChecks({
      sourceResume: source,
      instruction: 'Improve the summary',
      rawPatch: {
        explanation: 'Improved.',
        changes: [{ operation: 'update_summary', itemId: 'summary-1', text: updated.content.sections[0].items[0].text }],
      },
      updatedResume: updated,
      changeContext: { env: { AI_RESUME_INTELLIGENCE_ENABLED: 'true' } },
    }),
    (error) => error.code === 'AI_WRITING_RULE_FAILED',
  );
});

test('Remaining work: transient provider retry and configuration validation', () => {
  assert.equal(isTransientProviderError({ code: 'AI_PROVIDER_TIMEOUT', statusCode: 504 }), true);
  assert.equal(isTransientProviderError({ code: 'INVALID_AI_OPERATION', statusCode: 422 }), false);

  assert.doesNotThrow(() => validateAiConfig({
    AI_PRIVACY_ENABLED: 'true',
    AI_MAX_RETRIES: '1',
  }));
  assert.throws(
    () => validateAiConfig({
      AI_PRIVACY_ENABLED: 'sometimes',
      AI_MAX_RETRIES: '1',
    }),
    (error) => error.code === 'AI_INVALID_CONFIG',
  );
  assert.throws(
    () => validateAiConfig({ AI_MAX_RETRIES: '3' }),
    (error) => error.code === 'AI_INVALID_CONFIG',
  );
});

test('Local Node.js privacyService masks PII, preserves dates/metrics, avoids collisions, and isolates concurrent requests', async () => {
  const { privacyService, createCustomRecognizer } = require('../ai/privacy');

  const resumeA = structuredClone(sampleResume);
  resumeA.content.sections[0].items[0].text =
    'Literal [EMAIL_1] marker, Passport Z1234567 for travel; deployed microservice build release tag A1234567 across years 2020-2024, internal ID EMP-9988.';

  const resumeB = structuredClone(sampleResume);
  resumeB.content.header.name = 'Ananya Rao';
  resumeB.content.header.email = 'ananya.rao@example.org';

  const customEmployeeId = createCustomRecognizer({
    name: 'employee-id',
    category: 'CUSTOM',
    pattern: /\bEMP-\d{4}\b/g,
  });

  const [resA, resB] = await Promise.all([
    privacyService.sanitize({
      resume: resumeA,
      instruction: 'Improve summary for rahul@example.com',
      customRecognizers: [customEmployeeId],
    }),
    privacyService.sanitize({
      resume: resumeB,
      instruction: 'Improve summary for ananya.rao@example.org',
    }),
  ]);

  assert.equal(resA.metadata.detectorVersion, 'node-v2');
  assert.equal(resA.metadata.status, 'masked');

  const textA = resA.sanitized.content.sections[0].items[0].text;
  assert.equal(textA.includes('Z1234567'), false);
  assert.equal(textA.includes('EMP-9988'), false);
  assert.equal(textA.includes('A1234567'), true);
  assert.equal(textA.includes('2020-2024'), true);
  // Collision avoidance: user's literal [EMAIL_1] is not reused for rahul@example.com
  assert.notEqual(resA.sanitized.content.header.email, '[EMAIL_1]');

  // Concurrent request isolation
  assert.equal(Object.values(resA.manager.values()).includes('ananya.rao@example.org'), false);
  assert.equal(Object.values(resB.manager.values()).includes('rahul@example.com'), false);

  resA.manager.destroy();
  resB.manager.destroy();
  assert.equal(resA.manager.mapping.size, 0);
  assert.equal(resB.manager.mapping.size, 0);

  // Fail-closed behavior on internal privacy failure
  const brokenResume = {
    get content() {
      throw new Error('Unexpected read failure');
    },
  };
  await assert.rejects(
    () => privacyService.sanitize({ resume: brokenResume, env: { AI_PRIVACY_ENABLED: 'true', AI_PRIVACY_FAIL_CLOSED: 'true' } }),
    (error) => error.code === 'AI_PRIVACY_FAILED',
  );
});
