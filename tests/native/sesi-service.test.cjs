const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function transpile(relativePath) {
  const source = fs.readFileSync(
    path.join(__dirname, '../../src', relativePath),
    'utf8',
  );
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
}

const serviceSource = transpile('services/sesi-service.ts');
const validasiSesiExports = {};
vm.runInNewContext(transpile('utils/validasi-sesi.ts'), {
  exports: validasiSesiExports,
});

function siapkanLayanan(
  respond,
  envOverride = {},
  currentUser = { uid: 'asisten-01' },
  dokumenSesi = {},
) {
  const exports = {};
  const imports = {
    '@/utils/validasi-sesi': validasiSesiExports,
    '@react-native-firebase/auth': {
      getIdToken: async () => 'id-token-asisten',
    },
    '@react-native-firebase/firestore': {
      collection: (_db, name) => ({ path: name }),
      doc: (_db, ...segments) => ({
        id: segments[segments.length - 1],
        path: segments.join('/'),
      }),
      getDoc: async (ref) => {
        const data = Object.prototype.hasOwnProperty.call(dokumenSesi, ref.path)
          ? dokumenSesi[ref.path]
          : undefined;
        return {
          id: ref.id,
          exists: () => data !== undefined,
          data: () => data,
        };
      },
      getDocs: async () => ({ size: 0, docs: [] }),
      onSnapshot: () => () => {},
      orderBy: () => ({}),
      query: () => ({}),
      runTransaction: async () => undefined,
      Timestamp: class Timestamp {
        constructor(date) {
          this._date = date;
        }
        toDate() {
          return this._date;
        }
        static fromDate(d) {
          return new Timestamp(d);
        }
      },
      where: () => ({}),
      writeBatch: () => ({}),
    },
    'expo-crypto': {
      getRandomBytes: (len) => new Uint8Array(len),
    },
    '@/lib/firebase': {
      isFirebaseAvailable: true,
      getFirebaseServices: () => ({
        auth: { currentUser },
        db: {},
      }),
    },
    './notification-intent': {
      buatReferensiNotifikasi: () => ({}),
      catatNotifikasi: () => ({}),
    },
  };

  vm.runInNewContext(serviceSource, {
    exports,
    Date,
    AbortController,
    setTimeout,
    clearTimeout,
    process: {
      env: {
        EXPO_PUBLIC_GEMINI_PROXY_URL: 'https://proxy.example/',
        ...envOverride,
      },
    },
    fetch: respond,
    require: (name) => imports[name],
  });

  return {
    bukaSesi: exports.bukaSesi,
    tutupSesi: exports.tutupSesi,
  };
}

test('bukaSesi mengirim Bearer token dan payload BUKA ke /api/sesi-status serta meneruskan openedAt', async () => {
  let capturedUrl = '';
  let capturedOptions = null;

  const { bukaSesi } = siapkanLayanan(async (url, options) => {
    capturedUrl = url;
    capturedOptions = options;
    return Response.json({
      ok: true,
      data: {
        sesiId: 'sesi-01',
        kelasId: 'kelas-01',
        statusSesi: 'DIBUKA',
        openedAt: '2026-12-01T08:02:00.000Z',
        closedAt: null,
        jumlahLockPraktikan: 20,
      },
    });
  });

  const hasil = await bukaSesi('  sesi-01  ');
  assert.equal(hasil.ok, true);
  assert.equal(capturedUrl, 'https://proxy.example/api/sesi-status');
  assert.equal(capturedOptions.method, 'POST');
  assert.equal(capturedOptions.headers.Authorization, 'Bearer id-token-asisten');
  assert.deepEqual(JSON.parse(capturedOptions.body), {
    sesiId: 'sesi-01',
    aksi: 'BUKA',
  });
});

test('tutupSesi memprioritaskan EXPO_PUBLIC_API_BASE_URL dan mengirim aksi TUTUP (mencatat closedAt)', async () => {
  let capturedUrl = '';
  let capturedBody = null;

  const { tutupSesi } = siapkanLayanan(
    async (url, options) => {
      capturedUrl = url;
      capturedBody = JSON.parse(options.body);
      return Response.json({
        ok: true,
        data: {
          sesiId: 'sesi-01',
          kelasId: 'kelas-01',
          statusSesi: 'DITUTUP',
          openedAt: '2026-12-01T08:02:00.000Z',
          closedAt: '2026-12-01T09:58:00.000Z',
          jumlahLockPraktikan: 20,
        },
      });
    },
    { EXPO_PUBLIC_API_BASE_URL: 'https://api.example/' },
  );

  const hasil = await tutupSesi('sesi-01');
  assert.equal(hasil.ok, true);
  assert.equal(capturedUrl, 'https://api.example/api/sesi-status');
  assert.deepEqual(capturedBody, {
    sesiId: 'sesi-01',
    aksi: 'TUTUP',
  });
});

test('bukaSesi dan tutupSesi memvalidasi rentang waktuMulai - waktuSelesai sebelum memanggil fetch', async () => {
  let fetchCalled = false;
  const sekarang = Date.now();

  const { bukaSesi, tutupSesi } = siapkanLayanan(
    async () => {
      fetchCalled = true;
      return Response.json({ ok: true });
    },
    {},
    { uid: 'asisten-01' },
    {
      'sesi/sesi-belum-mulai': {
        waktuMulai: new Date(sekarang + 30 * 60_000),
        waktuSelesai: new Date(sekarang + 120 * 60_000),
        diarsipkan: false,
      },
      'sesi/sesi-sudah-lewat': {
        waktuMulai: new Date(sekarang - 120 * 60_000),
        waktuSelesai: new Date(sekarang - 5 * 60_000),
        diarsipkan: false,
      },
    },
  );

  const bukaTerlaluCepat = await bukaSesi('sesi-belum-mulai');
  assert.equal(bukaTerlaluCepat.ok, false);
  assert.equal(bukaTerlaluCepat.alasan, 'BELUM_DIBUKA');

  const bukaTerlambat = await bukaSesi('sesi-sudah-lewat');
  assert.equal(bukaTerlambat.ok, false);
  assert.equal(bukaTerlambat.alasan, 'SUDAH_DITUTUP');

  const tutupTerlaluCepat = await tutupSesi('sesi-belum-mulai');
  assert.equal(tutupTerlaluCepat.ok, false);
  assert.equal(tutupTerlaluCepat.alasan, 'BELUM_DIBUKA');

  assert.equal(fetchCalled, false);
});

test('bukaSesi dan tutupSesi menolak ID kosong dan user belum login tanpa fetch', async () => {
  let fetchCalled = false;
  const { bukaSesi } = siapkanLayanan(
    async () => {
      fetchCalled = true;
      return Response.json({ ok: true });
    },
    {},
    null,
  );

  const idKosong = await bukaSesi('   ');
  assert.equal(idKosong.ok, false);
  assert.equal(idKosong.alasan, 'INPUT_TIDAK_VALID');

  const belumLogin = await bukaSesi('sesi-01');
  assert.equal(belumLogin.ok, false);
  assert.equal(belumLogin.alasan, 'AUTENTIKASI_GAGAL');
  assert.equal(fetchCalled, false);
});

function buatLayananDenganFirestoreMock({
  currentUser = { uid: 'aslab-01' },
  dokumen = {},
} = {}) {
  const exports = {};
  const batchSetCalls = [];
  let batchCommitCount = 0;
  const txUpdateCalls = [];
  const notifikasiCalls = [];

  const getDocMock = async (ref) => {
    const data = Object.prototype.hasOwnProperty.call(dokumen, ref.path)
      ? dokumen[ref.path]
      : undefined;
    return {
      id: ref.id,
      exists: () => data !== undefined,
      data: () => data,
    };
  };

  const imports = {
    '@/utils/validasi-sesi': validasiSesiExports,
    '@react-native-firebase/auth': {
      getIdToken: async () => 'id-token',
    },
    '@react-native-firebase/firestore': {
      collection: (_db, name) => ({ path: name }),
      doc: (_dbOrCollection, ...segments) => {
        if (segments.length === 0 && _dbOrCollection && _dbOrCollection.path) {
          return { id: 'sesi-baru', path: `${_dbOrCollection.path}/sesi-baru` };
        }
        const pathJoined = segments.join('/');
        return { id: segments[segments.length - 1], path: pathJoined };
      },
      getDoc: getDocMock,
      getDocs: async () => ({ size: 0, docs: [] }),
      onSnapshot: () => () => {},
      orderBy: () => ({}),
      query: () => ({}),
      runTransaction: async (_db, fn) => {
        const tx = {
          get: getDocMock,
          update: (ref, payload) => {
            txUpdateCalls.push({ path: ref.path, payload });
          },
        };
        return fn(tx);
      },
      Timestamp: class Timestamp {
        constructor(d) {
          this._date = d;
        }
        toDate() {
          return this._date;
        }
        static fromDate(d) {
          return new Timestamp(d);
        }
      },
      where: () => ({}),
      writeBatch: () => ({
        set: (ref, payload) => {
          batchSetCalls.push({ path: ref.path, payload });
        },
        commit: async () => {
          batchCommitCount += 1;
        },
      }),
    },
    'expo-crypto': {
      getRandomBytes: (len) => new Uint8Array(len).fill(0xab),
    },
    '@/lib/firebase': {
      isFirebaseAvailable: true,
      getFirebaseServices: () => ({
        auth: { currentUser },
        db: {},
      }),
    },
    './notification-intent': {
      buatReferensiNotifikasi: () => ({ id: 'notif-event-01' }),
      catatNotifikasi: (_tx, _ref, entityId, type) => {
        notifikasiCalls.push({ entityId, type });
        return { notificationEventId: 'notif-event-01' };
      },
    },
  };

  vm.runInNewContext(serviceSource, {
    exports,
    Date,
    AbortController,
    setTimeout,
    clearTimeout,
    process: {
      env: {
        EXPO_PUBLIC_GEMINI_PROXY_URL: 'https://proxy.example/',
      },
    },
    fetch: async () => Response.json({ ok: true }),
    require: (name) => imports[name],
  });

  return {
    buatSesi: exports.buatSesi,
    ubahSesi: exports.ubahSesi,
    arsipkanSesi: exports.arsipkanSesi,
    ambilKodeQr: exports.ambilKodeQr,
    batchSetCalls,
    getBatchCommitCount: () => batchCommitCount,
    txUpdateCalls,
    notifikasiCalls,
  };
}

test('buatSesi menolak ASISTEN dan mengizinkan ASLAB membuat sesi beserta QR rahasia dengan openedAt/closedAt null', async () => {
  const dokumenDasar = {
    'pengguna/asisten-01': { peran: 'ASISTEN' },
    'pengguna/aslab-01': { peran: 'ASLAB' },
    'laboratorium/lab-b': { nama: 'Lab B', aktif: true },
    'kelas/kelas-01': {
      asistenUid: 'asisten-01',
      asistenUids: ['asisten-01'],
      labId: 'lab-b',
      hari: 'Selasa',
      jamMulai: '08:00',
      jamSelesai: '10:00',
      diarsipkan: false,
    },
  };
  const input = {
    kelasId: 'kelas-01',
    judul: 'Pertemuan 1',
    labId: 'lab-b',
    waktuMulai: new Date('2026-12-01T08:00:00Z'),
    waktuSelesai: new Date('2026-12-01T10:00:00Z'),
  };

  const layananAsisten = buatLayananDenganFirestoreMock({
    currentUser: { uid: 'asisten-01' },
    dokumen: dokumenDasar,
  });
  const hasilAsisten = await layananAsisten.buatSesi(input);
  assert.equal(hasilAsisten.ok, false);
  assert.equal(hasilAsisten.alasan, 'TIDAK_BERWENANG');
  assert.equal(layananAsisten.getBatchCommitCount(), 0);

  const layananAslab = buatLayananDenganFirestoreMock({
    currentUser: { uid: 'aslab-01' },
    dokumen: dokumenDasar,
  });
  const hasilAslab = await layananAslab.buatSesi(input);
  assert.equal(hasilAslab.ok, true);
  assert.equal(layananAslab.getBatchCommitCount(), 1);
  assert.equal(layananAslab.batchSetCalls.length, 2);
  assert.equal(layananAslab.batchSetCalls[0].path, 'sesi/sesi-baru');
  assert.equal(layananAslab.batchSetCalls[0].payload.statusSesi, 'BELUM_DIBUKA');
  assert.equal(layananAslab.batchSetCalls[0].payload.openedAt ?? null, null);
  assert.equal(layananAslab.batchSetCalls[0].payload.closedAt ?? null, null);
  assert.equal(layananAslab.batchSetCalls[1].path, 'sesi/sesi-baru/rahasia/qr');
  assert.equal(layananAslab.batchSetCalls[1].payload.kodeQr, 'ab'.repeat(16));
});

test('buatSesi menyimpan jadwal pertemuan dari kelas dengan labId, status BELUM_DIBUKA, serta openedAt/closedAt null', async () => {
  const dokumenDasar = {
    'pengguna/aslab-01': { peran: 'ASLAB' },
    'laboratorium/lab-b': { nama: 'Lab B', aktif: true },
    'kelas/kelas-01': {
      asistenUid: 'asisten-01',
      asistenUids: ['asisten-01'],
      labId: 'lab-b',
      hari: 'Rabu',
      jamMulai: '13:30',
      jamSelesai: '15:30',
      diarsipkan: false,
    },
  };

  const layananAslab = buatLayananDenganFirestoreMock({
    currentUser: { uid: 'aslab-01' },
    dokumen: dokumenDasar,
  });

  const waktuMulaiKelas = new Date('2026-12-02T13:30:00+07:00');
  const waktuSelesaiKelas = new Date('2026-12-02T15:30:00+07:00');

  const hasil = await layananAslab.buatSesi({
    kelasId: 'kelas-01',
    judul: 'Pertemuan 2 Otomatis',
    labId: 'lab-b',
    waktuMulai: waktuMulaiKelas,
    waktuSelesai: waktuSelesaiKelas,
  });

  assert.equal(hasil.ok, true);
  const payloadSesi = layananAslab.batchSetCalls[0].payload;
  assert.equal(payloadSesi.labId, 'lab-b');
  assert.equal(payloadSesi.lokasi, 'Lab B');
  assert.equal(payloadSesi.waktuMulai.toDate().toISOString(), waktuMulaiKelas.toISOString());
  assert.equal(payloadSesi.waktuSelesai.toDate().toISOString(), waktuSelesaiKelas.toISOString());
  assert.equal(payloadSesi.statusSesi, 'BELUM_DIBUKA');
  assert.equal(payloadSesi.openedAt ?? null, null);
  assert.equal(payloadSesi.closedAt ?? null, null);
});

test('ubahSesi menolak ASISTEN dan mengizinkan ASLAB memperbarui jadwal dengan intent JADWAL_BERUBAH', async () => {
  const dokumenDasar = {
    'pengguna/asisten-01': { peran: 'ASISTEN' },
    'pengguna/aslab-01': { peran: 'ASLAB' },
    'laboratorium/lab-c': { nama: 'Lab C', aktif: true },
    'kelas/kelas-01': { asistenUid: 'asisten-01', diarsipkan: false },
    'sesi/sesi-01': {
      kelasId: 'kelas-01',
      judul: 'Pertemuan 1',
      labId: 'lab-b',
      lokasi: 'Lab B',
      waktuMulai: new Date('2026-12-01T08:00:00Z'),
      waktuSelesai: new Date('2026-12-01T10:00:00Z'),
      statusSesi: 'BELUM_DIBUKA',
      diarsipkan: false,
    },
  };

  const layananAsisten = buatLayananDenganFirestoreMock({
    currentUser: { uid: 'asisten-01' },
    dokumen: dokumenDasar,
  });
  const hasilAsisten = await layananAsisten.ubahSesi('sesi-01', {
    judul: 'Pertemuan 1 Revisi',
  });
  assert.equal(hasilAsisten.ok, false);
  assert.equal(hasilAsisten.alasan, 'TIDAK_BERWENANG');
  assert.equal(layananAsisten.txUpdateCalls.length, 0);

  const layananAslab = buatLayananDenganFirestoreMock({
    currentUser: { uid: 'aslab-01' },
    dokumen: dokumenDasar,
  });
  const hasilAslab = await layananAslab.ubahSesi('sesi-01', {
    judul: 'Pertemuan 1 Revisi',
    labId: 'lab-c',
  });
  assert.equal(hasilAslab.ok, true);
  assert.equal(layananAslab.txUpdateCalls.length, 1);
  assert.equal(layananAslab.txUpdateCalls[0].path, 'sesi/sesi-01');
  assert.equal(layananAslab.txUpdateCalls[0].payload.judul, 'Pertemuan 1 Revisi');
  assert.equal(layananAslab.txUpdateCalls[0].payload.labId, 'lab-c');
  assert.equal(layananAslab.txUpdateCalls[0].payload.lokasi, 'Lab C');
  assert.equal(layananAslab.notifikasiCalls.length, 1);
  assert.equal(layananAslab.notifikasiCalls[0].entityId, 'sesi-01');
  assert.equal(layananAslab.notifikasiCalls[0].type, 'JADWAL_BERUBAH');
});

test('arsipkanSesi menolak ASISTEN dan mengizinkan ASLAB saat sesi tidak DIBUKA', async () => {
  const dokumenDasar = {
    'pengguna/asisten-01': { peran: 'ASISTEN' },
    'pengguna/aslab-01': { peran: 'ASLAB' },
    'kelas/kelas-01': { asistenUid: 'asisten-01', diarsipkan: false },
    'sesi/sesi-01': {
      kelasId: 'kelas-01',
      statusSesi: 'DITUTUP',
      diarsipkan: false,
    },
  };

  const layananAsisten = buatLayananDenganFirestoreMock({
    currentUser: { uid: 'asisten-01' },
    dokumen: dokumenDasar,
  });
  const hasilAsisten = await layananAsisten.arsipkanSesi('sesi-01');
  assert.equal(hasilAsisten.ok, false);
  assert.equal(hasilAsisten.alasan, 'TIDAK_BERWENANG');
  assert.equal(layananAsisten.txUpdateCalls.length, 0);

  const layananAslab = buatLayananDenganFirestoreMock({
    currentUser: { uid: 'aslab-01' },
    dokumen: dokumenDasar,
  });
  const hasilAslab = await layananAslab.arsipkanSesi('sesi-01');
  assert.equal(hasilAslab.ok, true);
  assert.equal(layananAslab.txUpdateCalls.length, 1);
  assert.equal(layananAslab.txUpdateCalls[0].path, 'sesi/sesi-01');
  assert.equal(layananAslab.txUpdateCalls[0].payload.diarsipkan, true);
});

test('ambilKodeQr tetap hanya mengizinkan ASISTEN pemilik kelas dan menolak ASLAB', async () => {
  const kodeQr = '0123456789abcdef0123456789abcdef';
  const dokumenDasar = {
    'pengguna/asisten-01': { peran: 'ASISTEN' },
    'pengguna/aslab-01': { peran: 'ASLAB' },
    'kelas/kelas-01': { asistenUid: 'asisten-01', diarsipkan: false },
    'sesi/sesi-01': { kelasId: 'kelas-01', statusSesi: 'DIBUKA', diarsipkan: false },
    'sesi/sesi-01/rahasia/qr': { kodeQr },
  };

  const layananAslab = buatLayananDenganFirestoreMock({
    currentUser: { uid: 'aslab-01' },
    dokumen: dokumenDasar,
  });
  const hasilAslab = await layananAslab.ambilKodeQr('sesi-01');
  assert.equal(hasilAslab.ok, false);
  assert.equal(hasilAslab.alasan, 'TIDAK_BERWENANG');

  const layananAsisten = buatLayananDenganFirestoreMock({
    currentUser: { uid: 'asisten-01' },
    dokumen: dokumenDasar,
  });
  const hasilAsisten = await layananAsisten.ambilKodeQr('sesi-01');
  assert.equal(hasilAsisten.ok, true);
  assert.equal(hasilAsisten.data, kodeQr);
});

test('meneruskan error terstruktur dari backend dan memetakan jaringan/timeout', async () => {
  const { bukaSesi } = siapkanLayanan(async () =>
    Response.json(
      {
        ok: false,
        alasan: 'INPUT_TIDAK_VALID',
        pesan: 'Kelas ini masih memiliki sesi aktif.',
      },
      { status: 409 },
    ),
  );
  const konflik = await bukaSesi('sesi-01');
  assert.equal(konflik.ok, false);
  assert.equal(konflik.alasan, 'INPUT_TIDAK_VALID');
  assert.equal(konflik.pesan, 'Kelas ini masih memiliki sesi aktif.');

  const { tutupSesi: tutupNetworkErr } = siapkanLayanan(async () => {
    throw new TypeError('Network request failed');
  });
  const errJaringan = await tutupNetworkErr('sesi-01');
  assert.equal(errJaringan.ok, false);
  assert.equal(errJaringan.alasan, 'JARINGAN');

  const { bukaSesi: bukaTimeout } = siapkanLayanan(async () => {
    const err = new Error('The operation was aborted');
    err.name = 'AbortError';
    throw err;
  });
  const errTimeout = await bukaTimeout('sesi-01');
  assert.equal(errTimeout.ok, false);
  assert.equal(errTimeout.alasan, 'TIMEOUT');
});