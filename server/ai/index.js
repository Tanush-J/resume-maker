'use strict';

const { executeResumeAI } = require('./application/executeResumeAI');

const resumeAI = {
  execute: executeResumeAI,
};

module.exports = { resumeAI };
