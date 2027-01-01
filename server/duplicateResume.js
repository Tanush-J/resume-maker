'use strict';

const MAX_RESUME_NAME_LENGTH = 30;

const httpError = (status, message) => {
  const err = new Error(message);
  err.statusCode = status;
  return err;
};

/**
 * Formats a duplicated resume name ("Copy of <name>") while respecting
 * the 30-character maximum resume name length.
 */
const formatDuplicateName = (originalName) => {
  const baseName =
    typeof originalName === 'string' && originalName.trim()
      ? originalName.trim()
      : 'Untitled Resume';
  const candidate = `Copy of ${baseName}`;
  if (candidate.length <= MAX_RESUME_NAME_LENGTH) {
    return candidate;
  }
  return candidate.slice(0, MAX_RESUME_NAME_LENGTH).trimEnd();
};

/**
 * Duplicates a resume owned by `userId` (derived strictly from the verified
 * Firebase ID token, never from the client payload).
 */
const duplicateResumeForUser = async ({
  db,
  userId,
  resumeId,
  now = new Date().toISOString(),
}) => {
  if (!userId || typeof userId !== 'string') {
    throw httpError(401, 'Authenticated user ID is required.');
  }
  if (!resumeId || typeof resumeId !== 'string') {
    throw httpError(400, 'Resume ID is required.');
  }

  const resumesCollection = db.collection('users').doc(userId).collection('resumes');
  const sourceSnapshot = await resumesCollection.doc(resumeId).get();

  if (!sourceSnapshot.exists) {
    throw httpError(404, 'Resume not found.');
  }

  const sourceResume = sourceSnapshot.data();
  if (!sourceResume || sourceResume.ownerId !== userId) {
    throw httpError(403, 'Resume ownership mismatch.');
  }

  const newDocRef = resumesCollection.doc();
  const duplicatedResume = {
    ...sourceResume,
    id: newDocRef.id,
    ownerId: userId,
    name: formatDuplicateName(sourceResume.name),
    createdAt: now,
    updatedAt: now,
  };

  await newDocRef.set(duplicatedResume);
  return duplicatedResume;
};

module.exports = {
  MAX_RESUME_NAME_LENGTH,
  formatDuplicateName,
  duplicateResumeForUser,
};
