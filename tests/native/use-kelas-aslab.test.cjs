/* global __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function transpile(relativePath, root = '../../src') {
  return ts.transpileModule(
    fs.readFileSync(path.join(__dirname, root, relativePath), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } },
  ).outputText;
}

function loadModule(code, imports) {
  const module = { exports: {} };
  const context = {
    module,
    exports: module.exports,
    require(specifier) {
      if (Object.prototype.hasOwnProperty.call(imports, specifier)) {
        return imports[specifier];
      }
      throw new Error(`Unexpected require: ${specifier}`);
    },
  };
  vm.runInNewContext(code, context);
  return module.exports;
}

function depsChanged(previous, next) {
  return (
    !previous ||
    previous.length !== next.length ||
    next.some((value, index) => !Object.is(value, previous[index]))
  );
}

function createHookRenderer(hook) {
  const slots = [];
  let hookIndex = 0;
  let pendingEffects = [];

  const react = {
    useState(initial) {
      const index = hookIndex++;
      if (!slots[index]) {
        slots[index] = {
          kind: 'state',
          value: typeof initial === 'function' ? initial() : initial,
        };
      }
      const slot = slots[index];
      return [
        slot.value,
        (next) => {
          slot.value = typeof next === 'function' ? next(slot.value) : next;
        },
      ];
    },
    useMemo(factory, dependencies) {
      const index = hookIndex++;
      const previous = slots[index];
      if (!previous || depsChanged(previous.dependencies, dependencies)) {
        slots[index] = { kind: 'memo', dependencies, value: factory() };
      }
      return slots[index].value;
    },
    useCallback(callback, dependencies) {
      return react.useMemo(() => callback, dependencies);
    },
    useEffect(create, dependencies) {
      const index = hookIndex++;
      const previous = slots[index];
      if (!previous || depsChanged(previous.dependencies, dependencies)) {
        pendingEffects.push({ index, create, dependencies });
      }
    },
  };

  return {
    react,
    render() {
      hookIndex = 0;
      pendingEffects = [];
      const result = hook();
      for (const effect of pendingEffects) {
        const previous = slots[effect.index];
        previous?.cleanup?.();
        const cleanup = effect.create();
        slots[effect.index] = {
          kind: 'effect',
          dependencies: effect.dependencies,
          cleanup,
        };
      }
      return result;
    },
    unmount() {
      for (const slot of slots) slot?.cleanup?.();
    },
  };
}

function setupUseKelasAslab(initialOpsi) {
  let currentOpsi = initialOpsi;
  const kelasListeners = [];
  const penggunaListeners = [];
  const pesertaListeners = [];
  let hookModule;
  const renderer = createHookRenderer(() => hookModule.useKelasAslab(currentOpsi));

  hookModule = loadModule(transpile('hooks/use-kelas-aslab.ts'), {
    react: renderer.react,
    '@react-native-firebase/firestore': {
      collection: (_db, name) => ({ name }),
      where: (field, operator, value) => ({ field, operator, value }),
      query: (target, ...constraints) => ({ target, constraints }),
      onSnapshot: (q, onData, onError) => {
        const entry = { q, onData, onError, unsubscribed: false };
        penggunaListeners.push(entry);
        return () => {
          entry.unsubscribed = true;
        };
      },
    },
    '@/lib/firebase': {
      isFirebaseAvailable: true,
      getFirebaseServices: () => ({ db: {} }),
    },
    '@/services/kelas-service': {
      listenSemuaKelas: (onData, onError, sertakanArsip) => {
        const entry = { onData, onError, sertakanArsip, unsubscribed: false };
        kelasListeners.push(entry);
        return () => {
          entry.unsubscribed = true;
        };
      },
    },
    '@/services/peserta-service': {
      listenPesertaKelas: (idKelas, onData, onError) => {
        const entry = { idKelas, onData, onError, unsubscribed: false };
        pesertaListeners.push(entry);
        return () => {
          entry.unsubscribed = true;
        };
      },
    },
  });

  return {
    renderer,
    kelasListeners,
    penggunaListeners,
    pesertaListeners,
    setOpsi(nextOpsi) {
      currentOpsi = nextOpsi;
    },
  };
}

test('useKelasAslab: enabled false tidak memasang listener kelas, pengguna, maupun keanggotaan', () => {
  const ctx = setupUseKelasAslab({
    enabled: false,
    sertakanArsip: true,
    hitungPeserta: true,
  });

  const state = ctx.renderer.render();
  assert.equal(state.loading, false);
  assert.equal(state.error, null);
  assert.equal(state.kelas.length, 0);
  assert.equal(state.daftarAsisten.length, 0);
  assert.equal(Object.keys(state.jumlahPesertaPerKelas).length, 0);
  assert.equal(ctx.kelasListeners.length, 0);
  assert.equal(ctx.penggunaListeners.length, 0);
  assert.equal(ctx.pesertaListeners.length, 0);

  state.cobaLagi();
  const afterRetry = ctx.renderer.render();
  assert.equal(afterRetry.loading, false);
  assert.equal(ctx.kelasListeners.length, 0);

  ctx.renderer.unmount();
});

test('useKelasAslab: enabled true dengan hitungPeserta false tidak memasang listener keanggotaan', () => {
  const ctx = setupUseKelasAslab({
    enabled: true,
    sertakanArsip: true,
    hitungPeserta: false,
  });

  let state = ctx.renderer.render();
  assert.equal(state.loading, true);
  assert.equal(ctx.kelasListeners.length, 1);
  assert.equal(ctx.penggunaListeners.length, 1);
  assert.equal(ctx.pesertaListeners.length, 0);

  ctx.kelasListeners[0].onData([
    { idKelas: 'kelas-1', namaPraktikum: 'Basis Data', diarsipkan: false },
    { idKelas: 'kelas-2', namaPraktikum: 'Jarkom', diarsipkan: true },
  ]);

  state = ctx.renderer.render();
  assert.equal(state.loading, false);
  assert.equal(state.kelas.length, 2);
  assert.equal(ctx.pesertaListeners.length, 0);

  ctx.renderer.unmount();
});

test('useKelasAslab: default enabled & hitungPeserta true menghitung jumlah peserta aktif per kelas', () => {
  const ctx = setupUseKelasAslab();

  ctx.renderer.render();
  assert.equal(ctx.kelasListeners.length, 1);
  assert.equal(ctx.penggunaListeners.length, 1);

  ctx.kelasListeners[0].onData([
    { idKelas: 'kelas-1', namaPraktikum: 'Basis Data', diarsipkan: false },
  ]);
  ctx.renderer.render();
  assert.equal(ctx.pesertaListeners.length, 1);
  assert.equal(ctx.pesertaListeners[0].idKelas, 'kelas-1');

  ctx.pesertaListeners[0].onData([
    { uid: 'p1', status: 'AKTIF' },
    { uid: 'p2', status: 'NONAKTIF' },
    { uid: 'p3', status: 'AKTIF' },
  ]);

  const state = ctx.renderer.render();
  assert.equal(state.jumlahPesertaPerKelas['kelas-1'], 2);

  ctx.renderer.unmount();
});

test('useKelasAslab: mengubah enabled dari true ke false menghentikan seluruh listener aktif', () => {
  const ctx = setupUseKelasAslab({ enabled: true, hitungPeserta: true });

  ctx.renderer.render();
  ctx.kelasListeners[0].onData([
    { idKelas: 'kelas-1', namaPraktikum: 'Basis Data', diarsipkan: false },
  ]);
  ctx.renderer.render();

  assert.equal(ctx.kelasListeners[0].unsubscribed, false);
  assert.equal(ctx.penggunaListeners[0].unsubscribed, false);
  assert.equal(ctx.pesertaListeners[0].unsubscribed, false);

  ctx.setOpsi({ enabled: false, hitungPeserta: true });
  const state = ctx.renderer.render();

  assert.equal(state.loading, false);
  assert.equal(state.kelas.length, 0);
  assert.equal(ctx.kelasListeners[0].unsubscribed, true);
  assert.equal(ctx.penggunaListeners[0].unsubscribed, true);
  assert.equal(ctx.pesertaListeners[0].unsubscribed, true);

  ctx.renderer.unmount();
});
