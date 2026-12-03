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

function setupUseRiwayatKehadiran(uid = 'prk-1') {
  const presensiListeners = [];
  const sesiListeners = [];
  const kelasListeners = [];
  let hookModule;
  const renderer = createHookRenderer(() => hookModule.useRiwayatKehadiran(uid));

  hookModule = loadModule(transpile('hooks/use-riwayat-kehadiran.ts'), {
    react: renderer.react,
    '@react-native-firebase/firestore': {
      doc: (_db, koleksi, id) => ({ koleksi, id }),
      onSnapshot: (target, onData, onError) => {
        const entry = { target, onData, onError, unsubscribed: false };
        kelasListeners.push(entry);
        return () => {
          entry.unsubscribed = true;
        };
      },
    },
    '@/lib/firebase': {
      isFirebaseAvailable: true,
      getFirebaseServices: () => ({ db: {} }),
    },
    '@/services/presensi-service': {
      listenPresensiPengguna: (userId, onData, onError) => {
        const entry = { userId, onData, onError, unsubscribed: false };
        presensiListeners.push(entry);
        return () => {
          entry.unsubscribed = true;
        };
      },
    },
    '@/services/sesi-service': {
      listenSesiById: (sesiId, onData, onError) => {
        const entry = { sesiId, onData, onError, unsubscribed: false };
        sesiListeners.push(entry);
        return () => {
          entry.unsubscribed = true;
        };
      },
    },
  });

  return {
    renderer,
    presensiListeners,
    sesiListeners,
    kelasListeners,
    findSesiListener(sesiId, fromIndex = 0) {
      return sesiListeners.slice(fromIndex).find((l) => l.sesiId === sesiId);
    },
  };
}

function buatPresensi(sesiId, kelasId, waktuMs) {
  return {
    idPresensi: `${sesiId}_prk-1`,
    sesiId,
    kelasId,
    uid: 'prk-1',
    waktuHadir: new Date(waktuMs),
  };
}

function buatSesi(idSesi, kelasId, judul) {
  return {
    idSesi,
    kelasId,
    judul,
    namaPraktikum: 'Struktur Data',
    labId: 'lab-1',
    lokasi: 'Lab 1',
    waktuMulai: new Date(1000),
    waktuSelesai: null,
    statusSesi: 'DITUTUP',
    diarsipkan: false,
  };
}

test('useRiwayatKehadiran: sesi pertama gagal lalu sesi kedua berhasil tetap keluar dari loading dan mempertahankan error', () => {
  const ctx = setupUseRiwayatKehadiran('prk-1');

  let state = ctx.renderer.render();
  assert.equal(state.loading, true);
  assert.equal(ctx.presensiListeners.length, 1);

  ctx.presensiListeners[0].onData([
    buatPresensi('sesi-1', 'kelas-1', 1000),
    buatPresensi('sesi-2', 'kelas-1', 2000),
  ]);

  state = ctx.renderer.render();
  assert.equal(state.loading, true);
  assert.equal(ctx.sesiListeners.length, 2);

  const listener1 = ctx.findSesiListener('sesi-1');
  const listener2 = ctx.findSesiListener('sesi-2');
  assert.ok(listener1);
  assert.ok(listener2);

  listener1.onError(new Error('permission-denied'));
  state = ctx.renderer.render();
  assert.equal(state.loading, true);
  assert.match(state.error ?? '', /1 detail sesi gagal dimuat/);

  listener2.onData(buatSesi('sesi-2', 'kelas-1', 'Pertemuan 2'));
  state = ctx.renderer.render();
  assert.equal(state.loading, false);
  assert.match(state.error ?? '', /1 detail sesi gagal dimuat/);
  assert.equal(state.riwayat.length, 1);
  assert.equal(state.riwayat[0].sesi.idSesi, 'sesi-2');

  ctx.renderer.unmount();
});

test('useRiwayatKehadiran: sesi kedua berhasil lebih dulu lalu sesi pertama gagal keluar dari loading dengan riwayat parsial', () => {
  const ctx = setupUseRiwayatKehadiran('prk-1');
  ctx.renderer.render();

  ctx.presensiListeners[0].onData([
    buatPresensi('sesi-1', 'kelas-1', 1000),
    buatPresensi('sesi-2', 'kelas-1', 2000),
  ]);

  const listener1 = ctx.findSesiListener('sesi-1');
  const listener2 = ctx.findSesiListener('sesi-2');

  listener2.onData(buatSesi('sesi-2', 'kelas-1', 'Pertemuan 2'));
  let state = ctx.renderer.render();
  assert.equal(state.loading, true);
  assert.equal(state.error, null);
  assert.equal(state.riwayat.length, 1);

  listener1.onError(new Error('unavailable'));
  state = ctx.renderer.render();
  assert.equal(state.loading, false);
  assert.match(state.error ?? '', /1 detail sesi gagal dimuat/);
  assert.equal(state.riwayat.length, 1);
  assert.equal(state.riwayat[0].sesi.idSesi, 'sesi-2');

  ctx.renderer.unmount();
});

test('useRiwayatKehadiran: cobaLagi menghentikan listener lama, masuk loading, dan pulih saat semua sesi berhasil', () => {
  const ctx = setupUseRiwayatKehadiran('prk-1');
  ctx.renderer.render();

  ctx.presensiListeners[0].onData([
    buatPresensi('sesi-1', 'kelas-1', 1000),
    buatPresensi('sesi-2', 'kelas-1', 2000),
  ]);

  ctx.findSesiListener('sesi-1').onError(new Error('unavailable'));
  ctx.findSesiListener('sesi-2').onData(buatSesi('sesi-2', 'kelas-1', 'Pertemuan 2'));

  let state = ctx.renderer.render();
  assert.equal(state.loading, false);
  assert.match(state.error ?? '', /1 detail sesi gagal dimuat/);

  state.cobaLagi();
  state = ctx.renderer.render();
  assert.equal(state.loading, true);
  assert.equal(state.error, null);
  assert.equal(ctx.presensiListeners[0].unsubscribed, true);
  assert.equal(ctx.sesiListeners[0].unsubscribed, true);
  assert.equal(ctx.sesiListeners[1].unsubscribed, true);
  assert.equal(ctx.presensiListeners.length, 2);

  const offsetSesi = ctx.sesiListeners.length;
  ctx.presensiListeners[1].onData([
    buatPresensi('sesi-1', 'kelas-1', 1000),
    buatPresensi('sesi-2', 'kelas-1', 2000),
  ]);

  ctx.findSesiListener('sesi-1', offsetSesi).onData(buatSesi('sesi-1', 'kelas-1', 'Pertemuan 1'));
  ctx.findSesiListener('sesi-2', offsetSesi).onData(buatSesi('sesi-2', 'kelas-1', 'Pertemuan 2'));

  state = ctx.renderer.render();
  assert.equal(state.loading, false);
  assert.equal(state.error, null);
  assert.equal(state.riwayat.length, 2);
  assert.equal(state.riwayat[0].sesi.idSesi, 'sesi-2');
  assert.equal(state.riwayat[1].sesi.idSesi, 'sesi-1');

  ctx.renderer.unmount();
});

test('useRiwayatKehadiran: daftar presensi kosong selesai tanpa loading dan tanpa error', () => {
  const ctx = setupUseRiwayatKehadiran('prk-1');
  ctx.renderer.render();

  ctx.presensiListeners[0].onData([]);
  const state = ctx.renderer.render();
  assert.equal(state.loading, false);
  assert.equal(state.error, null);
  assert.equal(state.riwayat.length, 0);
  assert.equal(ctx.sesiListeners.length, 0);

  ctx.renderer.unmount();
});
