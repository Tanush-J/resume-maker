'use strict';

const { emailRecognizer } = require('./email');
const { phoneRecognizer } = require('./phone');
const { panRecognizer, aadhaarRecognizer, passportRecognizer } = require('./indianIdentifiers');
const { addressRecognizer } = require('./address');
const { createCustomRecognizer } = require('./custom');

const urlRecognizer = createCustomRecognizer({
  name: 'url',
  category: 'URL',
  pattern: /\bhttps?:\/\/[^\s,;]+/gi,
});

const DEFAULT_RECOGNIZERS = Object.freeze([
  emailRecognizer,
  phoneRecognizer,
  urlRecognizer,
  panRecognizer,
  aadhaarRecognizer,
  passportRecognizer,
  addressRecognizer,
]);

module.exports = {
  DEFAULT_RECOGNIZERS,
  aadhaarRecognizer,
  addressRecognizer,
  createCustomRecognizer,
  emailRecognizer,
  panRecognizer,
  passportRecognizer,
  phoneRecognizer,
  urlRecognizer,
};
