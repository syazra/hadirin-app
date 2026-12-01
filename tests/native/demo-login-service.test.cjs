const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

const DEMO_ACCOUNTS = {
  ASISTEN: {
    uid: 'demo-asisten',
    email: 'asisten@example.test',
    password: 'synthetic-asisten-password',
  },
  PRAKTIKAN: {
    uid: 'demo-praktikan',
    email: 'praktikan@example.test',
    password: 'synthetic-praktikan-password',
  },
};

function loadErrorMapper() {
  const source = fs.readFileSync(
    path.join(__dirname, '../../src/utils/error-firebase.ts'),
    'utf8',
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const module = { exports: {} };
  vm.runInNewContext(outputText, { module, exports: module.exports });
  return module.exports.hasilErrorFirebase;
}

const hasilErrorFirebase = loadErrorMapper();

function fixture(options = {}) {
  const calls = [];
  const auth = { currentUser: options.currentUser ?? null };
  const profile = {
    uid: DEMO_ACCOUNTS.ASISTEN.uid,
    email: DEMO_ACCOUNTS.ASISTEN.email,
    peran: 'ASISTEN',
    nama: 'Demo',
  };
  const f = {
    auth, calls, profile,
    readProfile: async () => ({ ok: true, data: profile }),
    signIn: async (_receivedAuth, email, password) => {
      calls.push(['signIn', email, password]);
      const account = Object.values(DEMO_ACCOUNTS).find(
        (candidate) => candidate.email === email && candidate.password === password,
      );
      assert.ok(account, 'Akun demo harus memakai kredensial yang dikonfigurasi.');
      auth.currentUser = { uid: account.uid, email: account.email };
      return { user: auth.currentUser };
    },
  };
  const adapters = {
    '@react-native-firebase/auth': {
      signInWithEmailAndPassword: async (receivedAuth, email, password) => {
        assert.equal(receivedAuth, auth);
        return f.signIn(receivedAuth, email, password);
      },
      signOut: async receivedAuth => {
        assert.equal(receivedAuth, auth); calls.push(['signOut']); auth.currentUser = null;
      },
    },
    '@/lib/firebase': {
      isFirebaseAvailable: options.available ?? true,
      getFirebaseServices: () => ({
        app: { options: { projectId: options.projectId ?? 'hadirin-staging' } },
        auth,
      }),
    },
    '@/services/auth-service': { ambilProfil: async () => f.readProfile() },
    '@/utils/error-firebase': { hasilErrorFirebase },
  };
  const source = fs.readFileSync(path.join(__dirname, '../../src/services/demo-login-service.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const module = { exports: {} };
  vm.runInNewContext(outputText, {
    module, exports: module.exports,
    process: { env: {
      EXPO_PUBLIC_DEMO_LOGIN_ENABLED: 'true', EXPO_PUBLIC_DEMO_LOGIN_ENVIRONMENT: 'staging',
      EXPO_PUBLIC_DEMO_LOGIN_PROJECT_ID: 'hadirin-staging',
      EXPO_PUBLIC_DEMO_ASISTEN_EMAIL: DEMO_ACCOUNTS.ASISTEN.email,
      EXPO_PUBLIC_DEMO_ASISTEN_PASSWORD: DEMO_ACCOUNTS.ASISTEN.password,
      EXPO_PUBLIC_DEMO_PRAKTIKAN_EMAIL: DEMO_ACCOUNTS.PRAKTIKAN.email,
      EXPO_PUBLIC_DEMO_PRAKTIKAN_PASSWORD: DEMO_ACCOUNTS.PRAKTIKAN.password,
      ...options.env,
    } },
    require: name => { assert.ok(name in adapters, name); return adapters[name]; },
  });
  f.service = module.exports;
  return f;
}

for (const peran of ['ASISTEN', 'PRAKTIKAN']) {
  test(`demo ${peran} signs in with configured email/password and returns profile`, async () => {
    const f = fixture();
    const account = DEMO_ACCOUNTS[peran];
    Object.assign(f.profile, {
      uid: account.uid,
      email: account.email,
      peran,
    });
    const result = await f.service.masukDemo(peran);
    assert.equal(result.ok, true);
    assert.equal(result.data, f.profile);
    assert.deepEqual(f.calls, [['signIn', account.email, account.password]]);
  });
}

for (const options of [
  { available: false }, { env: { EXPO_PUBLIC_DEMO_LOGIN_ENABLED: undefined } },
  { env: { EXPO_PUBLIC_DEMO_LOGIN_ENVIRONMENT: 'production' } },
  { env: { EXPO_PUBLIC_DEMO_LOGIN_PROJECT_ID: '' } },
  { env: { EXPO_PUBLIC_DEMO_ASISTEN_PASSWORD: '' } },
  { projectId: 'hadirin-production' }, { currentUser: { uid: 'manual' } },
]) {
  test(`disabled or unsafe client config cannot sign in to demo ${JSON.stringify(options)}`, async () => {
    const f = fixture(options);
    assert.equal((await f.service.masukDemo('ASISTEN')).ok, false);
    assert.equal(f.calls.length, 0);
  });
}

test('invalid role cannot sign in', async () => {
  const f = fixture();
  assert.equal((await f.service.masukDemo('ADMIN')).alasan, 'INPUT_TIDAK_VALID');
  assert.equal(f.calls.length, 0);
});

test('concurrent demo requests are rejected while the first login is pending', async () => {
  const f = fixture();
  let resolveSignIn;
  f.signIn = (_auth, email) => new Promise((resolve) => {
    resolveSignIn = () => {
      f.auth.currentUser = { uid: DEMO_ACCOUNTS.ASISTEN.uid, email };
      resolve({ user: f.auth.currentUser });
    };
  });
  const pending = f.service.masukDemo('ASISTEN');
  assert.equal((await f.service.masukDemo('PRAKTIKAN')).alasan, 'INPUT_TIDAK_VALID');
  resolveSignIn();
  assert.equal((await pending).ok, true);
});

for (const mode of ['missing', 'wrong-role', 'throws', 'account-changed']) {
  test(`profile validation ${mode} safely handles the signed-in session`, async () => {
    const f = fixture();
    f.readProfile = async () => {
      if (mode === 'throws') throw new Error('private server details');
      if (mode === 'missing') return { ok: false };
      if (mode === 'wrong-role') return { ok: true, data: { ...f.profile, peran: 'PRAKTIKAN' } };
      f.auth.currentUser = { uid: 'new-user' };
      return { ok: true, data: f.profile };
    };
    assert.equal((await f.service.masukDemo('ASISTEN')).ok, false);
    if (mode === 'account-changed') {
      assert.equal(f.auth.currentUser.uid, 'new-user');
      assert.ok(!f.calls.some(([name]) => name === 'signOut'));
    } else {
      assert.equal(f.auth.currentUser, null);
      assert.ok(f.calls.some(([name]) => name === 'signOut'));
    }
  });
}

for (const [code, alasan] of [
  ['auth/network-request-failed', 'JARINGAN'],
  ['firestore/unavailable', 'JARINGAN'],
  ['firestore/deadline-exceeded', 'TIMEOUT'],
  ['auth/operation-not-allowed', 'TIDAK_BERWENANG'],
  ['auth/invalid-credential', 'AUTENTIKASI_GAGAL'],
]) {
  test(`error ${code} is mapped safely and releases the in-flight lock`, async () => {
    const f = fixture();
    f.signIn = async () => { throw { code, message: 'PRIVATE' }; };
    const result = await f.service.masukDemo('ASISTEN');
    assert.equal(result.alasan, alasan);
    assert.ok(!result.pesan.includes('PRIVATE'));
    f.signIn = async (_auth, email, _password) => {
      const account = DEMO_ACCOUNTS.ASISTEN;
      f.auth.currentUser = { uid: account.uid, email: account.email };
      return { user: f.auth.currentUser };
    };
    assert.equal((await f.service.masukDemo('ASISTEN')).ok, true);
  });
}
