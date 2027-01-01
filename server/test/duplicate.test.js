'use strict';

const test = require('node:test');
const assert = require('node:assert');

const {
  MAX_RESUME_NAME_LENGTH,
  formatDuplicateName,
  duplicateResumeForUser,
} = require('../duplicateResume');

const createMockDb = (initialDocs = {}) => {
  const store = new Map(Object.entries(initialDocs));
  let counter = 1;

  return {
    store,
    collection(usersCol) {
      assert.equal(usersCol, 'users');
      return {
        doc(userId) {
          return {
            collection(resumesCol) {
              assert.equal(resumesCol, 'resumes');
              return {
                doc(resumeId) {
                  const id = resumeId || `generated-id-${counter++}`;
                  const key = `${userId}/${id}`;
                  return {
                    id,
                    async get() {
                      if (!store.has(key)) {
                        return { exists: false, data: () => undefined };
                      }
                      return { exists: true, data: () => store.get(key) };
                    },
                    async set(data) {
                      store.set(key, data);
                    },
                  };
                },
              };
            },
          };
        },
      };
    },
  };
};

test('formatDuplicateName prefixes "Copy of " and caps at MAX_RESUME_NAME_LENGTH', () => {
  assert.equal(formatDuplicateName('My Resume'), 'Copy of My Resume');
  assert.equal(formatDuplicateName(''), 'Copy of Untitled Resume');
  assert.equal(formatDuplicateName(undefined), 'Copy of Untitled Resume');

  const longName = 'Senior Software Engineer Resume 2026';
  const formatted = formatDuplicateName(longName);
  assert.ok(formatted.length <= MAX_RESUME_NAME_LENGTH);
  assert.ok(formatted.startsWith('Copy of '));
});

test('duplicateResumeForUser creates a new resume owned by authenticated userId', async () => {
  const sourceResume = {
    schemaVersion: 2,
    id: 'orig-1',
    ownerId: 'auth-user-1',
    name: 'Backend Engineer',
    templateId: 'classic',
    templateVersion: 1,
    content: { header: { name: 'Ada' }, sections: [] },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
  };
  const db = createMockDb({ 'auth-user-1/orig-1': sourceResume });

  const duplicated = await duplicateResumeForUser({
    db,
    userId: 'auth-user-1',
    resumeId: 'orig-1',
    now: '2027-01-02T00:00:00.000Z',
  });

  assert.notEqual(duplicated.id, 'orig-1');
  assert.equal(duplicated.ownerId, 'auth-user-1');
  assert.equal(duplicated.name, 'Copy of Backend Engineer');
  assert.equal(duplicated.createdAt, '2027-01-02T00:00:00.000Z');
  assert.equal(duplicated.updatedAt, '2027-01-02T00:00:00.000Z');
  assert.deepEqual(duplicated.content, sourceResume.content);
  assert.ok(db.store.has(`auth-user-1/${duplicated.id}`));
});

test('duplicateResumeForUser throws 404 when resume does not exist', async () => {
  const db = createMockDb();
  await assert.rejects(
    () => duplicateResumeForUser({ db, userId: 'auth-user-1', resumeId: 'missing-id' }),
    (err) => err.statusCode === 404,
  );
});

test('duplicateResumeForUser throws 403 on ownership mismatch', async () => {
  const db = createMockDb({
    'auth-user-1/orig-1': {
      id: 'orig-1',
      ownerId: 'different-user',
      name: 'Other User Resume',
    },
  });

  await assert.rejects(
    () => duplicateResumeForUser({ db, userId: 'auth-user-1', resumeId: 'orig-1' }),
    (err) => err.statusCode === 403,
  );
});

test('duplicateResumeForUser throws 401 when userId is missing', async () => {
  const db = createMockDb();
  await assert.rejects(
    () => duplicateResumeForUser({ db, userId: '', resumeId: 'orig-1' }),
    (err) => err.statusCode === 401,
  );
});
