const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

global.__DEV__ = false;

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
    keanggotaan: new Map(),
  },
  autoIdCounter: 1,
  writesCount: 0,
  fetchCalls: [],
  failNextGetDocs: false,
  fetchHandler: null,
  fetchError: null,
  fetchRawText: null,
  fetchResponse: {
    ok: true,
    status: 200,
    body: {
      ok: true,
      data: {
        totalDiproses: 1,
        berhasil: 1,
        gagal: 0,
        detailGagal: [],
      },
    },
  },
};

function resetState() {
  state.firebaseAvailable = true;
  state.currentUser = {
    uid: 'uid-aslab-1',
    getIdToken: async () => 'token-aslab-mock',
  };
  state.collections.pengguna.clear();
  state.collections.laboratorium.clear();
  state.collections.kelas.clear();
  state.collections.keanggotaan.clear();
  state.autoIdCounter = 1;
  state.writesCount = 0;
  state.fetchCalls = [];
  state.failNextGetDocs = false;
  state.fetchHandler = null;
  state.fetchError = null;
  state.fetchRawText = null;
  state.fetchResponse = {
    ok: true,
    status: 200,
    body: {
      ok: true,
      data: {
        totalDiproses: 1,
        berhasil: 1,
        gagal: 0,
        detailGagal: [],
      },
    },
  };

  state.collections.laboratorium.set('lab-b', {
    kodeLab: 'B',
    nama: 'Lab Informatika B',
    lokasiGedung: 'Gedung E Lt. 2',
    latitude: -7.0482,
    longitude: 110.4407,
    radiusPresensi: 40,
    aktif: true,
  });

  state.collections.laboratorium.set('lab-c', {
    kodeLab: 'C',
    nama: 'Lab Informatika C',
    lokasiGedung: 'Gedung E Lt. 2',
    latitude: -7.0483,
    longitude: 110.4408,
    radiusPresensi: 40,
    aktif: true,
  });

  state.collections.kelas.set('kelas-jarkom-c1', {
    namaPraktikum: 'Jaringan Komputer C1 - 2026',
    mataKuliah: 'Jaringan Komputer',
    kodeKelas: 'C1',
    tahun: 2026,
    hari: 'Senin',
    jamMulai: '08:00',
    jamSelesai: '10:00',
    asistenUid: '',
    asistenUids: [],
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
  doc(dbOrCol, namaKoleksi, id) {
    if (
      typeof dbOrCol === 'object' &&
      dbOrCol !== null &&
      dbOrCol.tipe === 'collection'
    ) {
      const autoId = `auto-${dbOrCol.namaKoleksi}-${state.autoIdCounter++}`;
      return { tipe: 'doc', namaKoleksi: dbOrCol.namaKoleksi, id: autoId };
    }
    return { tipe: 'doc', namaKoleksi, id };
  },
  where(field, op, value) {
    return { tipe: 'where', field, op, value };
  },
  limit(count) {
    return { tipe: 'limit', count };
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
  writeBatch() {
    const ops = [];
    return {
      set(docRef, payload) {
        ops.push({ tipe: 'set', docRef, payload });
      },
      update(docRef, patch) {
        ops.push({ tipe: 'update', docRef, patch });
      },
      async commit() {
        for (const op of ops) {
          state.writesCount += 1;
          if (op.tipe === 'set') {
            state.collections[op.docRef.namaKoleksi].set(op.docRef.id, {
              ...op.payload,
            });
          } else if (op.tipe === 'update') {
            const col = state.collections[op.docRef.namaKoleksi];
            const lama = col.get(op.docRef.id) ?? {};
            col.set(op.docRef.id, { ...lama, ...op.patch });
          }
        }
      },
    };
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
    if (state.failNextGetDocs) {
      state.failNextGetDocs = false;
      throw new Error('Firestore sementara tidak dapat memvalidasi jadwal.');
    }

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
      size: docs.length,
      docs,
      forEach(cb) {
        docs.forEach(cb);
      },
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
    col.set(docRef.id, { ...lama, ...patch });
  },
};

const authMock = {
  getIdToken: async (user) =>
    typeof user?.getIdToken === 'function'
      ? user.getIdToken()
      : 'token-aslab-mock',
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
  if (request === '@react-native-firebase/auth') {
    return authMock;
  }
  if (request === 'expo-crypto') {
    return { getRandomBytes: (length) => new Uint8Array(length) };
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

global.fetch = async (url, options) => {
  const parsedBody = options?.body ? JSON.parse(String(options.body)) : null;
  state.fetchCalls.push({
    url: String(url),
    method: options?.method ?? 'GET',
    headers: options?.headers ?? {},
    hasSignal: Boolean(options?.signal),
    body: parsedBody,
  });

  if (typeof state.fetchHandler === 'function') {
    return state.fetchHandler(String(url), options, parsedBody);
  }

  if (state.fetchError) {
    throw state.fetchError;
  }

  const rawText =
    state.fetchRawText !== null
      ? state.fetchRawText
      : JSON.stringify(state.fetchResponse.body);

  return {
    ok: state.fetchResponse.ok,
    status: state.fetchResponse.status,
    text: async () => rawText,
    json: async () => JSON.parse(rawText),
  };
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

Module._load = originalLoad;

describe('Fase 2: Template, Parser, dan Bulk/Single Insert Service', () => {
  beforeEach(() => {
    resetState();
  });

  it('membuat 3 template CSV terpisah sesuai struktur kolom terbaru (termasuk jadwal kelas & 6 kolom asisten)', () => {
    const tplKelas = buatTemplateBulk('KELAS_LAB');
    const tplPraktikan = buatTemplateBulk('PRAKTIKAN');
    const tplAsisten = buatTemplateBulk('ASISTEN');

    assert.equal(tplKelas.namaFile, 'template-bulk-kelas-lab.csv');
    assert.ok(
      tplKelas.kontenCsv.includes(
        'mataKuliah,kodeKelas,tahun,hari,jamMulai,jamSelesai,kodeLab,gracePeriodMenit',
      ),
    );
    assert.equal(tplKelas.kontenCsv.includes('nominalDenda'), false);

    assert.equal(tplPraktikan.namaFile, 'template-bulk-praktikan.csv');
    assert.ok(tplPraktikan.kontenCsv.includes('nim,nama,email,kodePeserta'));

    assert.equal(tplAsisten.namaFile, 'template-bulk-asisten.csv');
    assert.ok(
      tplAsisten.kontenCsv.includes('nim,nama,email,mataKuliah,kodeKelas,tahun'),
    );
  });

  it('memformat nama praktikum menjadi "Jaringan Komputer C1 - 2026" serta memvalidasi jadwal & enum KodeLab', () => {
    assert.equal(
      formatNamaPraktikum('Jaringan Komputer', 'c1', 2026),
      'Jaringan Komputer C1 - 2026',
    );

    const csv = [
      'mataKuliah,kodeKelas,tahun,hari,jamMulai,jamSelesai,kodeLab,gracePeriodMenit',
      'Jaringan Komputer,C1,2026,Senin,08:00,10:00,B,15',
      'Jaringan Komputer,C1,2026,Selasa,10:00,12:00,C,15',
      'Jaringan Komputer,C2,2026,Rabu,13:00,15:00,Z,15',
      'Jaringan Komputer,C3,2026,Minggu,10:00,09:00,B,15',
    ].join('\n');

    const hasilParse = parseBulkKelasLab(csv);

    assert.equal(state.writesCount, 0);
    assert.equal(hasilParse.length, 4);

    assert.equal(hasilParse[0].lengkap, true);
    assert.equal(hasilParse[0].status, 'PENDING');
    assert.equal(hasilParse[0].data.namaPraktikum, 'Jaringan Komputer C1 - 2026');
    assert.equal(hasilParse[0].data.hari, 'Senin');
    assert.equal(hasilParse[0].data.jamMulai, '08:00');
    assert.equal(hasilParse[0].data.jamSelesai, '10:00');

    assert.equal(hasilParse[1].lengkap, false);
    assert.ok(hasilParse[1].pesanError.some((p) => p.includes('Duplikat kelas')));

    assert.equal(hasilParse[2].lengkap, false);
    assert.ok(hasilParse[2].pesanError.some((p) => p.includes('Kode lab wajib')));

    assert.equal(hasilParse[3].lengkap, false);
    assert.ok(hasilParse[3].pesanError.length > 0);
  });

  it('menyimpan baris KELAS_LAB baru beserta hari, jamMulai, jamSelesai dan menolak duplikat di Firestore', async () => {
    const csv = [
      'mataKuliah,kodeKelas,tahun,hari,jamMulai,jamSelesai,kodeLab,gracePeriodMenit',
      'Jaringan Komputer,C1,2026,Senin,08:00,10:00,B,15',
      'Jaringan Komputer,C2,2026,Selasa,13:00,15:00,B,15',
    ].join('\n');

    const baris = parseBulkKelasLab(csv);
    const hasil = await simpanBulkKelasLab(baris);

    assert.equal(hasil.ok, true, JSON.stringify(hasil));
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
    assert.equal(kelasBaru.hari, 'Selasa');
    assert.equal(kelasBaru.jamMulai, '13:00');
    assert.equal(kelasBaru.jamSelesai, '15:00');
    assert.equal(kelasBaru.nominalDenda, 5000);
  });

  it('mengirim baris PRAKTIKAN valid ke /api/import-pengguna beserta AbortSignal tanpa mengubah jadwal/sesi', async () => {
    const csv = [
      'nim,nama,email',
      '24060124130088,Syafira Azka Ramadhani,praktikan01@hadirin.test',
    ].join('\n');

    const baris = parseBulkPraktikan(csv);
    const hasil = await simpanBulkPraktikan('kelas-jarkom-c1', baris);

    assert.equal(hasil.ok, true, JSON.stringify(hasil));
    if (hasil.ok) {
      assert.equal(hasil.data.totalDiproses, 1);
      assert.equal(hasil.data.berhasil, 1);
      assert.equal(hasil.data.gagal, 0);
    }

    assert.equal(state.fetchCalls.length, 1);
    assert.equal(state.fetchCalls[0].hasSignal, true);
    assert.equal(
      state.fetchCalls[0].url,
      'https://proxy.hadirin.test/api/import-pengguna',
    );
    assert.equal(state.fetchCalls[0].body.kelasId, 'kelas-jarkom-c1');
    assert.equal(state.fetchCalls[0].body.peranTarget, 'PRAKTIKAN');
    assert.equal(state.fetchCalls[0].body.daftarPengguna.length, 1);
    assert.equal(
      state.fetchCalls[0].body.daftarPengguna[0].nim,
      '24060124130088',
    );
  });

  it('memetakan AbortError ke TIMEOUT, kegagalan fetch ke JARINGAN, dan HTML 502 ke RESPONS_TIDAK_VALID', async () => {
    const baris = parseBulkPraktikan(
      'nim,nama,email\n24060124130088,Syafira Azka Ramadhani,praktikan01@hadirin.test',
    );

    // 1. Timeout (AbortError)
    const abortErr = new Error('The operation was aborted.');
    abortErr.name = 'AbortError';
    state.fetchError = abortErr;
    const hasilTimeout = await simpanBulkPraktikan('kelas-jarkom-c1', baris);
    assert.equal(hasilTimeout.ok, false);
    if (!hasilTimeout.ok) {
      assert.equal(hasilTimeout.alasan, 'TIMEOUT');
    }

    // 2. Network error
    state.fetchError = new TypeError('Network request failed');
    const hasilJaringan = await simpanBulkPraktikan('kelas-jarkom-c1', baris);
    assert.equal(hasilJaringan.ok, false);
    if (!hasilJaringan.ok) {
      assert.equal(hasilJaringan.alasan, 'JARINGAN');
    }

    // 3. Respons non-JSON (HTML 502 Bad Gateway)
    state.fetchError = null;
    state.fetchResponse.ok = false;
    state.fetchResponse.status = 502;
    state.fetchRawText = '<html><body>502 Bad Gateway</body></html>';
    const hasilNonJson = await simpanBulkPraktikan('kelas-jarkom-c1', baris);
    assert.equal(hasilNonJson.ok, false);
    if (!hasilNonJson.ok) {
      assert.equal(hasilNonJson.alasan, 'RESPONS_TIDAK_VALID');
    }
  });

  it('tidak mengirim praktikan ke API jika validasi bentrok klien gagal', async () => {
    const baris = parseBulkPraktikan(
      'nim,nama,email\n24060124130088,Syafira Azka Ramadhani,praktikan01@hadirin.test',
    );
    state.failNextGetDocs = true;

    const hasil = await simpanBulkPraktikan('kelas-jarkom-c1', baris);

    assert.equal(hasil.ok, true, JSON.stringify(hasil));
    if (hasil.ok) {
      assert.equal(hasil.data.berhasil, 0);
      assert.equal(hasil.data.gagal, 1);
      assert.match(hasil.data.detailGagal[0].pesan, /validasi bentrok gagal/i);
    }
    assert.equal(state.fetchCalls.length, 0);
  });

  it('memvalidasi batas maksimal 2 asisten per kelas pada CSV ASISTEN dan mengirim baris valid ke /api/import-pengguna', async () => {
    const csv = [
      'nim,nama,email,mataKuliah,kodeKelas,tahun',
      '24060122140101,M Farhan Abdul Azis,asisten01@hadirin.test,Jaringan Komputer,C1,2026',
      '24060122140102,Shafa Aqilla Zahira,asisten02@hadirin.test,Jaringan Komputer,C1,2026',
      '24060122140103,Asisten Ketiga,asisten03@hadirin.test,Jaringan Komputer,C1,2026',
    ].join('\n');

    const baris = parseBulkAsisten(csv);
    assert.equal(baris.length, 3);
    assert.equal(baris[0].lengkap, true);
    assert.equal(baris[1].lengkap, true);
    assert.equal(baris[2].lengkap, false);
    assert.ok(baris[2].pesanError.some((p) => p.includes('maksimal 2 asisten')));

    state.fetchResponse.body = {
      ok: true,
      data: {
        totalDiproses: 2,
        berhasil: 2,
        gagal: 0,
        detailGagal: [],
      },
    };

    const hasil = await simpanBulkAsisten(baris);
    assert.equal(hasil.ok, true, JSON.stringify(hasil));
    if (hasil.ok) {
      assert.equal(hasil.data.totalDiproses, 3);
      assert.equal(hasil.data.berhasil, 2);
      assert.equal(hasil.data.gagal, 1);
      assert.equal(hasil.data.detailGagal[0].nomorBaris, 4);
    }

    assert.equal(state.fetchCalls.length, 1);
    assert.equal(
      state.fetchCalls[0].url,
      'https://proxy.hadirin.test/api/import-pengguna',
    );
    assert.equal(state.fetchCalls[0].body.peranTarget, 'ASISTEN');
    assert.equal(state.fetchCalls[0].body.daftarPengguna.length, 2);
  });

  it('mendukung single insert asisten dengan mataKuliah, kodeKelas, tahun ke /api/import-pengguna', async () => {
    const hasil = await simpanSingleAsisten({
      nim: '24060122140101',
      nama: 'M Farhan Abdul Azis',
      email: 'asisten01@hadirin.test',
      mataKuliah: 'Jaringan Komputer',
      kodeKelas: 'C1',
      tahun: 2026,
    });

    assert.equal(hasil.ok, true, JSON.stringify(hasil));
    if (hasil.ok) {
      assert.equal(hasil.data.totalDiproses, 1);
      assert.equal(hasil.data.berhasil, 1);
      assert.equal(hasil.data.gagal, 0);
    }

    assert.equal(state.fetchCalls.length, 1);
    assert.equal(state.fetchCalls[0].body.peranTarget, 'ASISTEN');
    assert.equal(
      state.fetchCalls[0].body.daftarPengguna[0].mataKuliah,
      'Jaringan Komputer',
    );
    assert.equal(state.fetchCalls[0].body.daftarPengguna[0].kodeKelas, 'C1');
    assert.equal(state.fetchCalls[0].body.daftarPengguna[0].tahun, 2026);
  });

  it('tetap membatalkan permintaan (TIMEOUT) jika stream respons.text() menggantung setelah header diterima', async () => {
    const baris = parseBulkPraktikan(
      'nim,nama,email\n24060124130088,Syafira Azka Ramadhani,praktikan01@hadirin.test',
    );

    const originalSetTimeout = global.setTimeout;
    global.setTimeout = (fn, _ms, ...args) => originalSetTimeout(fn, 15, ...args);

    try {
      state.fetchHandler = (_url, options) =>
        Promise.resolve({
          ok: true,
          status: 200,
          text: () =>
            new Promise((_resolve, reject) => {
              options.signal.addEventListener(
                'abort',
                () => {
                  const err = new Error('The operation was aborted.');
                  err.name = 'AbortError';
                  reject(err);
                },
                { once: true },
              );
            }),
        });

      const hasil = await simpanBulkPraktikan('kelas-jarkom-c1', baris);
      assert.equal(hasil.ok, false);
      if (!hasil.ok) {
        assert.equal(hasil.alasan, 'TIMEOUT');
      }
    } finally {
      global.setTimeout = originalSetTimeout;
    }
  });

  it('memecah batch besar (120 baris) menjadi chunk 50 baris per request dan menggabungkan hasilnya', async () => {
    const barisCsv = ['nim,nama,email'];
    for (let i = 1; i <= 120; i += 1) {
      const urut = String(i).padStart(3, '0');
      barisCsv.push(
        `24060124130${urut},Praktikan ${urut},praktikan${urut}@hadirin.test`,
      );
    }

    const baris = parseBulkPraktikan(barisCsv.join('\n'));
    assert.equal(baris.length, 120);

    state.fetchHandler = async (_url, _options, body) => {
      const jumlah = body.daftarPengguna.length;
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            ok: true,
            data: {
              totalDiproses: jumlah,
              berhasil: jumlah,
              gagal: 0,
              detailGagal: [],
              akunDiproses: body.daftarPengguna.map((p) => ({
                nim: p.nim,
                nama: p.nama,
                email: p.email,
                status: 'DIBUAT',
              })),
            },
          }),
      };
    };

    const progressLog = [];
    const hasil = await simpanBulkPraktikan('kelas-jarkom-c1', baris, {
      onProgress: (diproses, total) => progressLog.push([diproses, total]),
    });

    assert.equal(hasil.ok, true, JSON.stringify(hasil));
    assert.equal(state.fetchCalls.length, 3);
    assert.equal(state.fetchCalls[0].body.daftarPengguna.length, 50);
    assert.equal(state.fetchCalls[1].body.daftarPengguna.length, 50);
    assert.equal(state.fetchCalls[2].body.daftarPengguna.length, 20);

    if (hasil.ok) {
      assert.equal(hasil.data.totalDiproses, 120);
      assert.equal(hasil.data.berhasil, 120);
      assert.equal(hasil.data.gagal, 0);
      assert.equal(hasil.data.akunDiproses?.length, 120);
    }
    assert.deepEqual(progressLog[progressLog.length - 1], [120, 120]);
  });
});