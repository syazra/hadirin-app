const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(
  path.resolve('src/services/izin-service.ts'),
  'utf8',
);
const serviceSource = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;

function siapkanService({ uid, kelas }) {
  const ref = (koleksi, id) => ({ koleksi, id });
  let updateCount = 0;

  const firestore = {
    doc: (_db, koleksi, id) => ref(koleksi, id),
    runTransaction: async (_db, callback) => callback({
      get: async (target) => {
        if (target.koleksi === 'izin') {
          return {
            exists: () => true,
            data: () => ({
              statusIzin: 'MENUNGGU',
              sesiId: 'sesi-1',
              kelasId: 'kelas-1',
            }),
          };
        }
        if (target.koleksi === 'sesi') {
          return { exists: () => true, data: () => ({ kelasId: 'kelas-1' }) };
        }
        return { exists: () => true, data: () => kelas };
      },
      update: () => { updateCount += 1; },
    }),
    serverTimestamp: () => 'SERVER_TIMESTAMP',
  };

  const imports = {
    '@react-native-firebase/firestore': firestore,
    '@/lib/firebase': {
      getFirebaseServices: () => ({ auth: { currentUser: { uid } }, db: {} }),
    },
    '@/utils/kategori-izin': { normalisasiKategoriIzinTersimpan: (value) => value ?? null },
    '../../sentiment.js': { createSentimentClassifier: () => () => ({ label: null, status: 'empty_input' }) },
    '../../model-edom.json': {},
    './notification-intent': {
      buatReferensiNotifikasi: () => ({}),
      catatNotifikasi: () => ({ notificationEventId: 'event-1' }),
    },
  };
  const exports = {};
  vm.runInNewContext(serviceSource, {
    exports,
    require: (name) => {
      assert.ok(name in imports, `Import tidak dimock: ${name}`);
      return imports[name];
    },
  });

  return {
    putuskanIzin: exports.putuskanIzin,
    get updateCount() { return updateCount; },
  };
}

test('Asisten utama dapat memutuskan izin kelasnya', async () => {
  const layanan = siapkanService({
    uid: 'asisten-utama',
    kelas: { asistenUid: 'asisten-utama' },
  });

  const hasil = await layanan.putuskanIzin('izin-1', 'DISETUJUI');
  assert.equal(hasil.ok, true);
  assert.equal(layanan.updateCount, 1);
});

test('Asisten sekunder pada asistenUids dapat memutuskan izin kelasnya', async () => {
  const layanan = siapkanService({
    uid: 'asisten-sekunder',
    kelas: { asistenUid: 'asisten-utama', asistenUids: ['asisten-utama', 'asisten-sekunder'] },
  });

  const hasil = await layanan.putuskanIzin('izin-1', 'DITOLAK');
  assert.equal(hasil.ok, true);
  assert.equal(layanan.updateCount, 1);
});

test('Asisten yang tidak ditugaskan ditolak sebelum mengubah izin', async () => {
  const layanan = siapkanService({
    uid: 'asisten-lain',
    kelas: { asistenUid: 'asisten-utama', asistenUids: ['asisten-utama'] },
  });

  const hasil = await layanan.putuskanIzin('izin-1', 'DISETUJUI');
  assert.equal(hasil.ok, false);
  assert.equal(hasil.alasan, 'TIDAK_BERWENANG');
  assert.equal(layanan.updateCount, 0);
});
