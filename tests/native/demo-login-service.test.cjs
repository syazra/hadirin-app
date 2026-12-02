const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

const source = fs.readFileSync(
  path.join(__dirname, '../../src/services/demo-login-service.ts'),
  'utf8',
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
});

const KREDENSIAL_DEFAULT = {
  ASLAB: {
    uid: 'demo-aslab-uid',
    email: 'aslab-demo@hadirin.test',
    password: 'PasswordAslab123!',
    nama: 'Aslab Demo',
  },
  ASISTEN: {
    uid: 'demo-asisten-uid',
    email: 'asisten-demo@hadirin.test',
    password: 'PasswordAsisten123!',
    nama: 'Asisten Demo',
  },
  PRAKTIKAN: {
    uid: 'demo-praktikan-uid',
    email: 'praktikan-demo@hadirin.test',
    password: 'PasswordPraktikan123!',
    nama: 'Praktikan Demo',
  },
};

function fixture(options = {}) {
  const calls = [];
  const auth = { currentUser: options.currentUser ?? null };
  const f = {
    auth,
    calls,
    signInImpl: async (_auth, email, _password) => {
      const entry = Object.entries(KREDENSIAL_DEFAULT).find(
        ([, v]) => v.email === email,
      );
      const uid = entry ? entry[1].uid : 'unknown-uid';
      auth.currentUser = { uid, email };
      return { user: auth.currentUser };
    },
    readProfile: async (uid) => {
      const entry = Object.entries(KREDENSIAL_DEFAULT).find(
        ([, v]) => v.uid === uid,
      );
      if (!entry) {
        return {
          ok: false,
          alasan: 'PROFIL_BELUM_LENGKAP',
          pesan: 'Profil tidak ditemukan.',
        };
      }
      const [peran, info] = entry;
      return {
        ok: true,
        data: {
          uid: info.uid,
          peran,
          nama: info.nama,
          email: info.email,
        },
      };
    },
  };

  const adapters = {
    '@react-native-firebase/auth': {
      signInWithEmailAndPassword: async (receivedAuth, email, password) => {
        assert.equal(receivedAuth, auth);
        calls.push(['signIn', email, password]);
        return f.signInImpl(receivedAuth, email, password);
      },
      signOut: async (receivedAuth) => {
        assert.equal(receivedAuth, auth);
        calls.push(['signOut']);
        auth.currentUser = null;
      },
    },
    '@/lib/firebase': {
      isFirebaseAvailable: options.available ?? true,
      getFirebaseServices: () => ({
        app: { options: { projectId: options.projectId ?? 'hadirin-staging' } },
        auth,
      }),
    },
    '@/services/auth-service': {
      ambilProfil: async (uid) => f.readProfile(uid),
    },
    '@/utils/error-firebase': {
      hasilErrorFirebase: (err) => {
        const code = err?.code ?? '';
        if (code === 'auth/too-many-requests') {
          return { ok: false, alasan: 'KUOTA_HABIS', pesan: 'Terlalu banyak percobaan.' };
        }
        if (code === 'auth/network-request-failed') {
          return { ok: false, alasan: 'JARINGAN', pesan: 'Koneksi bermasalah.' };
        }
        return { ok: false, alasan: 'TIDAK_DIKENAL', pesan: 'Gagal masuk demo.' };
      },
    },
  };

  const envSandbox = {
    EXPO_PUBLIC_DEMO_LOGIN_ENABLED: 'true',
    EXPO_PUBLIC_DEMO_LOGIN_ENVIRONMENT: 'staging',
    EXPO_PUBLIC_DEMO_LOGIN_PROJECT_ID: 'hadirin-staging',
    EXPO_PUBLIC_DEMO_ASLAB_EMAIL: KREDENSIAL_DEFAULT.ASLAB.email,
    EXPO_PUBLIC_DEMO_ASLAB_PASSWORD: KREDENSIAL_DEFAULT.ASLAB.password,
    EXPO_PUBLIC_DEMO_ASISTEN_EMAIL: KREDENSIAL_DEFAULT.ASISTEN.email,
    EXPO_PUBLIC_DEMO_LOGIN_ASISTEN_PASSWORD: undefined,
    EXPO_PUBLIC_DEMO_ASISTEN_PASSWORD: KREDENSIAL_DEFAULT.ASISTEN.password,
    EXPO_PUBLIC_DEMO_PRAKTIKAN_EMAIL: KREDENSIAL_DEFAULT.PRAKTIKAN.email,
    EXPO_PUBLIC_DEMO_PRAKTIKAN_PASSWORD: KREDENSIAL_DEFAULT.PRAKTIKAN.password,
    ...options.env,
  };
  for (const [k, v] of Object.entries(envSandbox)) {
    if (v === undefined) delete envSandbox[k];
  }

  const module = { exports: {} };
  vm.runInNewContext(outputText, {
    module,
    exports: module.exports,
    process: { env: envSandbox },
    require: (name) => {
      assert.ok(name in adapters, `Adapter tidak ditemukan: ${name}`);
      return adapters[name];
    },
  });

  f.service = module.exports;
  return f;
}

for (const peran of ['ASLAB', 'ASISTEN', 'PRAKTIKAN']) {
  test(`demo ${peran} signs in with configured credentials and returns verified profile`, async () => {
    const f = fixture();
    assert.equal(f.service.demoLoginTersedia, true);
    if (peran === 'ASLAB') {
      assert.equal(f.service.demoAslabTersedia, true);
    }

    const result = await f.service.masukDemo(peran);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.data.peran, peran);
    assert.equal(result.data.email, KREDENSIAL_DEFAULT[peran].email);
    assert.deepEqual(f.calls, [
      [
        'signIn',
        KREDENSIAL_DEFAULT[peran].email,
        KREDENSIAL_DEFAULT[peran].password,
      ],
    ]);
  });
}

for (const options of [
  { available: false },
  { env: { EXPO_PUBLIC_DEMO_LOGIN_ENABLED: undefined } },
  { env: { EXPO_PUBLIC_DEMO_LOGIN_ENABLED: 'false' } },
  { env: { EXPO_PUBLIC_DEMO_LOGIN_ENVIRONMENT: 'production' } },
  { env: { EXPO_PUBLIC_DEMO_LOGIN_PROJECT_ID: '' } },
  { env: { EXPO_PUBLIC_DEMO_ASISTEN_EMAIL: '' } },
  { env: { EXPO_PUBLIC_DEMO_PRAKTIKAN_PASSWORD: '' } },
  { projectId: 'hadirin-production' },
  { currentUser: { uid: 'manual-user' } },
]) {
  test(`disabled or unsafe client config cannot sign in demo ${JSON.stringify(options)}`, async () => {
    const f = fixture(options);
    const result = await f.service.masukDemo('ASISTEN');
    assert.equal(result.ok, false);
    assert.equal(result.alasan, 'TIDAK_BERWENANG');
    assert.equal(f.calls.length, 0);
  });
}

test('demo ASLAB unavailable when ASLAB credentials are missing while ASISTEN/PRAKTIKAN remain enabled', async () => {
  const f = fixture({
    env: {
      EXPO_PUBLIC_DEMO_ASLAB_EMAIL: '',
      EXPO_PUBLIC_DEMO_ASLAB_PASSWORD: '',
    },
  });
  assert.equal(f.service.demoLoginTersedia, true);
  assert.equal(f.service.demoAslabTersedia, false);

  const hasilAslab = await f.service.masukDemo('ASLAB');
  assert.equal(hasilAslab.ok, false);
  assert.equal(hasilAslab.alasan, 'TIDAK_BERWENANG');
  assert.equal(f.calls.length, 0);
});

test('invalid role and concurrent demo requests are rejected cleanly', async () => {
  const f = fixture();
  const invalidRole = await f.service.masukDemo('ADMIN');
  assert.equal(invalidRole.ok, false);
  assert.equal(invalidRole.alasan, 'INPUT_TIDAK_VALID');
  assert.equal(f.calls.length, 0);

  let resolveSignIn;
  f.signInImpl = () =>
    new Promise((done) => {
      resolveSignIn = done;
    });

  const pending = f.service.masukDemo('ASISTEN');
  const concurrent = await f.service.masukDemo('PRAKTIKAN');
  assert.equal(concurrent.ok, false);
  assert.equal(concurrent.alasan, 'INPUT_TIDAK_VALID');

  f.auth.currentUser = {
    uid: KREDENSIAL_DEFAULT.ASISTEN.uid,
    email: KREDENSIAL_DEFAULT.ASISTEN.email,
  };
  resolveSignIn({ user: f.auth.currentUser });
  const finished = await pending;
  assert.equal(finished.ok, true);
});

for (const mode of ['missing', 'wrong-role', 'email-mismatch']) {
  test(`profile validation ${mode} signs out and rejects invalid demo session`, async () => {
    const f = fixture();
    if (mode === 'email-mismatch') {
      f.signInImpl = async () => {
        f.auth.currentUser = {
          uid: KREDENSIAL_DEFAULT.ASISTEN.uid,
          email: 'akun-salah@hadirin.test',
        };
        return { user: f.auth.currentUser };
      };
    }

    f.readProfile = async (uid) => {
      if (mode === 'missing') {
        return {
          ok: false,
          alasan: 'PROFIL_BELUM_LENGKAP',
          pesan: 'Profil tidak ditemukan.',
        };
      }
      return {
        ok: true,
        data: {
          uid,
          peran: mode === 'wrong-role' ? 'PRAKTIKAN' : 'ASISTEN',
          nama: 'Demo',
          email: KREDENSIAL_DEFAULT.ASISTEN.email,
        },
      };
    };

    const result = await f.service.masukDemo('ASISTEN');
    assert.equal(result.ok, false);
    assert.equal(f.auth.currentUser, null);
    assert.ok(f.calls.some(([name]) => name === 'signOut'));
  });
}

for (const [code, alasan] of [
  ['auth/too-many-requests', 'KUOTA_HABIS'],
  ['auth/network-request-failed', 'JARINGAN'],
  ['auth/invalid-credential', 'TIDAK_DIKENAL'],
]) {
  test(`firebase auth error ${code} is mapped and releases lock`, async () => {
    const f = fixture();
    f.signInImpl = async () => {
      throw { code, message: 'PRIVATE_ERROR_DETAIL' };
    };

    const failed = await f.service.masukDemo('ASISTEN');
    assert.equal(failed.ok, false);
    assert.equal(failed.alasan, alasan);
    assert.ok(!failed.pesan.includes('PRIVATE_ERROR_DETAIL'));

    // Pastikan lock sedangMasuk dilepas setelah error
    f.signInImpl = async (_auth, email) => {
      f.auth.currentUser = { uid: KREDENSIAL_DEFAULT.ASISTEN.uid, email };
      return { user: f.auth.currentUser };
    };
    const retry = await f.service.masukDemo('ASISTEN');
    assert.equal(retry.ok, true);
  });
}