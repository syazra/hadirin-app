const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');

try {
  require('tsx/cjs');
} catch {
  // Sudah aktif jika dijalankan lewat loader TypeScript.
}

const state = {
  collections: {
    kelas: new Map(),
    keanggotaan: new Map(),
    pengguna: new Map(),
    sesi: new Map(),
  },
  nextId: 1,
};

function resetState() {
  Object.values(state.collections).forEach((collection) => collection.clear());
  state.nextId = 1;
  state.collections.pengguna.set('aslab', { peran: 'ASLAB' });
  state.collections.pengguna.set('asisten-a', {
    peran: 'ASISTEN',
    nama: 'Asisten A',
    nim: '240601000001',
  });
  state.collections.pengguna.set('asisten-b', {
    peran: 'ASISTEN',
    nama: 'Asisten B',
    nim: '240601000002',
  });
}

function ref(koleksi, id) {
  return { tipe: 'doc', koleksi, id };
}

function hasilDokumen(reference) {
  const data = state.collections[reference.koleksi].get(reference.id);
  return {
    id: reference.id,
    exists: () => data !== undefined,
    data: () => (data ? { ...data } : undefined),
  };
}

function terapkan(tulisan) {
  for (const item of tulisan) {
    const collection = state.collections[item.ref.koleksi];
    if (item.tipe === 'update') {
      const current = collection.get(item.ref.id);
      if (!current) throw new Error('Dokumen tidak ditemukan.');
      collection.set(item.ref.id, { ...current, ...item.data });
    } else {
      collection.set(item.ref.id, { ...item.data });
    }
  }
}

const firestoreMock = {
  Timestamp: class Timestamp {
    toDate() {
      return new Date();
    }
  },
  collection(_db, nama) {
    return { tipe: 'collection', nama };
  },
  doc(dbOrCollection, nama, id) {
    if (dbOrCollection?.tipe === 'collection') {
      return ref(dbOrCollection.nama, `kelas-${state.nextId++}`);
    }
    return ref(nama, id);
  },
  where(field, op, value) {
    return { tipe: 'where', field, op, value };
  },
  query(collection) {
    return { tipe: 'query', nama: collection.nama };
  },
  limit() {
    return { tipe: 'limit' };
  },
  serverTimestamp() {
    return new Date('2026-12-01T10:00:00.000Z');
  },
  async getDoc(reference) {
    return hasilDokumen(reference);
  },
  async getDocs() {
    return { docs: [], empty: true };
  },
  writeBatch() {
    const writes = [];
    return {
      set: (reference, data) => writes.push({ tipe: 'set', ref: reference, data }),
      update: (reference, data) => writes.push({ tipe: 'update', ref: reference, data }),
      commit: async () => terapkan(writes),
    };
  },
  async runTransaction(_db, callback) {
    const writes = [];
    const transaction = {
      get: async (reference) => hasilDokumen(reference),
      set: (reference, data) => writes.push({ tipe: 'set', ref: reference, data }),
      update: (reference, data) => writes.push({ tipe: 'update', ref: reference, data }),
    };
    const result = await callback(transaction);
    terapkan(writes);
    return result;
  },
};

const firebaseLibMock = {
  isFirebaseAvailable: true,
  getFirebaseServices: () => ({
    db: {},
    auth: { currentUser: { uid: 'aslab' } },
  }),
};

const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === '@react-native-firebase/firestore') return firestoreMock;
  if (request === '@/lib/firebase') return firebaseLibMock;
  if (request === '@/constants/kelas') {
    return { NOMINAL_DENDA_TETAP_RUPIAH: 5000 };
  }
  if (request.startsWith('@/')) {
    const sourcePath = path.join(path.resolve('src'), request.slice(2));
    return originalLoad.call(this, sourcePath, parent, isMain);
  }
  return originalLoad.call(this, request, parent, isMain);
};

const { tambahKelasAslab, ubahKelasAslab } = require(
  '../../src/services/kelas-service.ts',
);

test('pembuatan dan perubahan asisten menyinkronkan kelas dan keanggotaan secara atomik', async () => {
  resetState();

  const hasilTambah = await tambahKelasAslab({
    namaPraktikum: 'Jaringan Komputer C1 - 2026',
    asistenUid: 'asisten-a',
    labId: 'lab-b',
    gracePeriodMenit: 15,
  });

  assert.equal(hasilTambah.ok, true);
  const kelasId = 'kelas-1';
  assert.equal(state.collections.kelas.get(kelasId).asistenUid, 'asisten-a');
  assert.deepEqual(state.collections.keanggotaan.get(`${kelasId}_asisten-a`), {
    kelasId,
    uid: 'asisten-a',
    nama: 'Asisten A',
    nim: '240601000001',
    peran: 'ASISTEN',
    status: 'AKTIF',
  });

  const hasilUbah = await ubahKelasAslab(kelasId, { asistenUid: 'asisten-b' });
  assert.equal(hasilUbah.ok, true);
  assert.equal(state.collections.kelas.get(kelasId).asistenUid, 'asisten-b');
  assert.equal(
    state.collections.keanggotaan.get(`${kelasId}_asisten-a`).status,
    'NONAKTIF',
  );
  assert.deepEqual(state.collections.keanggotaan.get(`${kelasId}_asisten-b`), {
    kelasId,
    uid: 'asisten-b',
    nama: 'Asisten B',
    nim: '240601000002',
    peran: 'ASISTEN',
    status: 'AKTIF',
  });

  const hasilLepas = await ubahKelasAslab(kelasId, { asistenUid: '' });
  assert.equal(hasilLepas.ok, true);
  assert.equal(state.collections.kelas.get(kelasId).asistenUid, '');
  assert.equal(
    state.collections.keanggotaan.get(`${kelasId}_asisten-b`).status,
    'NONAKTIF',
  );
});
