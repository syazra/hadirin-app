const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

try {
  require('tsx/cjs');
} catch {
  // Loader sudah aktif jika dijalankan melalui `tsx --test`
}

const projectRoot = path.resolve(__dirname, '../..');
const srcRoot = path.join(projectRoot, 'src');

const state = {
  firebaseAvailable: true,
  currentUser: {
    uid: 'uid-aslab-1',
    async getIdToken() {
      return 'mock-id-token-aslab';
    },
  },
  collections: {
    pengguna: new Map(),
    laboratorium: new Map(),
    kelas: new Map(),
    keanggotaan: new Map(),
  },
  autoIdCounter: 1,
  writesCount: 0,
  batchCommitCount: 0,
  lastFetchCall: null,
  mockFetchResponse: null,
};

function resetState() {
  state.firebaseAvailable = true;
  state.currentUser = {
    uid: 'uid-aslab-1',
    async getIdToken() {
      return 'mock-id-token-aslab';
    },
  };
  state.collections.pengguna.clear();
  state.collections.laboratorium.clear();
  state.collections.kelas.clear();
  state.collections.keanggotaan.clear();
  state.autoIdCounter = 1;
  state.writesCount = 0;
  state.batchCommitCount = 0;
  state.lastFetchCall = null;
  state.mockFetchResponse = null;

  state.collections.laboratorium.set('lab-b', {
    kodeLab: 'B',
    nama: 'Lab Informatika B',
    lokasiGedung: 'Gedung E Lt. 2',
    latitude: -7.0482,
    longitude: 110.4407,
    radiusPresensi: 40,
    aktif: true,
  });

  state.collections.kelas.set('kelas-jarkom-c1', {
    namaPraktikum: 'Jaringan Komputer C1 - 2026',
    mataKuliah: 'Jaringan Komputer',
    kodeKelas: 'C1',
    tahun: 2026,
    asistenUid: '',
    labId: 'lab-b',
    kodeLab: 'B',
    gracePeriodMenit: 15,
    nominalDenda: 10000,
    diarsipkan: false,
  });

  state.collections.pengguna.set('uid-aslab-1', {
    nama: 'Admin Lab',
    nim: '24060121130001',
    email: 'aslab@hadirin.test',
    peran: 'ASLAB',
  });
}

const firestoreMock = {
  collection(_db, namaKoleksi) {
    return { tipe: 'collection', namaKoleksi };
  },
  doc(_db, namaKoleksi, id) {
    const docId = id ?? `auto-${namaKoleksi}-${state.autoIdCounter++}`;
    return { tipe: 'doc', namaKoleksi, id: docId };
  },
  where(field, op, value) {
    return { tipe: 'where', field, op, value };
  },
  query(colRef, ...clauses) {
    return { tipe: 'query', namaKoleksi: colRef.namaKoleksi, clauses };
  },
  serverTimestamp() {
    return new Date('2026-12-02T08:00:00.000Z');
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
        docs.push({
          id,
          data: () => ({ ...raw }),
        });
      }
    }

    return {
      empty: docs.length === 0,
      docs,
    };
  },
  async addDoc(colRef, payload) {
    state.writesCount += 1;
    const col = state.collections[colRef.namaKoleksi];
    const id = `auto-${colRef.namaKoleksi}-${state.autoIdCounter++}`;
    col.set(id, { ...payload });
    return { id };
  },
  writeBatch() {
    const ops = [];
    return {
      set(docRef, payload) {
        ops.push(() => {
          state.writesCount += 1;
          state.collections[docRef.namaKoleksi].set(docRef.id, { ...payload });
        });
      },
      async commit() {
        state.batchCommitCount += 1;
        for (const apply of ops) {
          apply();
        }
      },
    };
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
  TEMPLATE_CSV_BULK,
  formatNamaPraktikum,
  parseBulkKelasLab,
  parseBulkPraktikan,
  parseBulkAsisten,
} = require('../../src/utils/bulk-parser.ts');
const {
  simpanBulkKelasLab,
  simpanBulkPraktikan,
  simpanBulkAsisten,
  simpanSingleAsisten,
} = require('../../src/services/bulk-insert-service.ts');

describe('Bulk & Single Insert: Template, Parser, dan Service', () => {
  const originalFetch = global.fetch;
  const originalApiUrl = process.env.EXPO_PUBLIC_API_BASE_URL;

  beforeEach(() => {
    resetState();
    process.env.EXPO_PUBLIC_API_BASE_URL = 'https://proxy-hadirin.test';
    global.fetch = async (url, init) => {
      state.lastFetchCall = {
        url: String(url),
        method: init?.method,
        headers: init?.headers,
        body: init?.body ? JSON.parse(String(init.body)) : null,
      };
      return {
        ok: true,
        status: 200,
        json: async () =>
          state.mockFetchResponse ?? {
            ok: true,
            data: {
              totalDiproses: 1,
              berhasil: 1,
              gagal: 0,
              detailGagal: [],
              akunDiproses: [],
            },
          },
      };
    };
  });

  afterEach(() => {
    global.fetch = originalFetch;
    process.env.EXPO_PUBLIC_API_BASE_URL = originalApiUrl;
  });

  it('menyediakan 3 template CSV sesuai struktur kolom terbaru', () => {
    const tplKelas = TEMPLATE_CSV_BULK.KELAS_LAB;
    const tplPraktikan = TEMPLATE_CSV_BULK.PRAKTIKAN;
    const tplAsisten = TEMPLATE_CSV_BULK.ASISTEN;

    assert.equal(tplKelas.namaFile, 'template-bulk-kelas-lab.csv');
    assert.ok(tplKelas.konten.startsWith('mataKuliah,kodeKelas,tahun,kodeLab,gracePeriodMenit'));

    assert.equal(tplPraktikan.namaFile, 'template-bulk-praktikan.csv');
    assert.ok(tplPraktikan.konten.startsWith('nim,nama,email'));

    assert.equal(tplAsisten.namaFile, 'template-bulk-asisten.csv');
    assert.ok(tplAsisten.konten.startsWith('nim,nama,email,mataKuliah,kodeKelas,tahun'));
  });

  it('memformat nama praktikum dan memvalidasi CSV KELAS_LAB', () => {
    assert.equal(
      formatNamaPraktikum('Jaringan Komputer', 'c1', 2026),
      'Jaringan Komputer C1 - 2026',
    );

    const csv = [
      'mataKuliah,kodeKelas,tahun,kodeLab,gracePeriodMenit',
      'Jaringan Komputer,C1,2026,B,15',
      'Jaringan Komputer,C1,2026,C,15',
      'Jaringan Komputer,C2,2026,Z,15',
    ].join('\n');

    const hasilParse = parseBulkKelasLab(csv);

    assert.equal(state.writesCount, 0);
    assert.equal(hasilParse.length, 3);
    assert.equal(hasilParse[0].lengkap, true);
    assert.equal(hasilParse[0].data.namaPraktikum, 'Jaringan Komputer C1 - 2026');

    assert.equal(hasilParse[1].lengkap, false);
    assert.ok(hasilParse[1].pesanError.some((p) => p.includes('Duplikat kelas')));

    assert.equal(hasilParse[2].lengkap, false);
    assert.ok(hasilParse[2].pesanError.some((p) => p.includes('Kode lab wajib')));
  });

  it('menyimpan baris KELAS_LAB ACCEPTED secara batch dengan asistenUid tunggal dan field terpisah', async () => {
    const csv = [
      'mataKuliah,kodeKelas,tahun,kodeLab,gracePeriodMenit',
      'Jaringan Komputer,C1,2026,B,15', // duplikat di Firestore -> gagal
      'Jaringan Komputer,C2,2026,B,15', // baru -> ACCEPTED -> berhasil
      'Jaringan Komputer,C3,2026,B,15', // DENIED -> diabaikan
    ].join('\n');

    const baris = parseBulkKelasLab(csv);
    baris[0].status = 'ACCEPTED';
    baris[1].status = 'ACCEPTED';
    baris[2].status = 'DENIED';

    const hasil = await simpanBulkKelasLab(baris);
    assert.equal(hasil.ok, true);
    if (hasil.ok) {
      assert.equal(hasil.data.totalDiproses, 2);
      assert.equal(hasil.data.berhasil, 1);
      assert.equal(hasil.data.gagal, 1);
      assert.equal(hasil.data.detailGagal[0].nomorBaris, 2);
    }

    assert.equal(state.batchCommitCount, 1);

    const semuaKelas = Array.from(state.collections.kelas.values());
    const kelasBaru = semuaKelas.find(
      (k) => k.namaPraktikum === 'Jaringan Komputer C2 - 2026',
    );
    assert.ok(kelasBaru);
    assert.equal(kelasBaru.mataKuliah, 'Jaringan Komputer');
    assert.equal(kelasBaru.kodeKelas, 'C2');
    assert.equal(kelasBaru.tahun, 2026);
    assert.equal(kelasBaru.asistenUid, '');
    assert.equal('asistenUids' in kelasBaru, false);
  });

  it('memvalidasi CSV PRAKTIKAN dan mengirim hanya baris ACCEPTED ke /api/import-pengguna', async () => {
    const csv = [
      'nim,nama,email',
      '24060124130088,Syafira Azka Ramadhani,praktikan01@hadirin.test',
      '24060124120024,Ruth Septriana Sipangkar,praktikan02@hadirin.test',
    ].join('\n');

    const baris = parseBulkPraktikan(csv);
    baris[0].status = 'ACCEPTED';
    baris[1].status = 'DENIED';

    const hasil = await simpanBulkPraktikan('kelas-jarkom-c1', baris);
    assert.equal(hasil.ok, true);
    assert.equal(state.lastFetchCall.url, 'https://proxy-hadirin.test/api/import-pengguna');
    assert.deepEqual(state.lastFetchCall.body, {
      peranTarget: 'PRAKTIKAN',
      kelasId: 'kelas-jarkom-c1',
      daftarPengguna: [
        {
          nomorBaris: 2,
          nim: '24060124130088',
          nama: 'Syafira Azka Ramadhani',
          email: 'praktikan01@hadirin.test',
        },
      ],
    });
  });

  it('memvalidasi CSV ASISTEN (6 kolom), menolak bentrok rombel, dan mengirim mapping kelas ke server', async () => {
    const csv = [
      'nim,nama,email,mataKuliah,kodeKelas,tahun',
      '24060123140011,Binar Pratama,asisten01@hadirin.test,Jaringan Komputer,C1,2026',
      '24060123140011,Binar Pratama,asisten01@hadirin.test,Jaringan Komputer,C2,2026',
    ].join('\n');

    const baris = parseBulkAsisten(csv);
    assert.equal(baris[0].lengkap, true);
    assert.equal(baris[1].lengkap, false);
    assert.ok(baris[1].pesanError.some((p) => p.includes('dua rombel')));

    baris[0].status = 'ACCEPTED';
    const hasil = await simpanBulkAsisten(baris);
    assert.equal(hasil.ok, true);
    assert.deepEqual(state.lastFetchCall.body, {
      peranTarget: 'ASISTEN',
      daftarPengguna: [
        {
          nomorBaris: 2,
          nim: '24060123140011',
          nama: 'Binar Pratama',
          email: 'asisten01@hadirin.test',
          mataKuliah: 'Jaringan Komputer',
          kodeKelas: 'C1',
          tahun: 2026,
        },
      ],
    });
  });

  it('mendukung single insert asisten dengan mataKuliah, kodeKelas, dan tahun', async () => {
    const hasil = await simpanSingleAsisten({
      nim: '24060123140012',
      nama: 'Qilla Ananda',
      email: 'asisten02@hadirin.test',
      mataKuliah: 'Jaringan Komputer',
      kodeKelas: 'C2',
      tahun: 2026,
    });

    assert.equal(hasil.ok, true);
    assert.deepEqual(state.lastFetchCall.body, {
      peranTarget: 'ASISTEN',
      daftarPengguna: [
        {
          nomorBaris: 1,
          nim: '24060123140012',
          nama: 'Qilla Ananda',
          email: 'asisten02@hadirin.test',
          mataKuliah: 'Jaringan Komputer',
          kodeKelas: 'C2',
          tahun: 2026,
        },
      ],
    });
  });
});