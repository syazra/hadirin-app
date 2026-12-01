const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const model = require('../../model-edom.json');
const { createSentimentClassifier } = require('../../sentiment.js');
const source = fs.readFileSync(
  path.resolve('src/services/izin-service.ts'),
  'utf8',
);
const serviceSource = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;

const classifier = createSentimentClassifier(model);

test('model lokal menghasilkan POSITIF untuk fixture positif', () => {
  assert.equal(classifier('bagus').label, 'positif');
  assert.equal(classifier('bagus').status, 'predicted');
});

test('model lokal menghasilkan NETRAL untuk fixture netral', () => {
  assert.equal(classifier('buruk').label, 'netral');
  assert.equal(classifier('buruk').status, 'predicted');
});

test('model lokal menghasilkan NEGATIF untuk fixture negatif', () => {
  assert.equal(classifier('kurang jelas').label, 'negatif');
  assert.equal(classifier('kurang jelas').status, 'predicted');
});

test('model lokal mengembalikan unknown_vocabulary tanpa label', () => {
  const hasil = classifier('xyz qqq');
  assert.equal(hasil.status, 'unknown_vocabulary');
  assert.equal(hasil.label, null);
});

test('model lokal mengembalikan empty_input tanpa label', () => {
  const hasil = classifier('');
  assert.equal(hasil.status, 'empty_input');
  assert.equal(hasil.label, null);
});

function siapkanService({ factory = createSentimentClassifier } = {}) {
  const tersimpan = new Map();
  const pengguna = { peran: 'PRAKTIKAN' };
  const ref = (koleksi, id) => ({ koleksi, id });
  const snapshot = (data) => ({
    exists: () => data !== null,
    data: () => data,
  });

  const firestore = {
    doc: (_db, koleksi, id) => ref(koleksi, id),
    getDoc: async (target) => {
      if (target.koleksi === 'pengguna') return snapshot(pengguna);
      if (target.koleksi === 'izin') return snapshot(tersimpan.get(target.id) ?? null);
      return snapshot(null);
    },
    runTransaction: async (_db, callback) => callback({
      get: async (target) => {
        if (target.koleksi === 'sesi') {
          return snapshot({ kelasId: 'kelas-1', statusSesi: 'DIBUKA', diarsipkan: false });
        }
        if (target.koleksi === 'izin' || target.koleksi === 'presensi') {
          return snapshot(null);
        }
        if (target.koleksi === 'kelas') return snapshot({ diarsipkan: false });
        if (target.koleksi === 'keanggotaan') {
          return snapshot({ uid: 'praktikan-1', kelasId: 'kelas-1', status: 'AKTIF' });
        }
        return snapshot(null);
      },
      set: (target, data) => tersimpan.set(target.id, data),
      update: () => {},
    }),
    serverTimestamp: () => ({ sentinel: 'serverTimestamp' }),
  };

  const imports = {
    '@react-native-firebase/firestore': firestore,
    '@/lib/firebase': {
      getFirebaseServices: () => ({
        auth: { currentUser: { uid: 'praktikan-1' } },
        db: {},
      }),
    },
    '@/utils/kategori-izin': {
      normalisasiKategoriIzinTersimpan: (value) => value ?? null,
    },
    '../../sentiment.js': { createSentimentClassifier: factory },
    '../../model-edom.json': model,
    './notification-intent': {
      buatReferensiNotifikasi: () => ({}),
      catatNotifikasi: () => ({}),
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

  return { ajukanIzin: exports.ajukanIzin, tersimpan };
}

test('exception model tidak menggagalkan penyimpanan pengajuan izin', async () => {
  const layanan = siapkanService({
    factory: () => () => { throw new Error('model error'); },
  });

  const hasil = await layanan.ajukanIzin('sesi-1', 'Alasan izin uji');
  const dokumen = layanan.tersimpan.get('sesi-1_praktikan-1');

  assert.equal(hasil.ok, true);
  assert.equal(dokumen.statusIzin, 'MENUNGGU');
  assert.equal(dokumen.sentimenLokal, null);
  assert.equal(dokumen.statusSentimenLokal, 'GAGAL');
});

test('hasil sentimen lokal disimpan terpisah tanpa menimpa field Gemini', async () => {
  const layanan = siapkanService();
  const hasil = await layanan.ajukanIzin('sesi-1', 'bagus');
  const dokumen = layanan.tersimpan.get('sesi-1_praktikan-1');

  assert.equal(hasil.ok, true);
  assert.equal(dokumen.sentimenLokal, 'POSITIF');
  assert.equal(dokumen.statusSentimenLokal, 'SUKSES');
  assert.equal(dokumen.kategoriAi, null);
  assert.equal(dokumen.statusAi, 'BELUM');
  assert.equal(dokumen.modelAi, null);
  assert.equal(dokumen.waktuAi, null);
});

test('status unknown vocabulary tetap tersimpan tanpa label dan tanpa menolak izin', async () => {
  const layanan = siapkanService();
  const hasil = await layanan.ajukanIzin('sesi-1', 'xyz qqq');
  const dokumen = layanan.tersimpan.get('sesi-1_praktikan-1');

  assert.equal(hasil.ok, true);
  assert.equal(dokumen.sentimenLokal, null);
  assert.equal(dokumen.statusSentimenLokal, 'TIDAK_DIKENAL');
});
