const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

// Daftarkan loader TypeScript (tsx) bila tersedia agar bisa require file .ts langsung
try {
  require('tsx/cjs');
} catch {
  // Jika sudah dijalankan lewat `tsx --test`, loader sudah aktif
}

const projectRoot = path.resolve(__dirname, '../..');
const srcRoot = path.join(projectRoot, 'src');

// State mock Firestore in-memory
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
  state.lastFetchCall = null;
  state.mockFetchResponse = null;

  // Seed master laboratorium B, C, D, AP
  state.collections.laboratorium.set('lab-b', {
    kodeLab: 'B',
    nama: 'Lab Informatika B',
    lokasiGedung: 'Gedung E Lt. 2',
    latitude: -7.0482,
    longitude: 110.4407,
    radiusPresensi: 40,
    aktif: true,
  });

  // Seed kelas target
  state.collections.kelas.set('kelas-jarkom-c1', {
    namaPraktikum: 'Jaringan Komputer C1 - 2026',
    mataKuliah: 'Jaringan Komputer',
    kodeKelas: 'C1',
    tahun: 2026,
    asistenUid: '',
    asistenUids: [],
    labId: 'lab-b',
    kodeLab: 'B',
    gracePeriodMenit: 15,
    nominalDenda: 10000,
    diarsipkan: false,
  });

  // Seed akun pengguna untuk pengujian praktikan & asisten
  state.collections.pengguna.set('uid-prk-1', {
    nama: 'Syafira Azka Ramadhani',
    nim: '24060124130088',
    email: 'azka@hadirin.test',
    peran: 'PRAKTIKAN',
    kodePeserta: 'PRK-088',
  });

  state.collections.pengguna.set('uid-prk-2', {
    nama: 'Binar Ridha Wirirtanaya',
    nim: '24060124130089',
    email: 'binar@hadirin.test',
    peran: 'PRAKTIKAN',
    kodePeserta: 'PRK-089',
  });

  state.collections.pengguna.set('uid-asp-1', {
    nama: 'M Farhan Abdul Azis',
    nim: '24060122140101',
    email: 'farhan@hadirin.test',
    peran: 'ASISTEN',
  });

  state.collections.pengguna.set('uid-aslab-1', {
    nama: 'Admin Lab',
    nim: '24060121130001',
    email: 'aslab@hadirin.test',
    peran: 'ASLAB',
  });
}

// Mock modul @/lib/firebase dan @react-native-firebase/firestore
const firestoreMock = {
  collection(_db, namaKoleksi) {
    return { tipe: 'collection', namaKoleksi };
  },
  doc(_db, namaKoleksi, id) {
    return { tipe: 'doc', namaKoleksi, id };
  },
  where(field, op, value) {
    return { tipe: 'where', field, op, value };
  },
  query(colRef, ...clauses) {
    return { tipe: 'query', namaKoleksi: colRef.namaKoleksi, clauses };
  },
  serverTimestamp() {
    return new Date('2026-11-29T08:00:00.000Z');
  },
  arrayUnion(...items) {
    return { __arrayUnion: items };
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
  async setDoc(docRef, payload) {
    state.writesCount += 1;
    state.collections[docRef.namaKoleksi].set(docRef.id, { ...payload });
  },
  async updateDoc(docRef, patch) {
    state.writesCount += 1;
    const col = state.collections[docRef.namaKoleksi];
    const lama = col.get(docRef.id) ?? {};
    const baru = { ...lama };

    for (const [key, val] of Object.entries(patch)) {
      if (val && typeof val === 'object' && Array.isArray(val.__arrayUnion)) {
        const arrLama = Array.isArray(lama[key]) ? lama[key] : [];
        const setGabung = new Set([...arrLama, ...val.__arrayUnion]);
        baru[key] = Array.from(setGabung);
      } else {
        baru[key] = val;
      }
    }

    col.set(docRef.id, baru);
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

const { buatTemplateBulk } = require('../../src/utils/bulk-template-generator.ts');
const {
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

describe('Fase 2: Template, Parser, dan Bulk/Single Insert Service', () => {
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

  it('membuat 3 template CSV terpisah sesuai jenis entitas', () => {
    const tplKelas = buatTemplateBulk('KELAS_LAB');
    const tplPraktikan = buatTemplateBulk('PRAKTIKAN');
    const tplAsisten = buatTemplateBulk('ASISTEN');

    assert.equal(tplKelas.namaFile, 'template-bulk-kelas-lab.csv');
    assert.ok(tplKelas.kontenCsv.includes('mataKuliah,kodeKelas,tahun,kodeLab'));
    assert.equal(tplKelas.kontenCsv.includes('nominalDenda'), false);

    assert.equal(tplPraktikan.namaFile, 'template-bulk-praktikan.csv');
    assert.ok(tplPraktikan.kontenCsv.includes('nim,nama,email,kodePeserta'));

    assert.equal(tplAsisten.namaFile, 'template-bulk-asisten.csv');
    assert.ok(tplAsisten.kontenCsv.includes('nim,nama,email'));
  });

  it('memformat nama praktikum menjadi "Jaringan Komputer C1 - 2026" dan memvalidasi enum KodeLab', () => {
    assert.equal(
      formatNamaPraktikum('Jaringan Komputer', 'c1', 2026),
      'Jaringan Komputer C1 - 2026',
    );

    const csv = [
      'mataKuliah,kodeKelas,tahun,kodeLab,gracePeriodMenit,nominalDenda',
      'Jaringan Komputer,C1,2026,B,15,10000',
      'Jaringan Komputer,C1,2026,C,15,10000',
      'Jaringan Komputer,C2,2026,Z,15,10000',
    ].join('\n');

    const hasilParse = parseBulkKelasLab(csv);

    // Tahap preview tidak boleh menulis ke database
    assert.equal(state.writesCount, 0);
    assert.equal(hasilParse.length, 3);

    // Baris 1 valid
    assert.equal(hasilParse[0].lengkap, true);
    assert.equal(hasilParse[0].status, 'PENDING');
    assert.equal(hasilParse[0].data.namaPraktikum, 'Jaringan Komputer C1 - 2026');
    assert.equal(hasilParse[0].data.nominalDenda, undefined);

    // Baris 2 duplikat nama praktikum dalam 1 file
    assert.equal(hasilParse[1].lengkap, false);
    assert.ok(hasilParse[1].pesanError.some((p) => p.includes('Duplikat kelas')));

    // Baris 3 kodeLab Z di luar enum B|C|D|AP
    assert.equal(hasilParse[2].lengkap, false);
    assert.ok(hasilParse[2].pesanError.some((p) => p.includes('Kode lab wajib')));
  });

  it('hanya menyimpan baris KELAS_LAB yang berstatus ACCEPTED dan menolak duplikat di Firestore', async () => {
    const csv = [
      'mataKuliah,kodeKelas,tahun,kodeLab,gracePeriodMenit,nominalDenda',
      'Jaringan Komputer,C1,2026,B,15,10000', // sudah ada di seed kelas -> gagal saat simpan
      'Jaringan Komputer,C2,2026,B,15,10000', // baru -> ACCEPTED -> berhasil
      'Jaringan Komputer,C3,2026,B,15,10000', // DENIED -> harus diabaikan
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

    const semuaKelas = Array.from(state.collections.kelas.values());
    const kelasBaru = semuaKelas.find(
      (k) => k.namaPraktikum === 'Jaringan Komputer C2 - 2026',
    );
    assert.ok(kelasBaru);
    assert.equal(kelasBaru.nominalDenda, 5000);
    assert.equal(
      semuaKelas.some((k) => k.namaPraktikum === 'Jaringan Komputer C3 - 2026'),
      false,
    );
  });

  it('menyimpan bulk PRAKTIKAN melalui /api/import-pengguna tanpa mengubah jadwal/sesi', async () => {
    const csv = [
      'nim,nama,email',
      '24060124130088,Syafira Azka Ramadhani,praktikan01@hadirin.test',
      '24060124130089,Binar Ridha Wiritanaya,praktikan02@hadirin.test',
    ].join('\n');

    const baris = parseBulkPraktikan(csv);
    baris[0].status = 'ACCEPTED';
    baris[1].status = 'DENIED';

    const hasil = await simpanBulkPraktikan('kelas-jarkom-c1', baris);
    assert.equal(hasil.ok, true);
    if (hasil.ok) {
      assert.equal(hasil.data.totalDiproses, 1);
      assert.equal(hasil.data.berhasil, 1);
      assert.equal(hasil.data.gagal, 0);
    }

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

  it('mengirim bulk ASISTEN ke /api/import-pengguna dan meneruskan detail gagal akun ASLAB dari server', async () => {
    const csv = [
      'nim,nama,email,mataKuliah,kodeKelas,tahun',
      '24060122140101,M Farhan Abdul Azis,asisten01@hadirin.test,Jaringan Komputer,C1,2026',
      '24060121130001,Admin Lab,asisten02@hadirin.test,Jaringan Komputer,C2,2026',
    ].join('\n');

    const baris = parseBulkAsisten(csv);
    baris[0].status = 'ACCEPTED';
    baris[1].status = 'ACCEPTED';

    state.mockFetchResponse = {
      ok: true,
      data: {
        totalDiproses: 2,
        berhasil: 1,
        gagal: 1,
        detailGagal: [
          {
            nomorBaris: 3,
            pesan: 'Akun ber-role ASLAB tidak dapat ditugaskan sebagai asisten kelas.',
          },
        ],
        akunDiproses: [],
      },
    };

    const hasil = await simpanBulkAsisten(baris, 'kelas-jarkom-c1');
    assert.equal(hasil.ok, true);
    if (hasil.ok) {
      assert.equal(hasil.data.totalDiproses, 2);
      assert.equal(hasil.data.berhasil, 1);
      assert.equal(hasil.data.gagal, 1);
      assert.ok(hasil.data.detailGagal[0].pesan.includes('ASLAB'));
    }

    assert.equal(state.lastFetchCall.url, 'https://proxy-hadirin.test/api/import-pengguna');
    assert.equal(state.lastFetchCall.body.peranTarget, 'ASISTEN');
    assert.equal(state.lastFetchCall.body.kelasId, 'kelas-jarkom-c1');
    assert.equal(state.lastFetchCall.body.daftarPengguna.length, 2);
  });

  it('mendukung single insert asisten dan meneruskan penolakan duplikat dari server', async () => {
    const pertama = await simpanSingleAsisten(
      {
        nim: '24060122140101',
        nama: 'M Farhan Abdul Azis',
        email: 'asisten01@hadirin.test',
        mataKuliah: 'Jaringan Komputer',
        kodeKelas: 'C1',
        tahun: 2026,
      },
      'kelas-jarkom-c1',
    );
    assert.equal(pertama.ok, true);
    if (pertama.ok) assert.equal(pertama.data.berhasil, 1);

    state.mockFetchResponse = {
      ok: true,
      data: {
        totalDiproses: 1,
        berhasil: 0,
        gagal: 1,
        detailGagal: [
          {
            nomorBaris: 1,
            pesan: 'Asisten sudah ditugaskan pada kelas ini.',
          },
        ],
        akunDiproses: [],
      },
    };

    const kedua = await simpanSingleAsisten(
      {
        nim: '24060122140101',
        nama: 'M Farhan Abdul Azis',
        email: 'asisten01@hadirin.test',
        mataKuliah: 'Jaringan Komputer',
        kodeKelas: 'C1',
        tahun: 2026,
      },
      'kelas-jarkom-c1',
    );
    assert.equal(kedua.ok, true);
    if (kedua.ok) {
      assert.equal(kedua.data.berhasil, 0);
      assert.equal(kedua.data.gagal, 1);
      assert.ok(kedua.data.detailGagal[0].pesan.includes('sudah ditugaskan'));
    }
  });
});