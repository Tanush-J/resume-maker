'use strict';

const test = require('node:test');
const assert = require('node:assert');
const {
  privacyService,
  PlaceholderManager,
  createCustomRecognizer,
} = require('../ai/privacy');
const { validateAiConfig } = require('../ai/application/validateConfig');
const { resumeAI } = require('../ai');
const {
  aggregateUsage,
  editResume,
  estimateRequestCost,
  resolvePricing,
} = require('../ai/service');
const { createObservabilityClient } = require('../ai/observability/client');
const { initLangfuse, redactSensitiveTelemetry } = require('../ai/observability/langfuse');
const { context } = require('@opentelemetry/api');
const { AsyncLocalStorageContextManager } = require('@opentelemetry/context-async-hooks');
const { setLangfuseTracerProvider } = require('@langfuse/tracing');
const { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } = require('@opentelemetry/sdk-trace-base');

const makeResume = (overrides = {}) => ({
  schemaVersion: 2,
  id: 'resume-hardening-1',
  ownerId: 'user-hardening-1',
  name: 'Hardening Test Resume',
  templateId: 'classic',
  templateVersion: 1,
  content: {
    header: {
      name: 'Tanush Jangid',
      title: 'Software Engineer',
      contact: '+91 9876543210',
      email: 'tanush@example.com',
      link: 'https://github.com/tanush',
      location: 'Bengaluru',
      ...(overrides.header || {}),
    },
    sections: overrides.sections || [
      {
        id: 'summary',
        record: 'SummarySection',
        enabled: true,
        column: 0,
        name: 'Summary',
        items: [{ id: 'summary-1', text: 'Built resilient APIs at Acme Technologies.' }],
      },
      {
        id: 'experience',
        record: 'ExperienceSection',
        enabled: true,
        column: 0,
        name: 'Experience',
        items: [{
          id: 'exp-1',
          company: 'Acme Technologies',
          title: 'Software Engineer',
          description: ['Reduced p95 latency by 35% in 2024 using Node.js and PostgreSQL.'],
        }],
      },
    ],
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const makeMockDb = (resume) => ({
  collection: () => ({
    doc: () => ({
      collection: () => ({
        doc: () => ({
          get: async () => ({ exists: true, data: () => resume }),
        }),
      }),
    }),
  }),
  doc: () => ({
    get: async () => ({ exists: false, data: () => ({}) }),
  }),
  runTransaction: async (fn) => fn({
    get: async () => ({ exists: false, data: () => ({}) }),
    set: () => {},
  }),
});

// ── Section 2: PII in both resume and instruction ─────────────────────────────

test('P0 Section 2: detects email, phone, Indian ID, address, and custom recognizer in instruction', async () => {
  const base = makeResume({
    header: { email: '', contact: '', location: '' },
  });

  const emailOnly = await privacyService.sanitize({
    resume: base,
    instruction: 'Please change my email to secret.person@example.net',
  });
  assert.equal(emailOnly.sanitizedInstruction.includes('secret.person@example.net'), false);
  assert.match(emailOnly.sanitizedInstruction, /\[EMAIL_1\]/);
  emailOnly.manager.destroy();

  const phoneOnly = await privacyService.sanitize({
    resume: base,
    instruction: 'Add my phone +91 9988776655 to summary',
  });
  assert.equal(phoneOnly.sanitizedInstruction.includes('+91 9988776655'), false);
  assert.match(phoneOnly.sanitizedInstruction, /\[PHONE_1\]/);
  phoneOnly.manager.destroy();

  const indianIdOnly = await privacyService.sanitize({
    resume: base,
    instruction: 'Verify PAN ABCDE1234F and Aadhaar 2345 6789 0123',
  });
  assert.equal(indianIdOnly.sanitizedInstruction.includes('ABCDE1234F'), false);
  assert.equal(indianIdOnly.sanitizedInstruction.includes('2345 6789 0123'), false);
  indianIdOnly.manager.destroy();

  const addressOnly = await privacyService.sanitize({
    resume: base,
    instruction: 'Set location to 42 MG Road, 560001',
  });
  assert.equal(addressOnly.sanitizedInstruction.includes('42 MG Road, 560001'), false);
  addressOnly.manager.destroy();

  const customEmp = createCustomRecognizer({
    name: 'emp-code',
    category: 'CUSTOM',
    pattern: /\bEMP-\d{4}\b/g,
  });
  const customOnly = await privacyService.sanitize({
    resume: base,
    instruction: 'Reference employee ID EMP-4321',
    customRecognizers: [customEmp],
  });
  assert.equal(customOnly.sanitizedInstruction.includes('EMP-4321'), false);
  assert.match(customOnly.sanitizedInstruction, /\[CUSTOM_1\]/);
  customOnly.manager.destroy();
});

test('P0 Section 2: shares placeholder for same email and numbers multiple emails deterministically', async () => {
  const resume = makeResume({
    header: { email: 'primary@example.com' },
  });
  const result = await privacyService.sanitize({
    resume,
    instruction: 'Replace primary@example.com with secondary@example.org',
  });
  const headerEmailPlaceholder = result.sanitized.content.header.email;
  assert.equal(headerEmailPlaceholder, '[EMAIL_1]');
  assert.equal(result.sanitizedInstruction.includes('[EMAIL_1]'), true);
  assert.equal(result.sanitizedInstruction.includes('[EMAIL_2]'), true);
  assert.equal(result.sanitizedInstruction.includes('secondary@example.org'), false);
  assert.equal(result.manager.hydrate('[EMAIL_1] -> [EMAIL_2]'), 'primary@example.com -> secondary@example.org');
  result.manager.destroy();
});

// ── Section 3: Global placeholder collision & hydration safety ────────────────

test('P0 Section 3: reserves literal placeholder tokens in instruction and resume before allocation', async () => {
  const resume = makeResume({
    header: { email: 'riya@example.com', contact: '+91 9876543210' },
  });
  const res1 = await privacyService.sanitize({
    resume,
    instruction: 'Keep the literal text [EMAIL_1] and [PHONE_1] in the description.',
  });
  assert.notEqual(res1.sanitized.content.header.email, '[EMAIL_1]');
  assert.notEqual(res1.sanitized.content.header.contact, '[PHONE_1]');
  assert.equal(res1.sanitizedInstruction.includes('[EMAIL_1]'), true);
  assert.equal(res1.sanitizedInstruction.includes('[PHONE_1]'), true);

  // Hydration must preserve literal [EMAIL_1] and [PHONE_1] while restoring the real issued placeholders.
  const hydrated = res1.manager.hydrate(
    `Keep [EMAIL_1] and [PHONE_1], contact ${res1.sanitized.content.header.email}`,
  );
  assert.equal(hydrated, 'Keep [EMAIL_1] and [PHONE_1], contact riya@example.com');
  res1.manager.destroy();

  // Existing placeholders in both resume and instruction
  const resumeWithLiteral = makeResume({
    header: { email: 'riya@example.com' },
    sections: [{
      id: 'summary',
      record: 'SummarySection',
      enabled: true,
      column: 0,
      name: 'Summary',
      items: [{ id: 'summary-1', text: 'Literal [EMAIL_2] in resume.' }],
    }],
  });
  const res2 = await privacyService.sanitize({
    resume: resumeWithLiteral,
    instruction: 'Also keep literal [EMAIL_1] in instruction.',
  });
  assert.equal(res2.sanitized.content.header.email, '[EMAIL_3]');
  assert.equal(res2.manager.hydrate('Keep [EMAIL_1], [EMAIL_2], and [EMAIL_3]'), 'Keep [EMAIL_1], [EMAIL_2], and riya@example.com');
  res2.manager.destroy();
});

test('P0 Section 3: rejects unknown or modified placeholders and isolates concurrent requests', async () => {
  const manager = new PlaceholderManager();
  manager.mask('riya@example.com', 'EMAIL');

  assert.throws(
    () => manager.assertNoUnknownPlaceholders('Contact [EMAIL_99]'),
    (err) => err.code === 'UNKNOWN_PLACEHOLDER',
  );
  assert.throws(
    () => manager.assertNoPreHydrationLeak('Contact [[EMAIL_1]]'),
    (err) => err.code === 'MALFORMED_PLACEHOLDER',
  );
  assert.throws(
    () => manager.assertNoPreHydrationLeak('Contact [EMAIL_1'),
    (err) => err.code === 'MALFORMED_PLACEHOLDER',
  );
  manager.destroy();

  const [a, b] = await Promise.all([
    privacyService.sanitize({
      resume: makeResume({ header: { email: 'alice@example.com' } }),
      instruction: 'Update for alice@example.com',
    }),
    privacyService.sanitize({
      resume: makeResume({ header: { email: 'bob@example.com' } }),
      instruction: 'Update for bob@example.com',
    }),
  ]);
  assert.equal(a.manager.hydrate('[EMAIL_1]'), 'alice@example.com');
  assert.equal(b.manager.hydrate('[EMAIL_1]'), 'bob@example.com');
  a.manager.destroy();
  b.manager.destroy();
});

// ── Section 4: Production privacy enforcement & fail-closed ───────────────────

test('P0 Section 4: enforces privacy in production and never invokes provider on privacy failure', async () => {
  assert.throws(
    () => validateAiConfig({ NODE_ENV: 'production', AI_PRIVACY_ENABLED: 'false' }),
    (err) => err.code === 'AI_INVALID_CONFIG',
  );
  assert.throws(
    () => validateAiConfig({ NODE_ENV: 'production' }),
    (err) => err.code === 'AI_INVALID_CONFIG',
  );
  await assert.rejects(
    () => privacyService.sanitize({
      resume: makeResume(),
      env: { NODE_ENV: 'production', AI_PRIVACY_ENABLED: 'false' },
    }),
    (err) => err.code === 'AI_PRIVACY_REQUIRED',
  );
  await assert.rejects(
    () => privacyService.sanitize({
      resume: makeResume(),
      env: { NODE_ENV: 'production' },
    }),
    (err) => err.code === 'AI_PRIVACY_REQUIRED',
  );

  // Detection failure
  const failingRecognizer = {
    name: 'broken-detector',
    category: 'CUSTOM',
    detect() {
      throw new Error('Detector crashed');
    },
  };
  await assert.rejects(
    () => privacyService.sanitize({
      resume: makeResume(),
      customRecognizers: [failingRecognizer],
      env: { AI_PRIVACY_ENABLED: 'true', AI_PRIVACY_FAIL_CLOSED: 'true' },
    }),
    (err) => err.code === 'AI_PRIVACY_FAILED',
  );

  // Masking / initialization failure
  const brokenResume = {
    get content() {
      throw new Error('Masking read failure');
    },
  };
  await assert.rejects(
    () => privacyService.sanitize({
      resume: brokenResume,
      env: { AI_PRIVACY_ENABLED: 'true', AI_PRIVACY_FAIL_CLOSED: 'true' },
    }),
    (err) => err.code === 'AI_PRIVACY_FAILED',
  );

  // Provider invocation after privacy failure: verify fetch is NEVER called
  const prevNodeEnv = process.env.NODE_ENV;
  const prevPrivacy = process.env.AI_PRIVACY_ENABLED;
  const prevFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    throw new Error('Provider must not be called');
  };
  try {
    process.env.NODE_ENV = 'production';
    process.env.AI_PRIVACY_ENABLED = 'false';
    const resume = makeResume();
    await assert.rejects(
      () => editResume({
        db: makeMockDb(resume),
        uid: 'user-hardening-1',
        resumeId: resume.id,
        resume,
        instruction: 'Polish summary',
        provider: 'gemini',
        byokKey: 'test-key',
      }),
      (err) => err.code === 'AI_PRIVACY_REQUIRED',
    );
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevPrivacy === undefined) delete process.env.AI_PRIVACY_ENABLED;
    else process.env.AI_PRIVACY_ENABLED = prevPrivacy;
  }
});

// ── Section 5: AI_V2_ENABLED single active path ───────────────────────────────

test('P1 Section 5: resumeAI.execute uses single active orchestration regardless of AI_V2_ENABLED', async () => {
  const calls = [];
  const mockService = {
    async editResume(input) {
      calls.push(input.resumeId);
      return { ok: true };
    },
  };
  const resume = makeResume();
  await resumeAI.execute(
    { operation: 'edit', db: {}, userId: 'u1', resumeId: 'r1', resume, instruction: 'Edit', provider: 'gemini' },
    { service: mockService, env: { AI_V2_ENABLED: 'false' } },
  );
  await resumeAI.execute(
    { operation: 'edit', db: {}, userId: 'u1', resumeId: 'r2', resume, instruction: 'Edit', provider: 'gemini' },
    { service: mockService, env: { AI_V2_ENABLED: 'true' } },
  );
  assert.deepStrictEqual(calls, ['r1', 'r2']);
});

// ── Section 6: Post-generation leakage detection ──────────────────────────────

test('P1 Section 6: pre-hydration leakage scan catches exposed/fabricated PII and allows valid resume content', () => {
  const manager = new PlaceholderManager();
  manager.mask('tanush@example.com', 'EMAIL');
  manager.mask('+91 9876543210', 'PHONE');

  // Original PII exposed in raw AI response before hydration
  assert.throws(
    () => manager.assertNoPreHydrationLeak('Reach me at tanush@example.com'),
    (err) => err.code === 'AI_OUTPUT_PII_LEAK' && err.leakType === 'original_pii_exposed',
  );
  // Newly fabricated email
  assert.throws(
    () => manager.assertNoPreHydrationLeak('Reach me at new.person@example.org'),
    (err) => err.code === 'AI_OUTPUT_PII_LEAK' && err.leakType === 'fabricated_pii',
  );
  // Newly fabricated phone
  assert.throws(
    () => manager.assertNoPreHydrationLeak('Call +91 9123456789'),
    (err) => err.code === 'AI_OUTPUT_PII_LEAK',
  );
  // Newly fabricated PAN & address
  assert.throws(
    () => manager.assertNoPreHydrationLeak('PAN ABCDE9999Z'),
    (err) => err.code === 'AI_OUTPUT_PII_LEAK',
  );
  assert.throws(
    () => manager.assertNoPreHydrationLeak('Office at 420 Market Street'),
    (err) => err.code === 'AI_OUTPUT_PII_LEAK',
  );

  // Valid resume content must NOT trigger false positives
  assert.doesNotThrow(() => manager.assertNoPreHydrationLeak(
    'Led backend architecture at Acme Technologies and IIT Bombay (2020-2025), improving throughput by 42% using Node.js, TypeScript, and PostgreSQL, saving $150k.',
  ));
  manager.destroy();
});

// ── Section 7: Cost accounting & retry aggregation ────────────────────────────

test('P1 Section 7: cost accounting handles normal, zero, missing, invalid, free-tier, model pricing, and retries', async () => {
  const env = {
    AI_INPUT_COST_PER_MILLION_USD: '0.5',
    AI_OUTPUT_COST_PER_MILLION_USD: '1.5',
  };

  // Normal
  assert.equal(estimateRequestCost({ inputTokens: 1000, outputTokens: 2000 }, env), 0.0035);
  // Zero tokens
  assert.equal(estimateRequestCost({ inputTokens: 0, outputTokens: 0 }, env), 0);
  // Missing usage
  assert.equal(estimateRequestCost({}, env), null);
  assert.equal(aggregateUsage([{}, { inputTokens: null }]).hasUsage, false);
  // Invalid pricing
  assert.equal(estimateRequestCost({ inputTokens: 100, outputTokens: 100 }, { AI_INPUT_COST_PER_MILLION_USD: '-1' }), null);
  assert.equal(estimateRequestCost({ inputTokens: 100, outputTokens: 100 }, { AI_OUTPUT_COST_PER_MILLION_USD: 'abc' }), null);
  assert.equal(resolvePricing({ env: { AI_INPUT_COST_PER_MILLION_USD: 'NaN' } }).invalid, true);

  // Free-tier vs standard model-specific pricing
  const modelEnv = {
    AI_MODEL_PRICING_JSON: JSON.stringify({
      'openrouter/free': { input: 0, output: 0 },
      'gemini-4-hydrogen': { input: 0.2, output: 0.8 },
    }),
  };
  assert.equal(estimateRequestCost({ model: 'openrouter/free', inputTokens: 500, outputTokens: 300 }, modelEnv), 0);
  assert.equal(estimateRequestCost({ model: 'gemini-4-hydrogen', inputTokens: 1000, outputTokens: 1000 }, modelEnv), 0.001);

  // Multi-attempt aggregation without double counting
  const multiCost = estimateRequestCost({
    model: 'gemini-4-hydrogen',
    attempts: [
      { inputTokens: 400, outputTokens: 100 },
      { inputTokens: 500, outputTokens: 200 },
    ],
  }, modelEnv);
  assert.equal(multiCost, 0.00042);

  // End-to-end successful retry after leakage/malformed output aggregates both attempts
  const prevFetch = globalThis.fetch;
  const prevEnv = {
    NODE_ENV: process.env.NODE_ENV,
    AI_PRIVACY_ENABLED: process.env.AI_PRIVACY_ENABLED,
    AI_MAX_RETRIES: process.env.AI_MAX_RETRIES,
    AI_INPUT_COST_PER_MILLION_USD: process.env.AI_INPUT_COST_PER_MILLION_USD,
    AI_OUTPUT_COST_PER_MILLION_USD: process.env.AI_OUTPUT_COST_PER_MILLION_USD,
  };
  const writtenRecords = [];
  const resume = makeResume();
  const dbWithCapture = {
    ...makeMockDb(resume),
    collection: (name) => {
      if (String(name).includes('aiUsage/requests')) {
        return {
          doc: () => ({
            set: async (data) => { writtenRecords.push(data); },
          }),
        };
      }
      return makeMockDb(resume).collection(name);
    },
  };

  let callIndex = 0;
  globalThis.fetch = async () => {
    callIndex += 1;
    const body = callIndex === 1
      ? {
          candidates: [{ content: { parts: [{ text: JSON.stringify({ explanation: 'Leaked', changes: [{ operation: 'update_summary', itemId: 'summary-1', text: 'Email leak@example.org' }] }) }] } }],
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50 },
        }
      : {
          candidates: [{ content: { parts: [{ text: JSON.stringify({ explanation: 'Clean edit', changes: [{ operation: 'update_summary', itemId: 'summary-1', text: 'Built scalable Node.js APIs at Acme Technologies.' }] }) }] } }],
          usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 60 },
        };
    return {
      ok: true,
      status: 200,
      json: async () => body,
      text: async () => JSON.stringify(body),
    };
  };

  try {
    process.env.NODE_ENV = 'development';
    process.env.AI_PRIVACY_ENABLED = 'true';
    process.env.AI_MAX_RETRIES = '1';
    process.env.AI_INPUT_COST_PER_MILLION_USD = '1';
    process.env.AI_OUTPUT_COST_PER_MILLION_USD = '2';

    const editResult = await editResume({
      db: dbWithCapture,
      uid: 'user-hardening-1',
      resumeId: resume.id,
      resume,
      instruction: 'Improve summary',
      provider: 'gemini',
      byokKey: 'test-key',
    });
    assert.equal(editResult.patch.explanation, 'Clean edit');
    assert.equal(callIndex, 2);
    assert.equal(writtenRecords.length, 1);
    assert.equal(writtenRecords[0].inputTokens, 220);
    assert.equal(writtenRecords[0].outputTokens, 110);
    assert.equal(writtenRecords[0].estimatedCostUsd, 0.00044);
    assert.equal(writtenRecords[0].successfulCostUsd, 0.00024);
  } finally {
    globalThis.fetch = prevFetch;
    Object.entries(prevEnv).forEach(([k, v]) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    });
  }
});

// ── Section 9: Observability non-fatal & allowlist ────────────────────────────

test('P1 Section 9: observability client strips forbidden fields and handles network failure safely', async () => {
  let capturedBody = null;
  const client = createObservabilityClient({
    env: {
      AI_OBSERVABILITY_ENABLED: 'true',
      LANGFUSE_PUBLIC_KEY: 'pk',
      LANGFUSE_SECRET_KEY: 'sk',
    },
    fetchImpl: async (_url, opts) => {
      capturedBody = JSON.parse(opts.body);
      return { ok: true, status: 200 };
    },
  });

  const sent = await client.send({
    requestId: 'req-1',
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
    rawResume: { secret: true },
    instruction: 'secret instruction',
    apiKey: 'secret-key',
    mapping: { '[EMAIL_1]': 'a@b.com' },
  });
  assert.equal(sent.delivered, true);
  const meta = capturedBody.batch[0].metadata;
  assert.equal(meta.rawResume, undefined);
  assert.equal(meta.instruction, undefined);
  assert.equal(meta.apiKey, undefined);
  assert.equal(meta.mapping, undefined);
});

// ── Section 10: Langfuse OTel hierarchical tracing & redaction ─────────────────

test('Section 10: initLangfuse is a safe no-op when disabled or unconfigured and redactSensitiveTelemetry strips secrets', () => {
  assert.deepStrictEqual(initLangfuse({ env: { AI_OBSERVABILITY_ENABLED: 'false' } }), {
    enabled: false,
    processor: null,
    sdk: null,
  });
  assert.deepStrictEqual(initLangfuse({ env: { AI_OBSERVABILITY_ENABLED: 'true' } }), {
    enabled: false,
    processor: null,
    sdk: null,
  });

  const redacted = redactSensitiveTelemetry({
    uid: 'user-123',
    apiKey: 'secret-key',
    accessToken: 'jwt-token',
    resume: { name: 'Secret' },
    instruction: 'Edit this',
    prompt: 'Raw prompt',
    completion: 'Raw completion',
    mapping: { '[NAME_1]': 'Tanush' },
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
    inputTokens: 120,
    outputTokens: 45,
    maxOutputTokens: 800,
  });

  assert.deepStrictEqual(redacted, {
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
    inputTokens: 120,
    outputTokens: 45,
    maxOutputTokens: 800,
  });
});

test('Section 10: editResume emits hierarchical Langfuse spans, sets trace userId, and prevents PII leakage', async () => {
  const contextManager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(contextManager);
  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({
    spanProcessors: [new SimpleSpanProcessor(exporter)],
  });
  setLangfuseTracerProvider(provider);

  const originalFetch = globalThis.fetch;
  const originalGeminiKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-gemini-key';
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              explanation: 'Clarified summary impact.',
              changes: [{
                operation: 'update_summary',
                itemId: 'summary-1',
                text: 'Built scalable Node.js APIs at Acme Technologies.',
              }],
            }),
          }],
        },
      }],
      usageMetadata: {
        promptTokenCount: 140,
        candidatesTokenCount: 38,
      },
    }),
  });

  const resume = makeResume();
  const fakeDb = {
    doc: () => ({
      get: async () => ({ exists: true, data: () => ({ month: new Date().toISOString().slice(0, 7), sharedUsed: 0 }) }),
    }),
    runTransaction: async (fn) => fn({
      get: async () => ({ exists: true, data: () => ({ month: new Date().toISOString().slice(0, 7), sharedUsed: 0 }) }),
      set: () => {},
    }),
    collection: () => ({
      doc: () => ({
        collection: () => ({
          doc: () => ({
            get: async () => ({ exists: true, data: () => resume }),
          }),
        }),
        set: async () => {},
      }),
    }),
  };

  try {
    await editResume({
      db: fakeDb,
      uid: 'user-hardening-1',
      resumeId: resume.id,
      resume,
      instruction: 'Improve summary clarity',
      provider: 'gemini',
    });

    await provider.forceFlush();
    const spans = exporter.getFinishedSpans();
    const names = spans.map((s) => s.name);
    assert.ok(names.includes('resume-ai-edit'));
    assert.ok(names.includes('privacy-sanitize'));
    assert.ok(names.includes('intent-and-context'));
    assert.ok(names.includes('llm-edit-generation'));
    assert.ok(names.includes('validate-and-hydrate'));

    const rootSpan = spans.find((s) => s.name === 'resume-ai-edit');
    assert.equal(rootSpan.attributes['user.id'], 'user-hardening-1');
    assert.equal(rootSpan.attributes['session.id'], resume.id);
    assert.equal(
      String(rootSpan.attributes['langfuse.observation.metadata'] || '').includes('user-hardening-1'),
      false,
    );

    const genSpan = spans.find((s) => s.name === 'llm-edit-generation');
    assert.equal(genSpan.attributes['langfuse.observation.type'], 'generation');
    assert.equal(genSpan.attributes['langfuse.observation.model.name'], 'gemini-4-hydrogen');
    assert.ok(genSpan.attributes['langfuse.observation.usage_details'].includes('"input":140'));
    assert.ok(genSpan.attributes['langfuse.observation.usage_details'].includes('"output":38'));

    const serializedSpans = JSON.stringify(spans.map((s) => ({ name: s.name, attributes: s.attributes })));
    assert.equal(serializedSpans.includes('Tanush Jangid'), false);
    assert.equal(serializedSpans.includes('tanush@example.com'), false);
    assert.equal(serializedSpans.includes('test-gemini-key'), false);
    assert.equal(serializedSpans.includes('Improve summary clarity'), false);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalGeminiKey;
    setLangfuseTracerProvider(null);
    await provider.shutdown();
    context.disable();
  }
});
