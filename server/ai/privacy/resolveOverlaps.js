'use strict';

const DEFAULT_PRIORITY = Object.freeze({
  PAN: 8,
  AADHAAR: 8,
  PASSPORT: 8,
  EMAIL: 7,
  PHONE: 6,
  URL: 5,
  ADDRESS: 4,
  CUSTOM: 4,
  NAME: 3,
  PERSON: 3,
});

const resolveOverlappingDetections = (detections, priorityMap = DEFAULT_PRIORITY) =>
  [...detections]
    .filter((entry) => entry && Number.isInteger(entry.start) && Number.isInteger(entry.end) && entry.end > entry.start)
    .sort((left, right) => {
      if (left.start !== right.start) return left.start - right.start;
      const priorityDifference = (priorityMap[right.category] || 1) - (priorityMap[left.category] || 1);
      return priorityDifference || (right.end - left.end);
    })
    .reduce((accepted, candidate) => {
      const overlaps = accepted.some((entry) =>
        candidate.start < entry.end && candidate.end > entry.start
      );
      if (!overlaps) accepted.push(candidate);
      return accepted;
    }, []);

module.exports = { DEFAULT_PRIORITY, resolveOverlappingDetections };
