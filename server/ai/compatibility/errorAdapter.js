'use strict';

const adaptAiError = (error, fallbackCode, fallbackMessage) => {
  const adapted = new Error(error?.message || fallbackMessage);
  adapted.statusCode = error?.statusCode || 500;
  adapted.code = error?.code || fallbackCode;
  return adapted;
};

module.exports = { adaptAiError };
