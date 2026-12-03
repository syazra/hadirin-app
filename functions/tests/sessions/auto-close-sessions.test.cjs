const assert = require('node:assert/strict');
const test = require('node:test');
const {
  autoCloseExpiredSessions,
  closeExpiredSessions,
} = require('../../lib/sessions/auto-close-sessions.js');

class TestTimestamp {
  constructor(ms) {
    this.ms = ms;
  }
  toMillis() {
    return this.ms;
  }
}

function createFirestore(initialDocuments) {
  const documents = new Map(Object.entries(initialDocuments));
  const queryFor = (collectionName, filters = [], maxLimit = Infinity) => ({
    __kind: 'query',
    collectionName,
    filters,
    maxLimit,
    where(field, operator, value) {
      return queryFor(collectionName, [...filters, { field, operator, value }], maxLimit);
    },
    limit(limit) {
      return queryFor(collectionName, filters, limit);
    },
    async get() {
      return snapshotQuery(this);
    },
  });
  const collection = (name) => ({
    doc(id) {
      return { __kind: 'document', path: `${name}/${id}`, id };
    },
    where(field, operator, value) {
      return queryFor(name, [{ field, operator, value }]);
    },
  });
  const matches = (data, filters) => filters.every(({ field, operator, value }) => {
    if (operator === '==') return data[field] === value;
    if (operator === '<=') return data[field].toMillis() <= value.toMillis();
    return false;
  });
  const snapshotQuery = async (query) => {
    const prefix = `${query.collectionName}/`;
    const docs = [];
    for (const [path, data] of documents) {
      if (!path.startsWith(prefix) || path.slice(prefix.length).includes('/')) continue;
      if (matches(data, query.filters)) {
        const id = path.slice(prefix.length);
        docs.push({ id, ref: { __kind: 'document', path, id }, data: () => data });
      }
    }
    return { docs: docs.slice(0, query.maxLimit), empty: docs.length === 0 };
  };
  return {
    collection,
    async runTransaction(callback) {
      const writes = [];
      const tx = {
        async get(target) {
          if (target.__kind === 'query') return snapshotQuery(target);
          const data = documents.get(target.path);
          return {
            exists: data !== undefined,
            data: () => data,
          };
        },
        update(ref, data) {
          writes.push({ kind: 'update', path: ref.path, data });
        },
        set(ref, data) {
          writes.push({ kind: 'set', path: ref.path, data });
        },
        delete(ref) {
          writes.push({ kind: 'delete', path: ref.path });
        },
      };
      const result = await callback(tx);
      for (const write of writes) {
        if (write.kind === 'delete') documents.delete(write.path);
        else documents.set(write.path, { ...documents.get(write.path), ...write.data });
      }
      return result;
    },
    documents,
  };
}

test('auto close records scheduled end and clears only that session locks', async () => {
  const end = new TestTimestamp(1_000);
  const now = new TestTimestamp(1_500);
  const firestore = createFirestore({
    'sesi/expired': {
      kelasId: 'class-1',
      statusSesi: 'DIBUKA',
      waktuSelesai: end,
    },
    'sesi/future': {
      kelasId: 'class-1',
      statusSesi: 'DIBUKA',
      waktuSelesai: new TestTimestamp(2_000),
    },
    'sessionMembershipGuards/class-1': {
      kelasId: 'class-1',
      revision: 3,
      activeSesiId: 'expired',
    },
    'activeSessionLocks/praktikan-1': { sesiId: 'expired' },
    'activeSessionLocks/praktikan-2': { sesiId: 'future' },
  });

  await closeExpiredSessions(firestore, now);

  const closed = firestore.documents.get('sesi/expired');
  assert.equal(closed.statusSesi, 'DITUTUP');
  assert.equal(closed.closedAt, end);
  assert.equal(closed.ditutupPada, now);
  assert.equal(closed.ditutupOtomatis, true);
  assert.equal(firestore.documents.has('activeSessionLocks/praktikan-1'), false);
  assert.equal(firestore.documents.get('activeSessionLocks/praktikan-2').sesiId, 'future');
  assert.equal(firestore.documents.get('sessionMembershipGuards/class-1').activeSesiId, null);
  assert.equal(firestore.documents.get('sessionMembershipGuards/class-1').revision, 4);
  assert.equal(firestore.documents.get('sesi/future').statusSesi, 'DIBUKA');
});

test('autoCloseExpiredSessions targets asia-southeast2 region', () => {
  assert.deepEqual(autoCloseExpiredSessions.__endpoint?.region, ['asia-southeast2']);
});
