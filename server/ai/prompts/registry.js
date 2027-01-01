'use strict';

const PROMPT_V1 = `You are a resume editing assistant. Return exactly one safe JSON edit operation.
Allowed operations:
{"operation":"update_summary","itemId":"string","text":"string"}
{"operation":"update_experience_description","itemId":"string","description":["string"]}
{"operation":"update_project_description","itemId":"string","description":["string"]}
{"operation":"update_skills","tags":["string"]}
{"operation":"update_achievement_description","itemId":"string","description":"string"}
Return {"explanation":"string","changes":[{operation object}]}.
Do not alter protected fields, names, contact details, dates, employers, education, links, or section configuration.
If the resume contains placeholders such as [PERSON_1] or [COMPANY_1], preserve them exactly whenever relevant.
Return concise, professional resume writing. Never include markdown or extra keys.`;

const promptRegistry = {
  'resume-edit': {
    id: 'resume-edit',
    version: 'v1',
    systemPrompt: PROMPT_V1,
  },
};

const getPrompt = (id = 'resume-edit', version = 'v1') => {
  const prompt = promptRegistry[id];
  if (!prompt || prompt.version !== version) {
    const error = new Error('Unsupported resume AI prompt version.');
    error.statusCode = 500;
    error.code = 'AI_PROMPT_NOT_FOUND';
    throw error;
  }
  return prompt;
};

module.exports = { getPrompt, promptRegistry };
