const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(
  path.join(__dirname, '../../src/services/peserta-service.ts'),
  'utf8',
);
const serviceSource = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;

function siapkanLayanan() {
  const listeners = [];
  const imports = {
    '@react-native-firebase/firestore': {
      collection: (_db, name) => ({ name }),
      where: (field, operator, value) => ({ field, operator, value }),
      query: (target, ...filters) => ({ target, filters }),
      onSnapshot: (target, onNext, onError) => {
        const listener = { target, onNext, onError, unsubscribed: false };
        listeners.push(listener);
        return () => {
          listener.unsubscribed = true;
        };
      },
    },
    '@/lib/firebase': {
      isFirebaseAvailable: true,
      getFirebaseServices: () => ({ db: {} }),
    },
    '@/utils/validasi-form': {
      cekBentrokJadwalKelas: () => null,
    },
    './sesi-service': {
      cekBentrokPraktikanDiKelasTujuan: async () => ({
        ok: true,
        data: undefined,
      }),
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
  return { listenPesertaKelas: exports.listenPesertaKelas, listeners };
}

function doc(id, data) {
  return { id, data: () => data };
}

test('listenPesertaKelas memetakan role PRAKTIKAN dan ASISTEN', () => {
  const layanan = siapkanLayanan();
  const snapshots = [];
  layanan.listenPesertaKelas(' kelas-01 ', snapshots.push.bind(snapshots), () => {});

  layanan.listeners[0].onNext({
    docs: [
      doc('kelas-01_praktikan', {
        kelasId: 'kelas-01', uid: 'praktikan-01', peran: 'PRAKTIKAN', status: 'AKTIF',
      }),
      doc('kelas-01_asisten', {
        kelasId: 'kelas-01', uid: 'asisten-01', peran: 'ASISTEN', status: 'AKTIF',
      }),
    ],
  });

  assert.equal(snapshots[0][0].peran, 'PRAKTIKAN');
  assert.equal(snapshots[0][1].peran, 'ASISTEN');
  assert.deepEqual(
    { ...layanan.listeners[0].target.filters[0] },
    { field: 'kelasId', operator: '==', value: 'kelas-01' },
  );
});

test('dokumen keanggotaan lama tanpa field peran memakai default PRAKTIKAN', () => {
  const layanan = siapkanLayanan();
  const snapshots = [];
  layanan.listenPesertaKelas('kelas-01', (data) => snapshots.push(data), () => {});

  layanan.listeners[0].onNext({
    docs: [doc('kelas-01_praktikan-lama', {
      kelasId: 'kelas-01', uid: 'praktikan-lama', status: 'AKTIF',
    })],
  });

  assert.equal(snapshots[0][0].peran, 'PRAKTIKAN');
});

test('role keanggotaan tidak dikenal tidak dianggap sebagai PRAKTIKAN', () => {
  const layanan = siapkanLayanan();
  const snapshots = [];
  layanan.listenPesertaKelas('kelas-01', (data) => snapshots.push(data), () => {});

  layanan.listeners[0].onNext({
    docs: [doc('kelas-01_role-tidak-valid', {
      kelasId: 'kelas-01', uid: 'pengguna-01', peran: 'SUPERADMIN', status: 'AKTIF',
    })],
  });

  assert.equal(snapshots[0][0].peran, undefined);
  assert.notEqual(snapshots[0][0].peran, 'PRAKTIKAN');
});

test('listenPesertaKelas meneruskan snapshot kosong dan unsubscribe', () => {
  const layanan = siapkanLayanan();
  const snapshots = [];
  const unsubscribe = layanan.listenPesertaKelas(
    'kelas-01',
    (data) => snapshots.push(data),
    () => assert.fail('Tidak seharusnya menerima error listener.'),
  );

  layanan.listeners[0].onNext({ docs: [] });
  assert.deepEqual(snapshots[0], []);

  unsubscribe();
  assert.equal(layanan.listeners[0].unsubscribed, true);
});
