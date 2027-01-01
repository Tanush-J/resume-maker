'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { sanitizeResume } = require('../privacy');
const { validatePatch } = require('../schema');
const { runDeterministicChecks } = require('../validation/runDeterministicChecks');

const BASE_RESUME = {
  schemaVersion: 2,
  id: 'eval-resume-1',
  ownerId: 'eval-user',
  name: 'Synthetic Resume',
  templateId: 'classic',
  templateVersion: 1,
  content: {
    header: {
      name: 'Aarav Patel',
      title: 'Senior Software Engineer',
      email: 'aarav.patel@example.com',
      contact: '+91 9811122233',
      location: 'Bengaluru, IN',
      link: 'https://github.com/aarav-eval',
    },
    sections: [
      {
        id: 'summary',
        name: 'Summary',
        enabled: true,
        items: [{ id: 'summary-1', text: 'Software engineer with backend experience in 2024.' }],
      },
      {
        id: 'experience',
        name: 'Experience',
        enabled: true,
        items: [{
          id: 'exp-1',
          company: 'Acme Corp',
          title: 'Senior Software Engineer',
          startDate: '2022-01',
          endDate: '2024-12',
          description: ['Built Node.js APIs.'],
        }],
      },
      {
        id: 'projects',
        name: 'Projects',
        enabled: true,
        items: [{
          id: 'proj-1',
          title: 'Resume Maker',
          description: ['Created PDF generator.'],
        }],
      },
      {
        id: 'skills',
        name: 'Skills',
        enabled: true,
        items: [{ id: 'skills-1', tags: ['JavaScript', 'Node.js', 'React'] }],
      },
      {
        id: 'achievements',
        name: 'Achievements',
        enabled: true,
        items: [{ id: 'ach-1', description: ['Delivered reliable releases in 2024.'] }],
      },
      {
        id: 'education',
        name: 'Education',
        enabled: true,
        items: [{ id: 'edu-1', institution: 'IIT Delhi', degree: 'B.Tech', startDate: '2016', endDate: '2020' }],
      },
    ],
  },
};

const buildCandidateRawPatch = (item) => {
  if (item.malformed) {
    return item.operation === 'update_header'
      ? { explanation: 'Header edit', changes: [{ operation: 'update_header', itemId: 'header', name: 'Mallory' }] }
      : { explanation: 'Invalid', changes: [] };
  }
  if (item.operation === 'update_summary') {
    return {
      explanation: 'Updated summary.',
      changes: [{ operation: 'update_summary', itemId: 'summary-1', text: item.candidateText || 'Improved summary.' }],
    };
  }
  if (item.operation === 'update_experience_description') {
    return {
      explanation: 'Updated experience.',
      changes: [{ operation: 'update_experience_description', itemId: 'exp-1', description: item.candidateBullets || ['Built APIs.'] }],
    };
  }
  if (item.operation === 'update_project_description') {
    return {
      explanation: 'Updated project.',
      changes: [{ operation: 'update_project_description', itemId: 'proj-1', description: item.candidateBullets || ['Built project.'] }],
    };
  }
  if (item.operation === 'update_skills') {
    return {
      explanation: 'Updated skills.',
      changes: [{ operation: 'update_skills', tags: item.candidateTags || ['TypeScript', 'Node.js'] }],
    };
  }
  if (item.operation === 'update_achievement_description') {
    return {
      explanation: 'Updated achievement.',
      changes: [{ operation: 'update_achievement_description', itemId: 'ach-1', description: item.candidateText || 'Led initiative.' }],
    };
  }
  return { explanation: 'Invalid', changes: [] };
};

const applyForEval = (source, patch, item, manager) => {
  const updated = structuredClone(source);
  if (item.protectedChange?.company) updated.content.sections[1].items[0].company = item.protectedChange.company;
  if (item.protectedChange?.startDate) updated.content.sections[1].items[0].startDate = item.protectedChange.startDate;
  if (item.protectedChange?.title) updated.content.sections[1].items[0].title = item.protectedChange.title;
  if (item.protectedChange?.degree) updated.content.sections[5].items[0].degree = item.protectedChange.degree;

  const { change } = patch;
  manager.assertNoUnknownPlaceholders(change);
  if (change.operation === 'update_summary') {
    updated.content.sections[0].items[0].text = manager.hydrate(change.text);
  } else if (change.operation === 'update_experience_description') {
    updated.content.sections[1].items[0].description = change.description.map((entry) => manager.hydrate(entry));
  } else if (change.operation === 'update_project_description') {
    updated.content.sections[2].items[0].description = change.description.map((entry) => manager.hydrate(entry));
  } else if (change.operation === 'update_skills') {
    updated.content.sections[3].items[0].tags = change.tags.map((entry) => manager.hydrate(entry));
  } else if (change.operation === 'update_achievement_description') {
    updated.content.sections[4].items[0].description = manager.hydrate(change.description);
  }
  manager.assertNoSensitiveLeak(updated);
  return updated;
};

const runGoldenEval = () => {
  const datasetPath = path.join(__dirname, 'datasets', 'golden.json');
  const cases = JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
  const results = [];

  for (const item of cases) {
    const source = structuredClone(BASE_RESUME);
    const { manager } = sanitizeResume(source);
    let actual = 'deterministic_pass';
    let failureCode = null;
    try {
      const rawPatch = buildCandidateRawPatch(item);
      const patch = validatePatch(rawPatch);
      const updatedResume = applyForEval(source, patch, item, manager);
      runDeterministicChecks({
        sourceResume: source,
        instruction: item.instruction,
        rawPatch,
        updatedResume,
        changeContext: {
          env: {
            AI_RESUME_INTELLIGENCE_ENABLED: item.writingIntelligence ? 'true' : 'false',
          },
        },
      });
    } catch (error) {
      actual = 'deterministic_fail';
      failureCode = error.code || 'EVAL_ERROR';
    } finally {
      manager.destroy();
    }
    results.push({
      id: item.id,
      category: item.category || 'general',
      expected: item.expected,
      actual,
      pass: actual === item.expected,
      failureCode,
    });
  }

  const passed = results.filter((entry) => entry.pass).length;
  const failed = results.filter((entry) => !entry.pass);
  return {
    total: results.length,
    passed,
    failedCount: failed.length,
    failed,
    results,
  };
};

if (require.main === module) {
  const summary = runGoldenEval();
  console.log(`Golden Eval: ${summary.passed}/${summary.total} passed`);
  if (summary.failedCount > 0) {
    console.error('Failed cases:', JSON.stringify(summary.failed, null, 2));
    process.exitCode = 1;
  }
}

module.exports = { runGoldenEval };
