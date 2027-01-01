'use strict';

const createCustomRecognizer = ({ name = 'custom', category = 'CUSTOM', pattern, validate }) => {
  if (!(pattern instanceof RegExp)) {
    throw new Error('Custom recognizer requires a RegExp pattern.');
  }
  return {
    name,
    category,
    detect(text) {
      if (typeof text !== 'string' || !text) return [];
      const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
      const regex = new RegExp(pattern.source, flags);
      const detections = [];
      let match;
      while ((match = regex.exec(text)) !== null) {
        if (typeof validate === 'function' && !validate(match[0], text, match.index)) {
          if (match[0].length === 0) regex.lastIndex += 1;
          continue;
        }
        detections.push({
          start: match.index,
          end: match.index + match[0].length,
          category,
          text: match[0],
          recognizer: name,
        });
        if (match[0].length === 0) regex.lastIndex += 1;
      }
      return detections;
    },
  };
};

module.exports = { createCustomRecognizer };
