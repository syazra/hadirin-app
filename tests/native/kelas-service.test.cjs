const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

try {
  require('tsx/cjs');
} catch {
  // Sudah aktif jika dijalankan lewat `tsx --test`
}

const projectRoot = path.resolve(__dirname, '../..');
const srcRoot = path.join(projectRoot, 'src');

const state = {
  firebaseAvailable: true,
  currentUser: { uid: 'uid-aslab-1' },
  collections: {
    pengguna: new Map(),
    kelas: new Map(),
    sesi: new Map(),
    keanggotaan: new Map(),
    presensi: new Map(),
    izin: new Map(),
  },
  autoIdCounter: 1,
};

function resetState() {
  state.firebaseAvailable = true;
  state.currentUser = { uid: 'uid-aslab-1' };
  for (const col of Object.values(state.collections)) {
    col.clear();
  }
  state.autoIdCounter = 1;

  state.collections.pengguna.set('uid-aslab-1', { peran: 'ASLAB' });
  state.collections.pengguna.set('uid-asp-1', { peran: 'ASISTEN' });
  state.collections.pengguna.set('uid-asp-2', { peran: 'ASISTEN' });
  state.collections.pengguna.set('uid-asp-3', { peran: 'ASISTEN' });

  state.collections.kelas.set('kelas-existing-1', {
    namaPraktikum: 'Struktur Data A1 - 2026',
    mataKuliah: 'Struktur Data',
    kodeKelas: 'A1',
    tahun: 2026,
    hari: 'Senin',
    jamMulai: '08:00',
    jamSelesai: '10:00',
    asistenUid: 'uid-asp-1',
    asistenUids: ['uid-asp-1'],
    labId: 'lab-b',
    gracePeriodMenit: 15,
    nominalDenda: 5000,
    diarsipkan: false,
  });
}

const firestoreMock = {
  Timestamp: class Timestamp {
    constructor(date) {
      this._date = date;
    }
    toDate() {
      return this._date;
    }
  },
  collection(_db, namaKoleksi) {
    return { tipe: 'collection', namaKoleksi };
  },
  doc(_db, namaKoleksi, id) {
    return { tipe: 'doc', namaKoleksi, id };
  },
  where(field, op, value) {
    return { tipe: 'where', field, op, value };
  },
  limit(n) {
    return { tipe: 'limit', n };
  },
  query(colRef, ...clauses) {
    return { tipe: 'query', namaKoleksi: colRef.namaKoleksi, clauses };
  },
  serverTimestamp() {
    return new Date('2026-12-01T08:00:00.000Z');
  },
  onSnapshot() {
    return () => {};
  },
  async getDoc(docRef) {
    const col = state.collections[docRef.namaKoleksi];
    const data = col ? col.get(docRef.id) : undefined;
    return {
      id: docRef.id,
      exists: () => data !== undefined,
      data: () => (data ? { ...data } : undefined),
    };
  },
  async getDocs(queryOrCol) {
    const namaKoleksi = queryOrCol.namaKoleksi;
    const clauses = queryOrCol.clauses ?? [];
    const col = state.collections[namaKoleksi] ?? new Map();
    const docs = [];

    for (const [id, raw] of col.entries()) {
      const cocok = clauses.every((c) => {
        if (c.tipe !== 'where') return true;
        if (c.op === '==') return raw[c.field] === c.value;
        return true;
      });
      if (cocok) {
        docs.push({ id, data: () => ({ ...raw }) });
      }
    }

    return { empty: docs.length === 0, docs };
  },
  async addDoc(colRef, payload) {
    const col = state.collections[colRef.namaKoleksi];
    const id = `kelas-baru-${state.autoIdCounter++}`;
    col.set(id, { ...payload });
    return { id };
  },
  async updateDoc(docRef, patch) {
    const col = state.collections[docRef.namaKoleksi];
    const lama = col.get(docRef.id) ?? {};
    col.set(docRef.id, { ...lama, ...patch });
  },
  async deleteDoc(docRef) {
    const col = state.collections[docRef.namaKoleksi];
    col.delete(docRef.id);
  },
};

const firebaseLibMock = {
  get isFirebaseAvailable() {
    return state.firebaseAvailable;
  },
  getFirebaseServices() {
    return {
      db: { __mockDb: true },
      auth: {
        get currentUser() {
          return state.currentUser;
        },
      },
    };
  },
};

const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === '@react-native-firebase/firestore') {
    return firestoreMock;
  }
  if (request === '@/lib/firebase') {
    return firebaseLibMock;
  }
  if (request.startsWith('@/')) {
    const resolvedPath = path.join(srcRoot, request.slice(2));
    return originalLoad.call(this, resolvedPath, parent, isMain);
  }
  return originalLoad.call(this, request, parent, isMain);
};

const {
  tambahKelasAslab,
  ubahKelasAslab,
} = require('../../src/services/kelas-service.ts');

Module._load = originalLoad;

describe('Sprint 4: Manajemen Kelas (Jadwal Rutin, Maks 2 Asisten & Anti-Bentrok)', () => {
  beforeEach(() => {
    resetState();
  });

  it('menyimpan kelas baru dengan jadwal rutin dan maksimal 2 asisten bila bebas bentrok', async () => {
    const hasil = await tambahKelasAslab({
      namaPraktikum: 'Basis Data B1 - 2026',
      hari: 'Senin',
      jamMulai: '10:00',
      jamSelesai: '12:00',
      asistenUids: ['uid-asp-1', 'uid-asp-2'],
      labId: 'lab-c',
      gracePeriodMenit: 15,
    });

    assert.equal(hasil.ok, true);
    const kelasBaru = state.collections.kelas.get('kelas-baru-1');
    assert.ok(kelasBaru);
    assert.equal(kelasBaru.hari, 'Senin');
    assert.equal(kelasBaru.jamMulai, '10:00');
    assert.equal(kelasBaru.jamSelesai, '12:00');
    assert.equal(kelasBaru.asistenUid, 'uid-asp-1');
    assert.deepEqual(kelasBaru.asistenUids, ['uid-asp-1', 'uid-asp-2']);
  });

  it('menolak penambahan kelas jika asistenUids lebih dari 2 orang', async () => {
    const hasil = await tambahKelasAslab({
      namaPraktikum: 'Jaringan Komputer C1 - 2026',
      hari: 'Selasa',
      jamMulai: '08:00',
      jamSelesai: '10:00',
      asistenUids: ['uid-asp-1', 'uid-asp-2', 'uid-asp-3'],
      labId: 'lab-b',
      gracePeriodMenit: 15,
    });

    assert.equal(hasil.ok, false);
    if (!hasil.ok) {
      assert.equal(hasil.alasan, 'INPUT_TIDAK_VALID');
      assert.match(hasil.pesan, /maksimal 2 asisten/i);
    }
  });

  it('menolak penambahan kelas jika jadwal bentrok dengan kelas aktif lain milik salah satu asisten', async () => {
    // uid-asp-1 sudah mengajar Senin 08:00-10:00 di kelas-existing-1
    const hasil = await tambahKelasAslab({
      namaPraktikum: 'Pemrograman Web D1 - 2026',
      hari: 'Senin',
      jamMulai: '09:30',
      jamSelesai: '11:30',
      asistenUids: ['uid-asp-2', 'uid-asp-1'],
      labId: 'lab-d',
      gracePeriodMenit: 15,
    });

    assert.equal(hasil.ok, false);
    if (!hasil.ok) {
      assert.equal(hasil.alasan, 'JADWAL_BENTROK');
      assert.match(hasil.pesan, /bentrok/i);
    }
  });

  it('menolak ubahKelasAslab jika menambah asisten kedua yang jadwalnya bentrok dengan kelas lain', async () => {
    state.collections.kelas.set('kelas-existing-2', {
      namaPraktikum: 'Sistem Operasi C1 - 2026',
      hari: 'Rabu',
      jamMulai: '13:00',
      jamSelesai: '15:00',
      asistenUid: 'uid-asp-2',
      asistenUids: ['uid-asp-2'],
      labId: 'lab-ap',
      gracePeriodMenit: 15,
      nominalDenda: 5000,
      diarsipkan: false,
    });

    // Ubah kelas-existing-2 untuk menambahkan uid-asp-1, lalu geser jam ke Senin 08:30-10:30 -> bentrok dengan kelas-existing-1
    const hasil = await ubahKelasAslab('kelas-existing-2', {
      hari: 'Senin',
      jamMulai: '08:30',
      jamSelesai: '10:30',
      asistenUids: ['uid-asp-2', 'uid-asp-1'],
    });

    assert.equal(hasil.ok, false);
    if (!hasil.ok) {
      assert.equal(hasil.alasan, 'JADWAL_BENTROK');
    }
  });

  it('menolak format jadwal tidak valid (jamSelesai <= jamMulai atau hari di luar Senin-Sabtu)', async () => {
    const hasil = await tambahKelasAslab({
      namaPraktikum: 'AI Dasar A1 - 2026',
      hari: 'Minggu',
      jamMulai: '10:00',
      jamSelesai: '09:00',
      asistenUids: ['uid-asp-2'],
      labId: 'lab-b',
      gracePeriodMenit: 15,
    });

    assert.equal(hasil.ok, false);
    if (!hasil.ok) {
      assert.equal(hasil.alasan, 'INPUT_TIDAK_VALID');
    }
  });
});