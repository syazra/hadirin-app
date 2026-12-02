const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

const errorFirebaseSource = fs.readFileSync(
  path.join(__dirname, '../../src/utils/error-firebase.ts'),
  'utf8',
);
const { outputText: errorFirebaseJs } = ts.transpileModule(errorFirebaseSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const errorFirebaseMod = { exports: {} };
vm.runInNewContext(errorFirebaseJs, {
  module: errorFirebaseMod,
  exports: errorFirebaseMod.exports,
});

function fixture(options = {}) {
  const calls = [];
  const auth = { currentUser: options.currentUser ?? null };
  const role = options.role ?? 'ASISTEN';
  const emailByRole = {
    ASLAB: 'demo-aslab@hadirin.test',
    ASISTEN: 'demo-asisten@hadirin.test',
    PRAKTIKAN: 'demo-praktikan@hadirin.test',
  };
  const profile = {
    uid: `demo-${role.toLowerCase()}`,
    peran: role,
    nama: 'Demo User',
    email: emailByRole[role],
  };

  const f = {
    auth,
    calls,
    profile,
    readProfile: async () => ({ ok: true, data: f.profile }),
    signIn: async (_auth, email, password) => {
      auth.currentUser = { uid: f.profile.uid, email };
      return { user: auth.currentUser, password };
    },
  };

  const adapters = {
    '@react-native-firebase/auth': {
      signInWithEmailAndPassword: async (receivedAuth, email, password) => {
        assert.equal(receivedAuth, auth);
        calls.push(['signIn', email, password]);
        return f.signIn(receivedAuth, email, password);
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
        appCheck: options.appCheck === null ? null : {},
        auth,
      }),
    },
    '@/services/auth-service': {
      ambilProfil: async (uid) => {
        calls.push(['ambilProfil', uid]);
        return f.readProfile(uid);
      },
    },
    '@/utils/error-firebase': errorFirebaseMod.exports,
  };

  const source = fs.readFileSync(
    path.join(__dirname, '../../src/services/demo-login-service.ts'),
    'utf8',
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const mod = { exports: {} };
  vm.runInNewContext(outputText, {
    module: mod,
    exports: mod.exports,
    process: {
      env: {
        EXPO_PUBLIC_DEMO_LOGIN_ENABLED: 'true',
        EXPO_PUBLIC_DEMO_LOGIN_ENVIRONMENT: 'staging',
        EXPO_PUBLIC_DEMO_LOGIN_PROJECT_ID: 'hadirin-staging',
        EXPO_PUBLIC_DEMO_ASLAB_EMAIL: 'demo-aslab@hadirin.test',
        EXPO_PUBLIC_DEMO_ASLAB_PASSWORD: 'demo-aslab-password',
        EXPO_PUBLIC_DEMO_ASISTEN_EMAIL: 'demo-asisten@hadirin.test',
        EXPO_PUBLIC_DEMO_ASISTEN_PASSWORD: 'demo-asisten-password',
        EXPO_PUBLIC_DEMO_PRAKTIKAN_EMAIL: 'demo-praktikan@hadirin.test',
        EXPO_PUBLIC_DEMO_PRAKTIKAN_PASSWORD: 'demo-praktikan-password',
        ...options.env,
      },
    },
    require: (name) => {
      assert.ok(name in adapters, name);
      return adapters[name];
    },
  });
  f.service = mod.exports;
  return f;
}

for (const [peran, expectedEmail, expectedPassword] of [
  ['ASLAB', 'demo-aslab@hadirin.test', 'demo-aslab-password'],
  ['ASISTEN', 'demo-asisten@hadirin.test', 'demo-asisten-password'],
  ['PRAKTIKAN', 'demo-praktikan@hadirin.test', 'demo-praktikan-password'],
]) {
  test(`demo ${peran} signs in with env credentials and returns validated profile`, async () => {
    const f = fixture({ role: peran });
    const result = await f.service.masukDemo(peran);
    assert.equal(result.ok, true);
    assert.equal(result.data, f.profile);
    assert.deepEqual(f.calls, [
      ['signIn', expectedEmail, expectedPassword],
      ['ambilProfil', f.profile.uid],
    ]);
  });
}

for (const options of [
  { available: false },
  { env: { EXPO_PUBLIC_DEMO_LOGIN_ENABLED: undefined } },
  { env: { EXPO_PUBLIC_DEMO_LOGIN_ENVIRONMENT: 'production' } },
  { env: { EXPO_PUBLIC_DEMO_LOGIN_PROJECT_ID: '' } },
  { env: { EXPO_PUBLIC_DEMO_ASISTEN_PASSWORD: '' } },
  { env: { EXPO_PUBLIC_DEMO_PRAKTIKAN_EMAIL: '' } },
  { env: { EXPO_PUBLIC_DEMO_LOGIN_PROJECT_ID: 'hadirin-production' }, projectId: 'hadirin-production' },
  { env: { EXPO_PUBLIC_DEMO_LOGIN_PROJECT_ID: 'hadirin-prod' }, projectId: 'hadirin-prod' },
  { projectId: 'hadirin-production' },
  { currentUser: { uid: 'manual' } },
]) {
  test(`disabled or unsafe client config cannot sign in demo ${JSON.stringify(options)}`, async () => {
    const f = fixture(options);
    const result = await f.service.masukDemo('ASISTEN');
    assert.equal(result.ok, false);
    assert.equal(result.alasan, 'TIDAK_BERWENANG');
    assert.equal(f.calls.length, 0);
  });
}

test('demo ASLAB is rejected when ASLAB credentials are not configured', async () => {
  const f = fixture({
    role: 'ASLAB',
    env: { EXPO_PUBLIC_DEMO_ASLAB_EMAIL: '', EXPO_PUBLIC_DEMO_ASLAB_PASSWORD: '' },
  });
  assert.equal(f.service.demoLoginTersedia, true);
  assert.equal(f.service.demoAslabTersedia, false);
  const result = await f.service.masukDemo('ASLAB');
  assert.equal(result.ok, false);
  assert.equal(result.alasan, 'TIDAK_BERWENANG');
  assert.equal(f.calls.length, 0);
});

test('invalid role is rejected without signing in', async () => {
  const f = fixture();
  const result = await f.service.masukDemo('ADMIN');
  assert.equal(result.ok, false);
  assert.equal(result.alasan, 'INPUT_TIDAK_VALID');
  assert.equal(f.calls.length, 0);
});

test('concurrent demo requests are protected by in-flight lock', async () => {
  const f = fixture({ role: 'ASISTEN' });
  let resolveSignIn;
  f.signIn = () => new Promise((done) => {
    resolveSignIn = done;
  });

  const pending = f.service.masukDemo('ASISTEN');
  const second = await f.service.masukDemo('PRAKTIKAN');
  assert.equal(second.ok, false);
  assert.equal(second.alasan, 'INPUT_TIDAK_VALID');

  f.auth.currentUser = { uid: f.profile.uid, email: f.profile.email };
  resolveSignIn({ user: f.auth.currentUser });
  const first = await pending;
  assert.equal(first.ok, true);
});

for (const mode of ['email-mismatch', 'missing', 'wrong-role', 'wrong-uid', 'wrong-email', 'throws']) {
  test(`profile/credential validation ${mode} signs out and fails safely`, async () => {
    const f = fixture({ role: 'ASISTEN' });
    if (mode === 'email-mismatch') {
      f.signIn = async () => {
        f.auth.currentUser = { uid: f.profile.uid, email: 'other@hadirin.test' };
        return { user: f.auth.currentUser };
      };
    } else {
      f.readProfile = async () => {
        if (mode === 'throws') throw new Error('private server details');
        if (mode === 'missing') return { ok: false, alasan: 'DATA_TIDAK_DITEMUKAN', pesan: 'Not found' };
        if (mode === 'wrong-role') return { ok: true, data: { ...f.profile, peran: 'PRAKTIKAN' } };
        if (mode === 'wrong-uid') return { ok: true, data: { ...f.profile, uid: 'uid-lain' } };
        return { ok: true, data: { ...f.profile, email: 'lain@hadirin.test' } };
      };
    }

    const result = await f.service.masukDemo('ASISTEN');
    assert.equal(result.ok, false);
    assert.equal(f.auth.currentUser, null);
    assert.ok(f.calls.some(([name]) => name === 'signOut'));
  });
}

for (const [code, alasan] of [
  ['auth/invalid-credential', 'AUTENTIKASI_GAGAL'],
  ['auth/network-request-failed', 'JARINGAN'],
  ['firestore/deadline-exceeded', 'TIMEOUT'],
  ['auth/operation-not-allowed', 'TIDAK_BERWENANG'],
  ['auth/unknown-error', 'TIDAK_DIKENAL'],
]) {
  test(`error ${code} is mapped/redacted and releases the in-flight lock`, async () => {
    const f = fixture({ role: 'ASISTEN' });
    f.signIn = async () => {
      throw { code, message: 'PRIVATE_DETAIL' };
    };
    const result = await f.service.masukDemo('ASISTEN');
    assert.equal(result.ok, false);
    assert.equal(result.alasan, alasan);
    assert.ok(!result.pesan.includes('PRIVATE_DETAIL'));

    f.signIn = async (_auth, email) => {
      f.auth.currentUser = { uid: f.profile.uid, email };
      return { user: f.auth.currentUser };
    };
    assert.equal((await f.service.masukDemo('ASISTEN')).ok, true);
  });
}
