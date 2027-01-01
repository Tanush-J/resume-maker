'use strict';

const VAGUE_TERMS = ['responsible for', 'helped', 'worked on', 'various', 'duties'];
const OVERUSED_VERBS = ['managed', 'developed', 'worked', 'helped'];
const ACTION_VERBS = ['architected', 'built', 'created', 'designed', 'drove', 'implemented', 'improved', 'launched', 'led', 'reduced', 'scaled'];
const TECHNICAL_ALLOWLIST = new Set([
  'javascript', 'typescript', 'nodejs', 'react', 'nextjs', 'python', 'java', 'kubernetes',
  'docker', 'postgresql', 'mongodb', 'graphql', 'rest', 'api', 'aws', 'azure', 'gcp',
]);

const runWritingRules = (values) => {
  const textValues = (Array.isArray(values) ? values : [values])
    .filter((value) => typeof value === 'string');
  const violations = [];

  for (const text of textValues) {
    if (text.length > 1000) violations.push('BULLET_TOO_LONG');
    const lower = text.toLowerCase();
    for (const term of VAGUE_TERMS) {
      if (lower.includes(term)) violations.push(`VAGUE_TERM:${term}`);
    }
    const words = lower.match(/[a-z][a-z'-]*/g) || [];
    for (let index = 1; index < words.length; index += 1) {
      if (words[index] === words[index - 1] && !TECHNICAL_ALLOWLIST.has(words[index])) {
        violations.push(`REPEATED_WORD:${words[index]}`);
      }
    }
  }

  const allText = textValues.join(' ').toLowerCase();
  for (const verb of OVERUSED_VERBS) {
    const count = (allText.match(new RegExp(`\\b${verb}\\b`, 'g')) || []).length;
    if (count >= 4) violations.push(`OVERUSED_VERB:${verb}`);
  }

  for (const text of textValues) {
    const words = (text.toLowerCase().match(/[a-z][a-z0-9+#.-]*/g) || []);
    const actionVerbCount = words.filter((word) => ACTION_VERBS.includes(word)).length;
    if (text.length > 0 && actionVerbCount === 0 && words.length >= 8) {
      violations.push('NO_ACTION_VERB');
    }
    if (words.length > 22) violations.push('BULLET_TOO_DENSE');
  }

  const unique = new Set(textValues.map((text) => text.trim().toLowerCase()).filter(Boolean));
  if (textValues.length > 1 && unique.size !== textValues.length) {
    violations.push('DUPLICATE_CONTENT');
  }

  return {
    pass: violations.length === 0,
    violations: [...new Set(violations)],
  };
};

module.exports = { ACTION_VERBS, TECHNICAL_ALLOWLIST, runWritingRules };
