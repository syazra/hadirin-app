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

function setupUseIzinAsisten(initialUid = 'asisten-1') {
  const kelasListeners = [];
  const izinListeners = [];
  const anggotaListeners = [];
  let hookModule;
  const renderer = createHookRenderer(() => hookModule.useIzinAsisten(initialUid));

  hookModule = loadModule(transpile('hooks/use-izin-asisten.ts'), {
    react: renderer.react,
    '@react-native-firebase/firestore': {
      collection: (_db, name) => ({ name }),
      where: (field, operator, value) => ({ field, operator, value }),
      query: (target, ...constraints) => ({ target, constraints }),
      onSnapshot: (q, onData, onError) => {
        const entry = { q, onData, onError, unsubscribed: false };
        anggotaListeners.push(entry);
        return () => {
          entry.unsubscribed = true;
        };
      },
    },
    '@/lib/firebase': {
      getFirebaseServices: () => ({ db: {} }),
    },
    '@/services/kelas-service': {
      listenKelasAsisten: (uid, onData, onError, sertakanArsip) => {
        const entry = {
          uid,
          onData,
          onError,
          sertakanArsip,
          unsubscribed: false,
        };
        kelasListeners.push(entry);
        return () => {
          entry.unsubscribed = true;
        };
      },
    },
    '@/services/izin-service': {
      listenIzinKelas: (kelasId, onData, onError) => {
        const entry = { kelasId, onData, onError, unsubscribed: false };
        izinListeners.push(entry);
        return () => {
          entry.unsubscribed = true;
        };
      },
    },
  });

  return {
    renderer,
    kelasListeners,
    izinListeners,
    anggotaListeners,
    findIzinListener(kelasId, fromIndex = 0) {
      return izinListeners.slice(fromIndex).find((l) => l.kelasId === kelasId);
    },
  };
}

function buatIzin(idIzin, kelasId, waktuMs) {
  return {
    idIzin,
    sesiId: `sesi-${kelasId}`,
    kelasId,
    uid: 'prk-1',
    alasan: 'Sakit demam',
    statusIzin: 'MENUNGGU',
    dibuatPada: new Date(waktuMs),
  };
}

test('useIzinAsisten: kelas A gagal lebih dulu lalu kelas B berhasil tetap keluar dari loading dan mempertahankan error', () => {
  const ctx = setupUseIzinAsisten('asisten-1');

  let state = ctx.renderer.render();
  assert.equal(state.loading, true);
  assert.equal(ctx.kelasListeners.length, 1);

  ctx.kelasListeners[0].onData([
    { idKelas: 'kelas-a', diarsipkan: false },
    { idKelas: 'kelas-b', diarsipkan: false },
  ]);

  state = ctx.renderer.render();
  assert.equal(state.loading, true);
  assert.equal(ctx.izinListeners.length, 2);

  const listenerA = ctx.findIzinListener('kelas-a');
  const listenerB = ctx.findIzinListener('kelas-b');
  assert.ok(listenerA);
  assert.ok(listenerB);

  listenerA.onError(new Error('permission-denied'));
  state = ctx.renderer.render();
  assert.equal(state.loading, true);
  assert.match(state.error ?? '', /1 kelas gagal dimuat/);

  listenerB.onData([buatIzin('sesi-b_prk-1', 'kelas-b', 1000)]);
  state = ctx.renderer.render();
  assert.equal(state.loading, false);
  assert.match(state.error ?? '', /1 kelas gagal dimuat/);
  assert.equal(state.izin.length, 1);
  assert.equal(state.izin[0].idIzin, 'sesi-b_prk-1');

  ctx.renderer.unmount();
});

test('useIzinAsisten: kelas B berhasil lebih dulu lalu kelas A gagal keluar dari loading dan mempertahankan izin kelas B', () => {
  const ctx = setupUseIzinAsisten('asisten-1');
  ctx.renderer.render();

  ctx.kelasListeners[0].onData([
    { idKelas: 'kelas-a', diarsipkan: false },
    { idKelas: 'kelas-b', diarsipkan: false },
  ]);

  const listenerA = ctx.findIzinListener('kelas-a');
  const listenerB = ctx.findIzinListener('kelas-b');

  listenerB.onData([buatIzin('sesi-b_prk-1', 'kelas-b', 2000)]);
  let state = ctx.renderer.render();
  assert.equal(state.loading, true);
  assert.equal(state.error, null);
  assert.equal(state.izin.length, 1);

  listenerA.onError(new Error('unavailable'));
  state = ctx.renderer.render();
  assert.equal(state.loading, false);
  assert.match(state.error ?? '', /1 kelas gagal dimuat/);
  assert.equal(state.izin.length, 1);
  assert.equal(state.izin[0].idIzin, 'sesi-b_prk-1');

  ctx.renderer.unmount();
});

test('useIzinAsisten: cobaLagi menghentikan listener lama, masuk loading, dan membersihkan error saat semua kelas berhasil', () => {
  const ctx = setupUseIzinAsisten('asisten-1');
  ctx.renderer.render();

  ctx.kelasListeners[0].onData([
    { idKelas: 'kelas-a', diarsipkan: false },
    { idKelas: 'kelas-b', diarsipkan: false },
  ]);

  ctx.findIzinListener('kelas-a').onError(new Error('unavailable'));
  ctx.findIzinListener('kelas-b').onData([buatIzin('sesi-b_prk-1', 'kelas-b', 1000)]);

  let state = ctx.renderer.render();
  assert.equal(state.loading, false);
  assert.match(state.error ?? '', /1 kelas gagal dimuat/);

  state.cobaLagi();
  state = ctx.renderer.render();
  assert.equal(state.loading, true);
  assert.equal(state.error, null);
  assert.equal(ctx.kelasListeners[0].unsubscribed, true);
  assert.equal(ctx.izinListeners[0].unsubscribed, true);
  assert.equal(ctx.izinListeners[1].unsubscribed, true);
  assert.equal(ctx.kelasListeners.length, 2);

  const offsetIzin = ctx.izinListeners.length;
  ctx.kelasListeners[1].onData([
    { idKelas: 'kelas-a', diarsipkan: false },
    { idKelas: 'kelas-b', diarsipkan: false },
  ]);

  ctx.findIzinListener('kelas-a', offsetIzin).onData([
    buatIzin('sesi-a_prk-1', 'kelas-a', 3000),
  ]);
  ctx.findIzinListener('kelas-b', offsetIzin).onData([
    buatIzin('sesi-b_prk-1', 'kelas-b', 1000),
  ]);

  state = ctx.renderer.render();
  assert.equal(state.loading, false);
  assert.equal(state.error, null);
  assert.equal(state.izin.length, 2);
  assert.equal(state.izin[0].idIzin, 'sesi-a_prk-1');
  assert.equal(state.izin[1].idIzin, 'sesi-b_prk-1');

  ctx.renderer.unmount();
});

test('useIzinAsisten: kelas arsip dikecualikan dan kelas aktif kosong selesai tanpa loading', () => {
  const ctx = setupUseIzinAsisten('asisten-1');
  ctx.renderer.render();

  ctx.kelasListeners[0].onData([
    { idKelas: 'kelas-arsip', diarsipkan: true },
  ]);

  const state = ctx.renderer.render();
  assert.equal(state.loading, false);
  assert.equal(state.error, null);
  assert.equal(state.izin.length, 0);
  assert.equal(ctx.izinListeners.length, 0);

  ctx.renderer.unmount();
});
