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

function siapkanLayanan(
  respond,
  envOverride = {},
  currentUser = { uid: 'asisten-01' },
) {
  const exports = {};
  const imports = {
    '@react-native-firebase/auth': {
      getIdToken: async () => 'id-token-asisten',
    },
    '@react-native-firebase/firestore': {
      collection: () => ({}),
      doc: () => ({}),
      getDoc: async () => ({ exists: () => false }),
      onSnapshot: () => () => {},
      orderBy: () => ({}),
      query: () => ({}),
      runTransaction: async () => undefined,
      Timestamp: { fromDate: (d) => d },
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

test('bukaSesi mengirim Bearer token dan payload BUKA ke /api/sesi-status', async () => {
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

test('tutupSesi memprioritaskan EXPO_PUBLIC_API_BASE_URL dan mengirim aksi TUTUP', async () => {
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
