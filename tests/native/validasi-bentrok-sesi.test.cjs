const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

try {
  require('tsx/cjs');
} catch {
  // Loader sudah aktif jika dijalankan via `tsx --test`
}

process.env.EXPO_PUBLIC_GEMINI_PROXY_URL = 'https://proxy.hadirin.test';

const projectRoot = path.resolve(__dirname, '../..');
const srcRoot = path.join(projectRoot, 'src');

const state = {
  firebaseAvailable: true,
  currentUser: {
    uid: 'uid-aslab-1',
    getIdToken: async () => 'token-aslab-mock',
  },
  collections: {
    pengguna: new Map(),
    laboratorium: new Map(),
    kelas: new Map(),
    sesi: new Map(),
    keanggotaan: new Map(),
    presensi: new Map(),
    izin: new Map(),
    notificationIntents: new Map(),
  },
  autoIdCounter: 1,
  batchCommitCount: 0,
  txCommitCount: 0,
  fetchCalls: [],
};

class MockTimestamp {
  constructor(date) {
    this._date = new Date(date);
  }

  toDate() {
    return new Date(this._date);
  }

  static fromDate(date) {
    return new MockTimestamp(date);
  }
}

function resetState() {
  state.firebaseAvailable = true;
  state.currentUser = {
    uid: 'uid-aslab-1',
    getIdToken: async () => 'token-aslab-mock',
  };
  for (const col of Object.values(state.collections)) {
    col.clear();
  }
  state.autoIdCounter = 1;
  state.batchCommitCount = 0;
  state.txCommitCount = 0;
  state.fetchCalls = [];

  state.collections.pengguna.set('uid-aslab-1', {
    nama: 'Admin Lab',
    nim: '24060121130001',
    email: 'aslab@hadirin.test',
    peran: 'ASLAB',
  });

  state.collections.pengguna.set('uid-asp-1', {
    nama: 'M Farhan Abdul Azis',
    nim: '24060122140101',
    email: 'farhan@hadirin.test',
    peran: 'ASISTEN',
  });

  state.collections.pengguna.set('uid-asp-2', {
    nama: 'Shafa Aqilla Zahira',
    nim: '24060122140102',
    email: 'qilla@hadirin.test',
    peran: 'ASISTEN',
  });

  state.collections.pengguna.set('uid-asp-3', {
    nama: 'Asisten Bebas Jadwal',
    nim: '24060122140103',
    email: 'asp3@hadirin.test',
    peran: 'ASISTEN',
  });

  state.collections.pengguna.set('uid-prak-1', {
    nama: 'Syafira Azka Ramadhani',
    nim: '24060124130088',
    email: 'praktikan01@hadirin.test',
    peran: 'PRAKTIKAN',
  });

  state.collections.laboratorium.set('lab-b', {
    kodeLab: 'B',
    nama: 'Lab Informatika B',
    lokasiGedung: 'Gedung E Lt. 2',
    aktif: true,
  });

  state.collections.laboratorium.set('lab-c', {
    kodeLab: 'C',
    nama: 'Lab Informatika C',
    lokasiGedung: 'Gedung E Lt. 2',
    aktif: true,
  });

  // Kelas A: Senin 08:00-10:00 di Lab B, Asisten: uid-asp-1
  state.collections.kelas.set('kelas-a', {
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
    kodeLab: 'B',
    gracePeriodMenit: 15,
    nominalDenda: 5000,
    diarsipkan: false,
  });

  // Kelas B: Senin 10:15-12:15 di Lab C, Asisten: uid-asp-2
  state.collections.kelas.set('kelas-b', {
    namaPraktikum: 'Basis Data B1 - 2026',
    mataKuliah: 'Basis Data',
    kodeKelas: 'B1',
    tahun: 2026,
    hari: 'Senin',
    jamMulai: '10:15',
    jamSelesai: '12:15',
    asistenUid: 'uid-asp-2',
    asistenUids: ['uid-asp-2'],
    labId: 'lab-c',
    kodeLab: 'C',
    gracePeriodMenit: 15,
    nominalDenda: 5000,
    diarsipkan: false,
  });

  // Kelas C: Selasa 08:00-10:00 di Lab C, Asisten: uid-asp-2
  state.collections.kelas.set('kelas-c', {
    namaPraktikum: 'Jaringan Komputer C1 - 2026',
    mataKuliah: 'Jaringan Komputer',
    kodeKelas: 'C1',
    tahun: 2026,
    hari: 'Selasa',
    jamMulai: '08:00',
    jamSelesai: '10:00',
    asistenUid: 'uid-asp-2',
    asistenUids: ['uid-asp-2'],
    labId: 'lab-c',
    kodeLab: 'C',
    gracePeriodMenit: 15,
    nominalDenda: 5000,
    diarsipkan: false,
  });
}

function getCollectionMap(namaKoleksi) {
  if (!state.collections[namaKoleksi]) {
    state.collections[namaKoleksi] = new Map();
  }
  return state.collections[namaKoleksi];
}

function matchesClause(raw, clause) {
  if (clause.tipe !== 'where') return true;
  const val = raw[clause.field];
  if (clause.op === '==') return val === clause.value;
  if (clause.op === '!=') return val !== clause.value;
  if (clause.op === 'in' && Array.isArray(clause.value)) {
    return clause.value.includes(val);
  }
  if (clause.op === 'array-contains' && Array.isArray(val)) {
    return val.includes(clause.value);
  }
  return true;
}

const firestoreMock = {
  Timestamp: MockTimestamp,
  collection(_db, namaKoleksi) {
    return { tipe: 'collection', namaKoleksi };
  },
  doc(dbOrCol, ...segments) {
    if (
      typeof dbOrCol === 'object' &&
      dbOrCol !== null &&
      dbOrCol.tipe === 'collection' &&
      segments.length === 0
    ) {
      const namaKoleksi = dbOrCol.namaKoleksi;
      const id = `auto-${namaKoleksi}-${state.autoIdCounter++}`;
      return { tipe: 'doc', namaKoleksi, id, path: `${namaKoleksi}/${id}` };
    }
    const namaKoleksi = segments[0];
    const id = segments[segments.length - 1];
    return {
      tipe: 'doc',
      namaKoleksi,
      id,
      path: segments.join('/'),
    };
  },
  where(field, op, value) {
    return { tipe: 'where', field, op, value };
  },
  orderBy(field, dir = 'asc') {
    return { tipe: 'orderBy', field, dir };
  },
  limit(n) {
    return { tipe: 'limit', n };
  },
  query(colRef, ...clauses) {
    return { tipe: 'query', namaKoleksi: colRef.namaKoleksi, clauses };
  },
  serverTimestamp() {
    return new Date('2026-12-03T08:00:00.000Z');
  },
  arrayUnion(...items) {
    return { __arrayUnion: items };
  },
  async getDoc(docRef) {
    const col = getCollectionMap(docRef.namaKoleksi);
    const data = col.get(docRef.id);
    return {
      id: docRef.id,
      exists: () => data !== undefined,
      data: () => (data ? { ...data } : undefined),
    };
  },
  async getDocs(queryOrCol) {
    const col = getCollectionMap(queryOrCol.namaKoleksi);
    const clauses = queryOrCol.clauses ?? [];
    const docs = [];

    for (const [id, raw] of col.entries()) {
      const cocok = clauses.every((c) => matchesClause(raw, c));
      if (cocok) {
        docs.push({ id, data: () => ({ ...raw }) });
      }
    }

    return {
      empty: docs.length === 0,
      size: docs.length,
      docs,
      forEach(cb) {
        docs.forEach(cb);
      },
    };
  },
  writeBatch() {
    const ops = [];

    return {
      set(docRef, payload) {
        ops.push({ tipe: 'set', docRef, payload });
      },
      update(docRef, payload) {
        ops.push({ tipe: 'update', docRef, payload });
      },
      delete(docRef) {
        ops.push({ tipe: 'delete', docRef });
      },
      async commit() {
        state.batchCommitCount += 1;
        for (const op of ops) {
          const col = getCollectionMap(op.docRef.namaKoleksi);
          if (op.tipe === 'set' && op.payload) {
            col.set(op.docRef.id, { ...op.payload });
          } else if (op.tipe === 'update' && op.payload) {
            const lama = col.get(op.docRef.id) ?? {};
            col.set(op.docRef.id, { ...lama, ...op.payload });
          } else if (op.tipe === 'delete') {
            col.delete(op.docRef.id);
          }
        }
      },
    };
  },
  async runTransaction(_db, fn) {
    const ops = [];
    const tx = {
      get: firestoreMock.getDoc,
      set(ref, payload) {
        ops.push(() => {
          getCollectionMap(ref.namaKoleksi).set(ref.id, { ...payload });
        });
      },
      update(ref, payload) {
        ops.push(() => {
          const col = getCollectionMap(ref.namaKoleksi);
          const lama = col.get(ref.id) ?? {};
          col.set(ref.id, { ...lama, ...payload });
        });
      },
      delete(ref) {
        ops.push(() => {
          getCollectionMap(ref.namaKoleksi).delete(ref.id);
        });
      },
    };
    const res = await fn(tx);
    state.txCommitCount += 1;
    for (const apply of ops) apply();
    return res;
  },
  async addDoc(colRef, payload) {
    const col = getCollectionMap(colRef.namaKoleksi);
    const id = `auto-${colRef.namaKoleksi}-${state.autoIdCounter++}`;
    col.set(id, { ...payload });
    return { id };
  },
  async setDoc(docRef, payload) {
    getCollectionMap(docRef.namaKoleksi).set(docRef.id, { ...payload });
  },
  async updateDoc(docRef, payload) {
    const col = getCollectionMap(docRef.namaKoleksi);
    const lama = col.get(docRef.id) ?? {};
    col.set(docRef.id, { ...lama, ...payload });
  },
  async deleteDoc(docRef) {
    getCollectionMap(docRef.namaKoleksi).delete(docRef.id);
  },
  onSnapshot() {
    return () => {};
  },
};

const authMock = {
  getIdToken: async () => 'token-aslab-mock',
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

const expoCryptoMock = {
  getRandomBytes: (len) => new Uint8Array(len).fill(0xcd),
};

const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === '@react-native-firebase/firestore') return firestoreMock;
  if (request === '@react-native-firebase/auth') return authMock;
  if (request === 'expo-crypto') return expoCryptoMock;
  if (request === '@/lib/firebase') return firebaseLibMock;
  if (request.startsWith('@/')) {
    const resolvedPath = path.join(srcRoot, request.slice(2));
    return originalLoad.call(this, resolvedPath, parent, isMain);
  }
  return originalLoad.call(this, request, parent, isMain);
};

global.fetch = async (url, options) => {
  state.fetchCalls.push({
    url: String(url),
    body: options?.body ? JSON.parse(String(options.body)) : null,
  });
  return {
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      data: {
        totalDiproses: 1,
        berhasil: 1,
        gagal: 0,
        detailGagal: [],
      },
    }),
  };
};

const {
  buatSesi,
  buatSesiMingguan,
  ubahSesi,
} = require('../../src/services/sesi-service.ts');
const {
  tambahKelasAslab,
  ubahKelasAslab,
  pulihkanKelasAslab,
  pulihkanKelasAsisten,
} = require('../../src/services/kelas-service.ts');
const {
  tambahPesertaByNim,
} = require('../../src/services/peserta-service.ts');
const {
  pindahkanAnggotaKelas,
} = require('../../src/services/distribusi-kelas-service.ts');
const {
  parseBulkKelasLab,
  parseBulkPraktikan,
} = require('../../src/utils/bulk-parser.ts');
const {
  simpanBulkKelasLab,
  simpanBulkPraktikan,
} = require('../../src/services/bulk-insert-service.ts');

Module._load = originalLoad;

describe('Validasi Anti-Bentrok Lintas Dimensi (Ruang Lab, Sesi, Asisten & Praktikan)', () => {
  beforeEach(() => {
    resetState();
  });

  it('1. Jeda 9 menit ditolak (JADWAL_BENTROK), jeda tepat 10 menit diterima (ok: true)', async () => {
    // Kelas A memakai Lab B pada Senin 08:00–10:00.
    // Pakai uid-asp-3 yang belum punya jadwal apapun agar murni menguji jeda ruang Lab B.
    const hasil9Menit = await tambahKelasAslab({
      namaPraktikum: 'Algoritma D1 - 2026',
      hari: 'Senin',
      jamMulai: '10:09',
      jamSelesai: '12:09',
      asistenUids: ['uid-asp-3'],
      labId: 'lab-b',
      gracePeriodMenit: 15,
    });

    assert.equal(hasil9Menit.ok, false);
    if (!hasil9Menit.ok) {
      assert.equal(hasil9Menit.alasan, 'JADWAL_BENTROK');
      assert.match(hasil9Menit.pesan, /10 menit/i);
    }

    // Uji jeda tepat 10 menit (10:10–12:10) di Lab B -> harus DITERIMA.
    const hasil10Menit = await tambahKelasAslab({
      namaPraktikum: 'Algoritma D1 - 2026',
      hari: 'Senin',
      jamMulai: '10:10',
      jamSelesai: '12:10',
      asistenUids: ['uid-asp-3'],
      labId: 'lab-b',
      gracePeriodMenit: 15,
    });

    assert.equal(hasil10Menit.ok, true, JSON.stringify(hasil10Menit));
  });

  it('jeda 9 menit ditolak dan 10 menit diterima untuk asisten pada tambah dan ubah kelas', async () => {
    const hasilTambah9Menit = await tambahKelasAslab({
      namaPraktikum: 'Algoritma D1 - 2026',
      hari: 'Senin',
      jamMulai: '10:09',
      jamSelesai: '12:09',
      asistenUids: ['uid-asp-1'],
      labId: 'lab-d',
      gracePeriodMenit: 15,
    });
    assert.equal(hasilTambah9Menit.ok, false);

    const hasilTambah10Menit = await tambahKelasAslab({
      namaPraktikum: 'Algoritma D1 - 2026',
      hari: 'Senin',
      jamMulai: '10:10',
      jamSelesai: '12:10',
      asistenUids: ['uid-asp-1'],
      labId: 'lab-d',
      gracePeriodMenit: 15,
    });
    assert.equal(hasilTambah10Menit.ok, true, JSON.stringify(hasilTambah10Menit));
    for (const [id, kelas] of state.collections.kelas.entries()) {
      if (kelas.namaPraktikum === 'Algoritma D1 - 2026') {
        state.collections.kelas.delete(id);
      }
    }

    state.collections.kelas.set('kelas-ubah-jadwal', {
      namaPraktikum: 'Basis Data D1 - 2026',
      hari: 'Rabu',
      jamMulai: '13:00',
      jamSelesai: '15:00',
      asistenUid: 'uid-asp-1',
      asistenUids: ['uid-asp-1'],
      labId: 'lab-d',
      gracePeriodMenit: 15,
      nominalDenda: 5000,
      diarsipkan: false,
    });

    const hasilUbah9Menit = await ubahKelasAslab('kelas-ubah-jadwal', {
      hari: 'Senin',
      jamMulai: '10:09',
      jamSelesai: '12:09',
    });
    assert.equal(hasilUbah9Menit.ok, false);

    const hasilUbah10Menit = await ubahKelasAslab('kelas-ubah-jadwal', {
      hari: 'Senin',
      jamMulai: '10:10',
      jamSelesai: '12:10',
    });
    assert.equal(hasilUbah10Menit.ok, true, JSON.stringify(hasilUbah10Menit));
  });

  it('parseBulkKelasLab dan simpanBulkKelasLab menolak jeda 9 menit dan menerima 10 menit', async () => {
    const tahun = new Date().getFullYear();
    const csv9Menit = [
      'mataKuliah,kodeKelas,tahun,hari,jamMulai,jamSelesai,kodeLab,gracePeriodMenit',
      `Algoritma,A1,${tahun},Senin,08:00,10:00,B,15`,
      `Algoritma,A2,${tahun},Senin,10:09,12:09,B,15`,
    ].join('\n');
    const parsed9Menit = parseBulkKelasLab(csv9Menit);
    assert.equal(parsed9Menit[1].lengkap, false);
    assert.match(parsed9Menit[1].pesanError.join(' '), /10 menit/i);

    const csv10Menit = [
      'mataKuliah,kodeKelas,tahun,hari,jamMulai,jamSelesai,kodeLab,gracePeriodMenit',
      `Algoritma,B1,${tahun},Senin,10:10,12:10,B,15`,
    ].join('\n');
    const hasil10Menit = await simpanBulkKelasLab(parseBulkKelasLab(csv10Menit));
    assert.equal(hasil10Menit.ok, true, JSON.stringify(hasil10Menit));
    if (hasil10Menit.ok) {
      assert.equal(hasil10Menit.data.berhasil, 1);
      assert.equal(hasil10Menit.data.gagal, 0);
    }

    const csvExisting9Menit = [
      'mataKuliah,kodeKelas,tahun,hari,jamMulai,jamSelesai,kodeLab,gracePeriodMenit',
      `Algoritma,C1,${tahun},Senin,10:09,12:09,B,15`,
    ].join('\n');
    const hasilSimpan9Menit = await simpanBulkKelasLab(
      parseBulkKelasLab(csvExisting9Menit),
    );
    assert.equal(hasilSimpan9Menit.ok, true);
    if (hasilSimpan9Menit.ok) {
      assert.equal(hasilSimpan9Menit.data.berhasil, 0);
      assert.equal(hasilSimpan9Menit.data.gagal, 1);
      assert.match(hasilSimpan9Menit.data.detailGagal[0].pesan, /10 menit/i);
    }
  });

  it('2. Bentrok labId di sesi mendatang ditolak meskipun jadwal rutin kelas tidak bertabrakan', async () => {
    // Kelas A punya sesi aktif mendatang di Lab B pada Senin, 7 Des 2026 pukul 08:00–10:00 WIB
    state.collections.sesi.set('sesi-kelas-a-1', {
      kelasId: 'kelas-a',
      judul: 'Pertemuan 1',
      labId: 'lab-b',
      lokasi: 'Lab Informatika B',
      waktuMulai: MockTimestamp.fromDate(new Date('2026-12-07T08:00:00+07:00')),
      waktuSelesai: MockTimestamp.fromDate(new Date('2026-12-07T10:00:00+07:00')),
      statusSesi: 'BELUM_DIBUKA',
      diarsipkan: false,
    });

    // Buat sesi pengganti untuk Kelas C (rutinnya Selasa) dipindah ke Senin 7 Des 2026 pukul 09:30–11:30 WIB di Lab B
    const hasil = await buatSesi({
      kelasId: 'kelas-c',
      judul: 'Pertemuan Pengganti',
      labId: 'lab-b',
      waktuMulai: new Date('2026-12-07T09:30:00+07:00'),
      waktuSelesai: new Date('2026-12-07T11:30:00+07:00'),
    });

    assert.equal(hasil.ok, false);
    if (!hasil.ok) {
      assert.equal(hasil.alasan, 'JADWAL_BENTROK');
      assert.match(hasil.pesan, /Lab Informatika B|lab-b/i);
      assert.match(hasil.pesan, /Struktur Data A1 - 2026/i);
    }
    assert.equal(state.batchCommitCount, 0);
  });

  it('3. Bentrok asistenUid di sesi pengganti (ubahSesi) ditolak meskipun di ruang lab berbeda', async () => {
    // Tambahkan uid-asp-1 (asisten Kelas A) sebagai co-asisten di Kelas C
    state.collections.kelas.set('kelas-c', {
      ...state.collections.kelas.get('kelas-c'),
      asistenUid: 'uid-asp-2',
      asistenUids: ['uid-asp-2', 'uid-asp-1'],
    });

    // Sesi Kelas A (asisten uid-asp-1) berlangsung Senin 7 Des 2026 pukul 08:00–10:00 WIB di Lab B
    state.collections.sesi.set('sesi-kelas-a-1', {
      kelasId: 'kelas-a',
      judul: 'Pertemuan 1',
      labId: 'lab-b',
      lokasi: 'Lab Informatika B',
      waktuMulai: MockTimestamp.fromDate(new Date('2026-12-07T08:00:00+07:00')),
      waktuSelesai: MockTimestamp.fromDate(new Date('2026-12-07T10:00:00+07:00')),
      statusSesi: 'BELUM_DIBUKA',
      diarsipkan: false,
    });

    // Sesi Kelas C awalnya di Selasa 8 Des 2026 pukul 08:00–10:00 WIB di Lab C
    state.collections.sesi.set('sesi-kelas-c-1', {
      kelasId: 'kelas-c',
      judul: 'Pertemuan 1',
      labId: 'lab-c',
      lokasi: 'Lab Informatika C',
      waktuMulai: MockTimestamp.fromDate(new Date('2026-12-08T08:00:00+07:00')),
      waktuSelesai: MockTimestamp.fromDate(new Date('2026-12-08T10:00:00+07:00')),
      statusSesi: 'BELUM_DIBUKA',
      diarsipkan: false,
    });

    // Ubah sesi Kelas C menjadi Senin 7 Des 2026 pukul 08:30–10:30 WIB di Lab C (lab beda, tapi uid-asp-1 bentrok!)
    const hasilUbah = await ubahSesi('sesi-kelas-c-1', {
      waktuMulai: new Date('2026-12-07T08:30:00+07:00'),
      waktuSelesai: new Date('2026-12-07T10:30:00+07:00'),
    });

    assert.equal(hasilUbah.ok, false);
    if (!hasilUbah.ok) {
      assert.equal(hasilUbah.alasan, 'JADWAL_BENTROK');
      assert.match(hasilUbah.pesan, /M Farhan Abdul Azis/i);
      assert.match(hasilUbah.pesan, /Struktur Data A1 - 2026/i);
    }
    assert.equal(state.txCommitCount, 0);
  });

  it('4. Bentrok uid praktikan saat tambah peserta (bulk insert) maupun pindah kelas ditolak', async () => {
    // Tambahkan Kelas D: Senin 09:00–11:00 WIB di Lab C (bentrok waktu dengan Kelas A Senin 08:00–10:00)
    state.collections.kelas.set('kelas-d', {
      namaPraktikum: 'Pemrograman Web D1 - 2026',
      mataKuliah: 'Pemrograman Web',
      kodeKelas: 'D1',
      tahun: 2026,
      hari: 'Senin',
      jamMulai: '09:00',
      jamSelesai: '11:00',
      asistenUid: 'uid-asp-2',
      asistenUids: ['uid-asp-2'],
      labId: 'lab-c',
      kodeLab: 'C',
      gracePeriodMenit: 15,
      nominalDenda: 5000,
      diarsipkan: false,
    });

    // Praktikan uid-prak-1 sudah terdaftar aktif di Kelas A (Senin 08:00–10:00) dan Kelas C (Selasa 08:00–10:00)
    state.collections.keanggotaan.set('kelas-a_uid-prak-1', {
      kelasId: 'kelas-a',
      uid: 'uid-prak-1',
      nim: '24060124130088',
      nama: 'Syafira Azka Ramadhani',
      email: 'praktikan01@hadirin.test',
      peran: 'PRAKTIKAN',
      status: 'AKTIF',
    });
    state.collections.keanggotaan.set('kelas-c_uid-prak-1', {
      kelasId: 'kelas-c',
      uid: 'uid-prak-1',
      nim: '24060124130088',
      nama: 'Syafira Azka Ramadhani',
      email: 'praktikan01@hadirin.test',
      peran: 'PRAKTIKAN',
      status: 'AKTIF',
    });

    // 4a. Tambah peserta via simpanBulkPraktikan ke Kelas D (Senin 09:00–11:00) -> harus DITOLAK
    const barisPraktikan = parseBulkPraktikan(
      'nim,nama,email\n24060124130088,Syafira Azka Ramadhani,praktikan01@hadirin.test',
    );
    const hasilTambah = await simpanBulkPraktikan('kelas-d', barisPraktikan);

    if (hasilTambah.ok) {
      assert.equal(hasilTambah.data.berhasil, 0);
      assert.equal(hasilTambah.data.gagal, 1);
      assert.match(hasilTambah.data.detailGagal[0].pesan, /bentrok/i);
      assert.match(
        hasilTambah.data.detailGagal[0].pesan,
        /Struktur Data A1 - 2026/i,
      );
    } else {
      assert.match(hasilTambah.pesan, /bentrok/i);
      assert.match(hasilTambah.pesan, /Struktur Data A1 - 2026/i);
    }
    assert.equal(state.fetchCalls.length, 0);

    // 4b. Pindah kelas dari Kelas C (Selasa) ke Kelas D (Senin 09:00–11:00) -> harus DITOLAK karena bentrok dengan Kelas A
    const hasilPindah = await pindahkanAnggotaKelas({
      idKeanggotaan: 'kelas-c_uid-prak-1',
      uidPengguna: 'uid-prak-1',
      peran: 'PRAKTIKAN',
      kelasIdAsal: 'kelas-c',
      kelasIdTujuan: 'kelas-d',
    });

    assert.equal(hasilPindah.ok, false);
    if (!hasilPindah.ok) {
      assert.equal(hasilPindah.alasan, 'JADWAL_BENTROK');
      assert.match(
        hasilPindah.pesan,
        /Syafira Azka Ramadhani|Struktur Data A1 - 2026/i,
      );
    }
    assert.equal(state.txCommitCount, 0);

    assert.equal(hasilPindah.ok, false);
    if (!hasilPindah.ok) {
      assert.equal(hasilPindah.alasan, 'JADWAL_BENTROK');
      assert.match(hasilPindah.pesan, /bentrok/i);
      assert.match(hasilPindah.pesan, /Struktur Data A1 - 2026/i);
    }
    assert.equal(state.txCommitCount, 0);
  });

  it('penambahan praktikan satuan menolak bentrok pada jadwal rutin kelas', async () => {
    state.collections.kelas.set('kelas-d', {
      namaPraktikum: 'Pemrograman Web D1 - 2026',
      hari: 'Senin',
      jamMulai: '09:00',
      jamSelesai: '11:00',
      asistenUid: 'uid-asp-2',
      asistenUids: ['uid-asp-2'],
      labId: 'lab-c',
      diarsipkan: false,
    });
    state.collections.keanggotaan.set('kelas-a_uid-prak-1', {
      kelasId: 'kelas-a',
      uid: 'uid-prak-1',
      peran: 'PRAKTIKAN',
      status: 'AKTIF',
    });

    const hasil = await tambahPesertaByNim('kelas-d', '24060124130088');

    assert.equal(hasil.ok, false);
    if (!hasil.ok) {
      assert.equal(hasil.alasan, 'JADWAL_BENTROK');
      assert.match(hasil.pesan, /Struktur Data A1 - 2026/i);
    }
  });

  it('5. buatSesiMingguan 14 pertemuan yang salah satunya bentrok -> seluruh batch ditolak dan menyebut pertemuan bermasalah', async () => {
    // Pertemuan ke-10 jatuh pada Senin, 8 Feb 2027 (7 Des 2026 + 9 minggu = 8 Feb 2027).
    // Pasang sesi aktif kelas lain di Lab B pada Senin, 8 Feb 2027 pukul 08:30–10:30 WIB.
    state.collections.sesi.set('sesi-konflik-p10', {
      kelasId: 'kelas-c',
      judul: 'Ujian Susulan',
      labId: 'lab-b',
      lokasi: 'Lab Informatika B',
      waktuMulai: MockTimestamp.fromDate(new Date('2027-02-08T08:30:00+07:00')),
      waktuSelesai: MockTimestamp.fromDate(new Date('2027-02-08T10:30:00+07:00')),
      statusSesi: 'BELUM_DIBUKA',
      diarsipkan: false,
    });

    const hasilBatch = await buatSesiMingguan({
      kelasId: 'kelas-a',
      judulAwalan: 'Pertemuan',
      labId: 'lab-b',
      tanggalMulai: new Date(2026, 11, 7, 0, 0, 0, 0), // Senin, 7 Desember 2026
      jumlahPertemuan: 14,
      jamMulai: '08:00',
      jamSelesai: '10:00',
    });

    assert.equal(hasilBatch.ok, false);
    if (!hasilBatch.ok) {
      assert.equal(hasilBatch.alasan, 'JADWAL_BENTROK');
      assert.match(hasilBatch.pesan, /Pertemuan 10/i);
    }
    // Pastikan 0 sesi tertulis (atomik: tidak ada pertemuan 1..9 yang bocor tersimpan)
    assert.equal(state.batchCommitCount, 0);
    assert.equal(state.collections.sesi.size, 1);
  });

  it('6. Sesi yang statusnya sudah DITUTUP tidak dianggap bentrok', async () => {
    // Ada sesi yang sudah DITUTUP pada Senin, 7 Des 2026 pukul 08:00–10:00 WIB di Lab B oleh uid-asp-1
    state.collections.sesi.set('sesi-selesai-1', {
      kelasId: 'kelas-a',
      judul: 'Pertemuan 1 (Selesai)',
      labId: 'lab-b',
      lokasi: 'Lab Informatika B',
      waktuMulai: MockTimestamp.fromDate(new Date('2026-12-07T08:00:00+07:00')),
      waktuSelesai: MockTimestamp.fromDate(new Date('2026-12-07T10:00:00+07:00')),
      statusSesi: 'DITUTUP',
      diarsipkan: false,
    });

    // Buat sesi baru di Lab B pada waktu yang sama (Senin, 7 Des 2026 pukul 08:00–10:00 WIB) -> harus DITERIMA
    const hasil = await buatSesi({
      kelasId: 'kelas-c',
      judul: 'Pertemuan Pengganti',
      labId: 'lab-b',
      waktuMulai: new Date('2026-12-07T08:00:00+07:00'),
      waktuSelesai: new Date('2026-12-07T10:00:00+07:00'),
    });

    assert.equal(hasil.ok, true, JSON.stringify(hasil));
    assert.equal(state.batchCommitCount, 1);
  });

  it('sesi terarsip tidak dianggap bentrok', async () => {
    state.collections.sesi.set('sesi-arsip', {
      kelasId: 'kelas-a',
      judul: 'Sesi diarsipkan',
      labId: 'lab-b',
      waktuMulai: MockTimestamp.fromDate(new Date('2026-12-07T08:00:00+07:00')),
      waktuSelesai: MockTimestamp.fromDate(new Date('2026-12-07T10:00:00+07:00')),
      statusSesi: 'BELUM_DIBUKA',
      diarsipkan: true,
    });

    const hasil = await buatSesi({
      kelasId: 'kelas-c',
      judul: 'Pertemuan Pengganti',
      labId: 'lab-b',
      waktuMulai: new Date('2026-12-07T08:00:00+07:00'),
      waktuSelesai: new Date('2026-12-07T10:00:00+07:00'),
    });

    assert.equal(hasil.ok, true, JSON.stringify(hasil));
  });

  it('sesi DIBUKA tanpa arsip tetap dianggap bentrok', async () => {
    state.collections.sesi.set('sesi-dibuka', {
      kelasId: 'kelas-a',
      judul: 'Pertemuan sedang berlangsung',
      labId: 'lab-b',
      waktuMulai: MockTimestamp.fromDate(new Date('2026-12-07T08:00:00+07:00')),
      waktuSelesai: MockTimestamp.fromDate(new Date('2026-12-07T10:00:00+07:00')),
      statusSesi: 'DIBUKA',
      diarsipkan: false,
    });

    const hasil = await buatSesi({
      kelasId: 'kelas-c',
      judul: 'Pertemuan Pengganti',
      labId: 'lab-b',
      waktuMulai: new Date('2026-12-07T08:00:00+07:00'),
      waktuSelesai: new Date('2026-12-07T10:00:00+07:00'),
    });

    assert.equal(hasil.ok, false);
    if (!hasil.ok) assert.match(hasil.pesan, /Lab Informatika B/i);
  });

  it('sesi mendatang tanpa field diarsipkan tetap dianggap bentrok', async () => {
    state.collections.sesi.set('sesi-legacy', {
      kelasId: 'kelas-a',
      judul: 'Sesi lama tanpa arsip',
      labId: 'lab-b',
      waktuMulai: MockTimestamp.fromDate(new Date('2026-12-07T08:00:00+07:00')),
      waktuSelesai: MockTimestamp.fromDate(new Date('2026-12-07T10:00:00+07:00')),
      statusSesi: 'BELUM_DIBUKA',
    });

    const hasil = await buatSesi({
      kelasId: 'kelas-c',
      judul: 'Pertemuan Pengganti',
      labId: 'lab-b',
      waktuMulai: new Date('2026-12-07T08:00:00+07:00'),
      waktuSelesai: new Date('2026-12-07T10:00:00+07:00'),
    });

    assert.equal(hasil.ok, false);
    if (!hasil.ok) assert.match(hasil.pesan, /Lab Informatika B/i);
  });

  it('pemulihan kelas Aslab menolak sesi mendatang yang bentrok', async () => {
    state.collections.kelas.set('kelas-pulih', {
      namaPraktikum: 'Praktikum Arsip A1 - 2026',
      hari: 'Rabu',
      jamMulai: '13:00',
      jamSelesai: '15:00',
      asistenUid: 'uid-asp-1',
      asistenUids: ['uid-asp-1'],
      labId: 'lab-c',
      diarsipkan: true,
    });
    state.collections.sesi.set('sesi-pulih', {
      kelasId: 'kelas-pulih',
      judul: 'Pertemuan Pulih',
      labId: 'lab-c',
      waktuMulai: MockTimestamp.fromDate(new Date('2026-12-07T08:00:00+07:00')),
      waktuSelesai: MockTimestamp.fromDate(new Date('2026-12-07T10:00:00+07:00')),
      statusSesi: 'BELUM_DIBUKA',
      diarsipkan: false,
    });
    state.collections.sesi.set('sesi-peer', {
      kelasId: 'kelas-a',
      judul: 'Pertemuan Kelas A',
      labId: 'lab-b',
      waktuMulai: MockTimestamp.fromDate(new Date('2026-12-07T08:00:00+07:00')),
      waktuSelesai: MockTimestamp.fromDate(new Date('2026-12-07T10:00:00+07:00')),
      statusSesi: 'BELUM_DIBUKA',
      diarsipkan: false,
    });

    const hasil = await pulihkanKelasAslab('kelas-pulih');

    assert.equal(hasil.ok, false);
    if (!hasil.ok) assert.equal(hasil.alasan, 'JADWAL_BENTROK');
    assert.equal(state.collections.kelas.get('kelas-pulih').diarsipkan, true);
  });

  it('pemulihan kelas Asisten menolak sesi mendatang yang bentrok', async () => {
    state.currentUser = {
      uid: 'uid-asp-1',
      getIdToken: async () => 'token-asp-mock',
    };
    state.collections.kelas.set('kelas-pulih', {
      namaPraktikum: 'Praktikum Arsip A1 - 2026',
      hari: 'Rabu',
      jamMulai: '13:00',
      jamSelesai: '15:00',
      asistenUid: 'uid-asp-1',
      asistenUids: ['uid-asp-1'],
      labId: 'lab-c',
      diarsipkan: true,
    });
    state.collections.sesi.set('sesi-pulih', {
      kelasId: 'kelas-pulih',
      judul: 'Pertemuan Pulih',
      labId: 'lab-c',
      waktuMulai: MockTimestamp.fromDate(new Date('2026-12-07T08:00:00+07:00')),
      waktuSelesai: MockTimestamp.fromDate(new Date('2026-12-07T10:00:00+07:00')),
      statusSesi: 'BELUM_DIBUKA',
      diarsipkan: false,
    });
    state.collections.sesi.set('sesi-peer', {
      kelasId: 'kelas-a',
      judul: 'Pertemuan Kelas A',
      labId: 'lab-b',
      waktuMulai: MockTimestamp.fromDate(new Date('2026-12-07T08:00:00+07:00')),
      waktuSelesai: MockTimestamp.fromDate(new Date('2026-12-07T10:00:00+07:00')),
      statusSesi: 'BELUM_DIBUKA',
      diarsipkan: false,
    });

    const hasil = await pulihkanKelasAsisten('kelas-pulih');

    assert.equal(hasil.ok, false);
    if (!hasil.ok) assert.equal(hasil.alasan, 'JADWAL_BENTROK');
    assert.equal(state.collections.kelas.get('kelas-pulih').diarsipkan, true);
  });

  it('fallback labId kelas mendeteksi sesi pembanding lama tanpa labId pada buatSesi dan ubahKelasAslab', async () => {
    state.collections.sesi.set('sesi-legacy-lab', {
      kelasId: 'kelas-a',
      judul: 'Sesi Lama Tanpa Lab',
      waktuMulai: MockTimestamp.fromDate(new Date('2026-12-07T08:00:00+07:00')),
      waktuSelesai: MockTimestamp.fromDate(new Date('2026-12-07T10:00:00+07:00')),
      statusSesi: 'BELUM_DIBUKA',
      diarsipkan: false,
    });

    const hasilBuat = await buatSesi({
      kelasId: 'kelas-c',
      judul: 'Sesi Pengganti',
      labId: 'lab-b',
      waktuMulai: new Date('2026-12-07T08:00:00+07:00'),
      waktuSelesai: new Date('2026-12-07T10:00:00+07:00'),
    });

    assert.equal(hasilBuat.ok, false);
    if (!hasilBuat.ok) assert.match(hasilBuat.pesan, /Lab Informatika B/i);

    resetState();
    state.collections.kelas.set('kelas-ubah-lab', {
      namaPraktikum: 'Praktikum Ubah Lab D1 - 2026',
      hari: 'Selasa',
      jamMulai: '13:00',
      jamSelesai: '15:00',
      asistenUid: 'uid-asp-3',
      asistenUids: ['uid-asp-3'],
      labId: 'lab-c',
      diarsipkan: false,
    });
    state.collections.sesi.set('sesi-target-lab', {
      kelasId: 'kelas-ubah-lab',
      judul: 'Sesi Target',
      labId: 'lab-c',
      waktuMulai: MockTimestamp.fromDate(new Date('2026-12-07T08:00:00+07:00')),
      waktuSelesai: MockTimestamp.fromDate(new Date('2026-12-07T10:00:00+07:00')),
      statusSesi: 'BELUM_DIBUKA',
      diarsipkan: false,
    });
    state.collections.sesi.set('sesi-legacy-lab', {
      kelasId: 'kelas-a',
      judul: 'Sesi Lama Tanpa Lab',
      waktuMulai: MockTimestamp.fromDate(new Date('2026-12-07T08:00:00+07:00')),
      waktuSelesai: MockTimestamp.fromDate(new Date('2026-12-07T10:00:00+07:00')),
      statusSesi: 'BELUM_DIBUKA',
      diarsipkan: false,
    });

    const hasilUbah = await ubahKelasAslab('kelas-ubah-lab', {
      labId: 'lab-b',
    });

    assert.equal(hasilUbah.ok, false);
    if (!hasilUbah.ok) {
      assert.equal(hasilUbah.alasan, 'JADWAL_BENTROK');
      assert.match(hasilUbah.pesan, /Lab Informatika B/i);
    }
  });

  it('buatSesiMingguan mengizinkan tanggal yang hanya memiliki sesi DITUTUP', async () => {
    state.collections.sesi.set('sesi-ditutup-tanggal', {
      kelasId: 'kelas-a',
      judul: 'Pertemuan Sebelumnya',
      labId: 'lab-b',
      waktuMulai: MockTimestamp.fromDate(new Date('2026-12-07T08:00:00+07:00')),
      waktuSelesai: MockTimestamp.fromDate(new Date('2026-12-07T10:00:00+07:00')),
      statusSesi: 'DITUTUP',
      diarsipkan: false,
    });

    const hasil = await buatSesiMingguan({
      kelasId: 'kelas-a',
      judulAwalan: 'Sesi Pengganti',
      labId: 'lab-b',
      tanggalMulai: new Date(2026, 11, 7, 0, 0, 0, 0),
      jumlahPertemuan: 1,
      jamMulai: '08:00',
      jamSelesai: '10:00',
    });

    assert.equal(hasil.ok, true, JSON.stringify(hasil));
    if (hasil.ok) assert.equal(hasil.data.jumlahDibuat, 1);
    assert.equal(state.batchCommitCount, 1);
  });

  it('pesan bentrok sesi menyertakan identitas asisten dan judul sesi pembanding', async () => {
    state.collections.kelas.get('kelas-c').asistenUid = 'uid-asp-1';
    state.collections.kelas.get('kelas-c').asistenUids = ['uid-asp-1'];
    state.collections.sesi.set('sesi-asisten-pembanding', {
      kelasId: 'kelas-c',
      judul: 'Sesi Pembanding Asisten',
      labId: 'lab-c',
      waktuMulai: MockTimestamp.fromDate(new Date('2026-12-07T08:00:00+07:00')),
      waktuSelesai: MockTimestamp.fromDate(new Date('2026-12-07T10:00:00+07:00')),
      statusSesi: 'BELUM_DIBUKA',
      diarsipkan: false,
    });

    const hasil = await buatSesi({
      kelasId: 'kelas-a',
      judul: 'Sesi Target Asisten',
      labId: 'lab-b',
      waktuMulai: new Date('2026-12-07T08:00:00+07:00'),
      waktuSelesai: new Date('2026-12-07T10:00:00+07:00'),
    });

    assert.equal(hasil.ok, false);
    if (!hasil.ok) {
      assert.equal(hasil.alasan, 'JADWAL_BENTROK');
      assert.match(hasil.pesan, /M Farhan Abdul Azis \(24060122140101\)/);
      assert.match(hasil.pesan, /Sesi Pembanding Asisten/);
    }
  });

  it('pesan bentrok sesi menyertakan identitas praktikan dan judul sesi pembanding', async () => {
    state.collections.keanggotaan.set('kelas-a_uid-prak-1', {
      kelasId: 'kelas-a',
      uid: 'uid-prak-1',
      peran: 'PRAKTIKAN',
      status: 'AKTIF',
      nama: 'Syafira Azka Ramadhani',
      nim: '24060124130088',
    });
    state.collections.keanggotaan.set('kelas-c_uid-prak-1', {
      kelasId: 'kelas-c',
      uid: 'uid-prak-1',
      peran: 'PRAKTIKAN',
      status: 'AKTIF',
      nama: 'Syafira Azka Ramadhani',
      nim: '24060124130088',
    });
    state.collections.sesi.set('sesi-praktikan-pembanding', {
      kelasId: 'kelas-c',
      judul: 'Sesi Pembanding Praktikan',
      labId: 'lab-c',
      waktuMulai: MockTimestamp.fromDate(new Date('2026-12-07T08:00:00+07:00')),
      waktuSelesai: MockTimestamp.fromDate(new Date('2026-12-07T10:00:00+07:00')),
      statusSesi: 'BELUM_DIBUKA',
      diarsipkan: false,
    });

    const hasil = await buatSesi({
      kelasId: 'kelas-a',
      judul: 'Sesi Target Praktikan',
      labId: 'lab-b',
      waktuMulai: new Date('2026-12-07T08:00:00+07:00'),
      waktuSelesai: new Date('2026-12-07T10:00:00+07:00'),
    });

    assert.equal(hasil.ok, false);
    if (!hasil.ok) {
      assert.equal(hasil.alasan, 'JADWAL_BENTROK');
      assert.match(hasil.pesan, /Syafira Azka Ramadhani \(24060124130088\)/);
      assert.match(hasil.pesan, /Sesi Pembanding Praktikan/);
    }
  });

  it('pesan bentrok jadwal rutin menyertakan identitas asisten dan praktikan', async () => {
    const hasilTambahKelas = await tambahKelasAslab({
      namaPraktikum: 'Algoritma D1 - 2026',
      hari: 'Senin',
      jamMulai: '09:00',
      jamSelesai: '11:00',
      asistenUids: ['uid-asp-1'],
      labId: 'lab-c',
      gracePeriodMenit: 15,
    });

    assert.equal(hasilTambahKelas.ok, false);
    if (!hasilTambahKelas.ok) {
      assert.equal(hasilTambahKelas.alasan, 'JADWAL_BENTROK');
      assert.match(hasilTambahKelas.pesan, /M Farhan Abdul Azis/);
      assert.match(hasilTambahKelas.pesan, /24060122140101/);
    }

    const siapkanKonflikJadwalPraktikan = () => {
      state.collections.kelas.set('kelas-d', {
        namaPraktikum: 'Pemrograman Web D1 - 2026',
        hari: 'Senin',
        jamMulai: '09:00',
        jamSelesai: '11:00',
        asistenUid: 'uid-asp-2',
        asistenUids: ['uid-asp-2'],
        labId: 'lab-c',
        diarsipkan: false,
      });
      state.collections.keanggotaan.set('kelas-a_uid-prak-1', {
        kelasId: 'kelas-a',
        uid: 'uid-prak-1',
        peran: 'PRAKTIKAN',
        status: 'AKTIF',
      });
    };

    resetState();
    siapkanKonflikJadwalPraktikan();
    const hasilTambahPeserta = await tambahPesertaByNim(
      'kelas-d',
      '24060124130088',
    );
    assert.equal(hasilTambahPeserta.ok, false);
    if (!hasilTambahPeserta.ok) {
      assert.equal(hasilTambahPeserta.alasan, 'JADWAL_BENTROK');
      assert.match(hasilTambahPeserta.pesan, /Syafira Azka Ramadhani/);
      assert.match(hasilTambahPeserta.pesan, /24060124130088/);
    }

    resetState();
    siapkanKonflikJadwalPraktikan();
    const baris = parseBulkPraktikan(
      'nim,nama,email\n24060124130088,Syafira Azka Ramadhani,praktikan01@hadirin.test',
    );
    const hasilBulk = await simpanBulkPraktikan('kelas-d', baris);
    assert.equal(hasilBulk.ok, true, JSON.stringify(hasilBulk));
    if (hasilBulk.ok) {
      assert.equal(hasilBulk.data.gagal, 1);
      assert.match(hasilBulk.data.detailGagal[0].pesan, /Syafira Azka Ramadhani/);
      assert.match(hasilBulk.data.detailGagal[0].pesan, /24060124130088/);
    }
    assert.equal(state.fetchCalls.length, 0);

    resetState();
    siapkanKonflikJadwalPraktikan();
    state.collections.keanggotaan.set('kelas-c_uid-prak-1', {
      kelasId: 'kelas-c',
      uid: 'uid-prak-1',
      peran: 'PRAKTIKAN',
      status: 'AKTIF',
    });
    const hasilPindah = await pindahkanAnggotaKelas({
      idKeanggotaan: 'kelas-c_uid-prak-1',
      uidPengguna: 'uid-prak-1',
      peran: 'PRAKTIKAN',
      kelasIdAsal: 'kelas-c',
      kelasIdTujuan: 'kelas-d',
    });
    assert.equal(hasilPindah.ok, false);
    if (!hasilPindah.ok) {
      assert.equal(hasilPindah.alasan, 'JADWAL_BENTROK');
      assert.match(hasilPindah.pesan, /Syafira Azka Ramadhani/);
      assert.match(hasilPindah.pesan, /24060124130088/);
    }
  });

  it('pesan bentrok ruang lab menyebutkan ID lab', async () => {
    const hasil = await tambahKelasAslab({
      namaPraktikum: 'Algoritma D1 - 2026',
      hari: 'Senin',
      jamMulai: '10:09',
      jamSelesai: '12:09',
      asistenUids: ['uid-asp-3'],
      labId: 'lab-b',
      gracePeriodMenit: 15,
    });

    assert.equal(hasil.ok, false);
    if (!hasil.ok) {
      assert.equal(hasil.alasan, 'JADWAL_BENTROK');
      assert.match(hasil.pesan, /lab-b/i);
      assert.match(hasil.pesan, /Struktur Data A1 - 2026/);
    }
  });

  it('pesan bentrok jadwal saat pindah asisten menyertakan identitas asisten', async () => {
    state.collections.kelas.set('kelas-d', {
      namaPraktikum: 'Pemrograman Web D1 - 2026',
      hari: 'Senin',
      jamMulai: '09:00',
      jamSelesai: '11:00',
      asistenUid: 'uid-asp-2',
      asistenUids: ['uid-asp-2'],
      labId: 'lab-c',
      diarsipkan: false,
    });

    const hasil = await pindahkanAnggotaKelas({
      idKeanggotaan: 'kelas-c_uid-asp-1',
      uidPengguna: 'uid-asp-1',
      peran: 'ASISTEN',
      kelasIdAsal: 'kelas-c',
      kelasIdTujuan: 'kelas-d',
    });

    assert.equal(hasil.ok, false);
    if (!hasil.ok) {
      assert.equal(hasil.alasan, 'JADWAL_BENTROK');
      assert.match(hasil.pesan, /M Farhan Abdul Azis/);
      assert.match(hasil.pesan, /24060122140101/);
    }
  });

  it('sesi dengan status tidak dikenal tidak memblokir penambahan praktikan', async () => {
    state.collections.kelas.set('kelas-d', {
      namaPraktikum: 'Pemrograman Web D1 - 2026',
      hari: 'Selasa',
      jamMulai: '08:00',
      jamSelesai: '10:00',
      asistenUid: 'uid-asp-2',
      asistenUids: ['uid-asp-2'],
      labId: 'lab-c',
      diarsipkan: false,
    });
    state.collections.keanggotaan.set('kelas-a_uid-prak-1', {
      kelasId: 'kelas-a',
      uid: 'uid-prak-1',
      peran: 'PRAKTIKAN',
      status: 'AKTIF',
    });
    state.collections.sesi.set('sesi-kelas-a-invalid', {
      kelasId: 'kelas-a',
      judul: 'Status sesi tidak dikenal',
      labId: 'lab-b',
      waktuMulai: MockTimestamp.fromDate(
        new Date('2026-12-07T08:00:00+07:00'),
      ),
      waktuSelesai: MockTimestamp.fromDate(
        new Date('2026-12-07T10:00:00+07:00'),
      ),
      statusSesi: 'STATUS_TIDAK_VALID',
      diarsipkan: false,
    });
    state.collections.sesi.set('sesi-kelas-d-aktif', {
      kelasId: 'kelas-d',
      judul: 'Sesi tujuan aktif',
      labId: 'lab-c',
      waktuMulai: MockTimestamp.fromDate(
        new Date('2026-12-07T08:00:00+07:00'),
      ),
      waktuSelesai: MockTimestamp.fromDate(
        new Date('2026-12-07T10:00:00+07:00'),
      ),
      statusSesi: 'BELUM_DIBUKA',
      diarsipkan: false,
    });

    const hasil = await tambahPesertaByNim('kelas-d', '24060124130088');

    assert.equal(hasil.ok, true, JSON.stringify(hasil));
  });
});