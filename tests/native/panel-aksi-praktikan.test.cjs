/* global __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

function transpile(relativePath, root = '../../src') {
  return ts.transpileModule(
    fs.readFileSync(path.join(__dirname, root, relativePath), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } },
  ).outputText;
}

function loadModule(code, imports) {
  const module = { exports: {} };
  const customRequire = (specifier) => {
    if (Object.prototype.hasOwnProperty.call(imports, specifier)) {
      return imports[specifier];
    }
    throw new Error(`Unexpected require: ${specifier}`);
  };
  const fn = new Function('exports', 'require', 'module', code);
  fn(module.exports, customRequire, module);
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

const { evaluasiPanelAksiPraktikan } = loadModule(
  transpile('utils/panel-aksi-praktikan.ts'),
  {},
);

test('evaluasiPanelAksiPraktikan: izinLoading menahan Scan QR dan menyembunyikan Ajukan Izin', () => {
  const hasil = evaluasiPanelAksiPraktikan({
    statusSesi: 'DIBUKA',
    statusIzin: null,
    izinLoading: true,
    izinError: null,
    sudahPresensi: false,
  });

  assert.equal(hasil.presensiNonaktif, true);
  assert.equal(hasil.bolehAjukanIzin, false);
  assert.equal(hasil.judulTombol, 'Scan QR');
  assert.equal(hasil.pesanPresensi, 'Memeriksa status izin...');
});

test('evaluasiPanelAksiPraktikan: izinError menahan Scan QR dan menyembunyikan Ajukan Izin', () => {
  const hasil = evaluasiPanelAksiPraktikan({
    statusSesi: 'DIBUKA',
    statusIzin: null,
    izinLoading: false,
    izinError: 'firestore/permission-denied',
    sudahPresensi: false,
  });

  assert.equal(hasil.presensiNonaktif, true);
  assert.equal(hasil.bolehAjukanIzin, false);
  assert.equal(hasil.pesanPresensi, 'Status izin belum berhasil dimuat.');
});

test('evaluasiPanelAksiPraktikan: sudahPresensi menonaktifkan scan ulang dan menyembunyikan Ajukan Izin', () => {
  const denganWaktu = evaluasiPanelAksiPraktikan({
    statusSesi: 'DIBUKA',
    statusIzin: null,
    izinLoading: false,
    sudahPresensi: true,
    waktuPresensi: '2 Des 2026, 10.05',
  });
  assert.equal(denganWaktu.judulTombol, 'Sudah Presensi');
  assert.equal(denganWaktu.presensiNonaktif, true);
  assert.equal(denganWaktu.bolehAjukanIzin, false);
  assert.equal(denganWaktu.pesanPresensi, 'Tercatat pada 2 Des 2026, 10.05');

  const tanpaWaktu = evaluasiPanelAksiPraktikan({
    statusSesi: 'DIBUKA',
    sudahPresensi: true,
  });
  assert.equal(tanpaWaktu.judulTombol, 'Sudah Presensi');
  assert.equal(tanpaWaktu.presensiNonaktif, true);
  assert.equal(tanpaWaktu.bolehAjukanIzin, false);
  assert.equal(tanpaWaktu.pesanPresensi, 'Kehadiranmu sudah tercatat.');
});

test('evaluasiPanelAksiPraktikan: sudah mengajukan izin menyembunyikan Ajukan Izin', () => {
  const menunggu = evaluasiPanelAksiPraktikan({
    statusSesi: 'DIBUKA',
    statusIzin: 'MENUNGGU',
    izinLoading: false,
    sudahPresensi: false,
  });
  assert.equal(menunggu.presensiNonaktif, true);
  assert.equal(menunggu.bolehAjukanIzin, false);
  assert.equal(menunggu.judulTombol, 'Presensi Tidak Tersedia');

  const disetujui = evaluasiPanelAksiPraktikan({
    statusSesi: 'DIBUKA',
    statusIzin: 'DISETUJUI',
    izinLoading: false,
    sudahPresensi: false,
  });
  assert.equal(disetujui.presensiNonaktif, true);
  assert.equal(disetujui.bolehAjukanIzin, false);

  const ditolak = evaluasiPanelAksiPraktikan({
    statusSesi: 'DIBUKA',
    statusIzin: 'DITOLAK',
    izinLoading: false,
    sudahPresensi: false,
  });
  assert.equal(ditolak.presensiNonaktif, false);
  assert.equal(ditolak.bolehAjukanIzin, false);
  assert.equal(ditolak.pesanPresensi, 'Izin ditolak · silakan lakukan scan QR.');
});

test('evaluasiPanelAksiPraktikan: praktikan yang memenuhi syarat bisa mengajukan izin dan scan saat dibuka', () => {
  const dibuka = evaluasiPanelAksiPraktikan({
    statusSesi: 'DIBUKA',
    statusIzin: null,
    izinLoading: false,
    izinError: null,
    sudahPresensi: false,
  });
  assert.equal(dibuka.presensiNonaktif, false);
  assert.equal(dibuka.bolehAjukanIzin, true);

  const belumDibuka = evaluasiPanelAksiPraktikan({
    statusSesi: 'BELUM_DIBUKA',
    statusIzin: null,
    izinLoading: false,
    izinError: null,
    sudahPresensi: false,
  });
  assert.equal(belumDibuka.presensiNonaktif, true);
  assert.equal(belumDibuka.bolehAjukanIzin, true);
});

test('evaluasiPanelAksiPraktikan: sesi DITUTUP menonaktifkan kedua aksi', () => {
  const ditutup = evaluasiPanelAksiPraktikan({
    statusSesi: 'DITUTUP',
    statusIzin: null,
    izinLoading: false,
    izinError: null,
    sudahPresensi: false,
  });
  assert.equal(ditutup.presensiNonaktif, true);
  assert.equal(ditutup.bolehAjukanIzin, false);
  assert.equal(ditutup.pesanPresensi, 'Sesi telah berakhir.');
});

function setupUseIzinPengguna(initialUid) {
  let currentUid = initialUid;
  const listeners = [];
  let hookModule;
  const renderer = createHookRenderer(() => hookModule.useIzinPengguna(currentUid));

  hookModule = loadModule(transpile('hooks/use-izin-pengguna.ts'), {
    react: renderer.react,
    '@/services/izin-service': {
      listenIzinPengguna: (uid, onData, onError) => {
        const entry = { uid, onData, onError, unsubscribed: false };
        listeners.push(entry);
        return () => {
          entry.unsubscribed = true;
        };
      },
    },
  });

  return {
    renderer,
    listeners,
    setUid(nextUid) {
      currentUid = nextUid;
    },
  };
}

test('useIzinPengguna: error listener terekspos dan cobaLagi memulihkan daftar izin', () => {
  const ctx = setupUseIzinPengguna('prk-1');

  let state = ctx.renderer.render();
  assert.equal(state.loading, true);
  assert.equal(state.error, null);
  assert.equal(ctx.listeners.length, 1);

  ctx.listeners[0].onError(new Error('Koneksi izin gagal'));
  state = ctx.renderer.render();
  assert.equal(state.loading, false);
  assert.equal(state.error, 'Koneksi izin gagal');
  assert.equal(state.izin.length, 0);

  state.cobaLagi();
  state = ctx.renderer.render();
  assert.equal(ctx.listeners[0].unsubscribed, true);
  assert.equal(ctx.listeners.length, 2);
  assert.equal(state.loading, true);
  assert.equal(state.error, null);

  ctx.listeners[1].onData([
    { idIzin: 'sesi-1_prk-1', sesiId: 'sesi-1', statusIzin: 'MENUNGGU' },
  ]);
  state = ctx.renderer.render();
  assert.equal(state.loading, false);
  assert.equal(state.error, null);
  assert.equal(state.izin.length, 1);
  assert.equal(state.izin[0].statusIzin, 'MENUNGGU');

  ctx.renderer.unmount();
  assert.equal(ctx.listeners[1].unsubscribed, true);
});

test('useIzinPengguna: uid null tidak memasang listener', () => {
  const ctx = setupUseIzinPengguna(null);
  const state = ctx.renderer.render();
  assert.equal(state.loading, false);
  assert.equal(state.error, null);
  assert.equal(state.izin.length, 0);
  assert.equal(ctx.listeners.length, 0);
  ctx.renderer.unmount();
});
