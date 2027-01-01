'use strict';

const { JUDGE_RUBRIC } = require('./rubric');

const isJudgeEnabled = (env = process.env) =>
  String(env.AI_JUDGE_ENABLED || 'false').trim().toLowerCase() === 'true';

const parseJudgeResponse = (text) => {
  let parsed;
  try {
    parsed = typeof text === 'string' ? JSON.parse(text) : text;
  } catch {
    const match = String(text || '').match(/\{[\s\S]*\}/);
    if (!match) throw new Error('Judge returned invalid JSON.');
    parsed = JSON.parse(match[0]);
  }
  if (!parsed || typeof parsed !== 'object' || typeof parsed.pass !== 'boolean') {
    throw new Error('Judge returned an invalid response.');
  }
  if (!parsed.scores || typeof parsed.scores !== 'object') {
    throw new Error('Judge scores are missing.');
  }
  if (typeof parsed.rationale !== 'string') parsed.rationale = '';
  return parsed;
};

const runJudge = async ({ provider, sourceResume, instruction, patch, providerImpl, env = process.env }) => {
  if (!isJudgeEnabled(env)) return { enabled: false, pass: true, scores: null };
  if (!providerImpl) throw new Error('A judge provider is required when judging is enabled.');

  const judgePrompt = `Evaluate this resume edit. Return only JSON with pass, scores, and rationale.
Rubric criteria: ${JUDGE_RUBRIC.criteria.join(', ')}.
Use scores from 0 to 1. A judge cannot verify real-world facts or override deterministic safety failures.
Source and patch may contain placeholders; preserve and score placeholder integrity.
JSON shape: ${JSON.stringify(JUDGE_RUBRIC.outputShape)}

INSTRUCTION:
${instruction}

PATCH:
${JSON.stringify(patch)}

SOURCE_RESUME:
${JSON.stringify(sourceResume)}`;

  const result = await providerImpl.generateEdit({
    systemPrompt: judgePrompt,
    resume: {},
    instruction: 'Return the structured judge result only.',
  });
  const parsed = parseJudgeResponse(result.text);
  const scores = JUDGE_RUBRIC.criteria.reduce((output, criterion) => {
    const score = Number(parsed.scores[criterion]);
    output[criterion] = Number.isFinite(score)
      ? Math.min(1, Math.max(0, score))
      : 0;
    return output;
  }, {});
  const pass = parsed.pass
    && JUDGE_RUBRIC.criteria.every((criterion) => scores[criterion] >= 0.6);
  return { enabled: true, pass, scores, rationale: parsed.rationale, provider };
};

module.exports = { isJudgeEnabled, parseJudgeResponse, runJudge };
