'use strict';

const { createCustomRecognizer } = require('./custom');

const emailRecognizer = createCustomRecognizer({
  name: 'email',
  category: 'EMAIL',
  pattern: /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/gi,
});

module.exports = { emailRecognizer };
