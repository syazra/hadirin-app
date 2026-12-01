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

function depsChanged(previous, next) {
  return !previous || previous.length !== next.length ||
    next.some((value, index) => !Object.is(value, previous[index]));
}

function createHookRenderer(hook) {
  const slots = [];
  let hookIndex = 0;
  let pendingEffects = [];
  let result;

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
      return [slot.value, (next) => {
        slot.value = typeof next === 'function' ? next(slot.value) : next;
      }];
    },
    useRef(initial) {
      const index = hookIndex++;
      if (!slots[index]) slots[index] = { kind: 'ref', value: { current: initial } };
      return slots[index].value;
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
      result = hook();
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

function setup(initialTime = '2026-12-01T04:00:00.000Z') {
  const RealDate = Date;
  let nowMs = RealDate.parse(initialTime);
  class ControlledDate extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [nowMs]));
    }
    static now() {
      return nowMs;
    }
  }

  const timers = [];
  const listeners = [];
  const kelasListeners = [];
  const pesertaListeners = [];
  const appStateListeners = new Set();
  let hookModule;
  const renderer = createHookRenderer(() => hookModule.useAslabDashboard());
  const react = renderer.react;
  let authState = {
    pengguna: { uid: 'aslab-01', peran: 'ASLAB' },
    loading: false,
    peran: 'ASLAB',
    profilBelumLengkap: false,
  };

  const firestore = {
    collection: (_db, name) => ({ name }),
    where: (field, operator, value) => ({ field, operator, value }),
    orderBy: (field, direction) => ({ orderBy: [field, direction] }),
    query: (target, ...constraints) => ({ target, constraints }),
    Timestamp: { fromDate: (date) => ({ toDate: () => date, date }) },
    onSnapshot: (target, onData, onError) => {
      const listener = { target, onData, onError, unsubscribed: false };
      listeners.push(listener);
      return () => { listener.unsubscribed = true; };
    },
  };
  const imports = {
    react,
    'react-native': {
      AppState: {
        currentState: 'active',
        addEventListener: (_event, callback) => {
          appStateListeners.add(callback);
          return { remove: () => appStateListeners.delete(callback) };
        },
      },
    },
    '@react-native-firebase/firestore': firestore,
    '@/hooks/use-auth': { useAuth: () => authState },
    '@/lib/firebase': {
      isFirebaseAvailable: true,
      getFirebaseServices: () => ({ db: {} }),
    },
    '@/services/kelas-service': {
      listenSemuaKelas: (onData, onError, includeArchived) => {
        const listener = { onData, onError, includeArchived, unsubscribed: false };
        kelasListeners.push(listener);
        return () => { listener.unsubscribed = true; };
      },
    },
    '@/services/peserta-service': {
      listenPesertaKelas: (idKelas, onData, onError) => {
        const listener = { idKelas, onData, onError, unsubscribed: false };
        pesertaListeners.push(listener);
        return () => { listener.unsubscribed = true; };
      },
    },
  };
  imports['@/utils/periode-waktu'] = loadModule(
    transpile('utils/periode-waktu.ts'),
    {},
    ControlledDate,
  );
  imports['@/services/aslab-dashboard-service'] = loadModule(
    transpile('services/aslab-dashboard-service.ts'),
    { '@/utils/periode-waktu': imports['@/utils/periode-waktu'] },
    ControlledDate,
  );

  hookModule = loadModule(
    transpile('hooks/use-aslab-dashboard.ts'),
    imports,
    ControlledDate,
    (callback, delay) => {
      const timer = { callback, delay, due: nowMs + delay, cancelled: false };
      timers.push(timer);
      return timer;
    },
    (timer) => { timer.cancelled = true; },
  );
  return {
    renderer,
    timers,
    listeners,
    kelasListeners,
    pesertaListeners,
    appStateListeners,
    getAuth: () => authState,
    setAuth: (next) => { authState = next; },
    date: (value) => new ControlledDate(value),
    advanceTo: (date) => {
      nowMs = RealDate.parse(date);
      for (const timer of timers) {
        if (!timer.cancelled && timer.due <= nowMs) {
          timer.cancelled = true;
          timer.callback();
        }
      }
    },
    get now() { return new ControlledDate(nowMs); },
  };
}

function loadModule(code, imports, DateConstructor = Date, setTimer = setTimeout, clearTimer = clearTimeout) {
  const exports = {};
  vm.runInNewContext(code, {
    exports,
    Date: DateConstructor,
    setTimeout: setTimer,
    clearTimeout: clearTimer,
    require: (name) => {
      assert.ok(name in imports, `Import tidak dimock: ${name}`);
      return imports[name];
    },
  });
  return exports;
}

function doc(id, data) {
  return { id, data: () => data };
}

function activeClass(idKelas = 'kelas-01') {
  return {
    idKelas,
    namaPraktikum: 'Praktikum Uji',
    asistenUid: 'asisten-01',
    labId: 'lab-01',
    gracePeriodMenit: 0,
    nominalDenda: 0,
    diarsipkan: false,
    dibuatPada: null,
  };
}

function membership({ uid, peran = 'PRAKTIKAN', status = 'AKTIF' }) {
  return {
    idKeanggotaan: `kelas-01_${uid}`,
    kelasId: 'kelas-01',
    uid,
    nama: uid,
    nim: '240601000001',
    peran,
    status,
  };
}

test('dashboard hook integrates live sources, retries, filters, timer, identity and cleanup', () => {
  const f = setup();
  let view = f.renderer.render();

  assert.equal(view.status.laboratorium.loading, true);
  assert.equal(view.ringkasanLaboratorium, null);
  assert.equal(view.ringkasanPraktikan, null);
  assert.equal(f.kelasListeners.length, 1);
  assert.equal(f.listeners.length, 1);

  const labListener = f.listeners[0];
  labListener.onData({ docs: [doc('lab-01', {
    kodeLab: 'A', nama: 'Lab A', lokasiGedung: 'Gedung A', aktif: true,
  })] });
  f.kelasListeners[0].onData([activeClass()]);
  view = f.renderer.render();

  assert.equal(f.kelasListeners[0].includeArchived, false);
  assert.equal(f.pesertaListeners.length, 1);
  assert.equal(f.listeners.length, 2);
  const memberListener = f.pesertaListeners[0];
  memberListener.onData([
    membership({ uid: 'praktikan-01' }),
    membership({ uid: 'asisten-01', peran: 'ASISTEN' }),
  ]);
  const sessionListener = f.listeners.find((item) => item.target.target.name === 'sesi');
  assert.ok(sessionListener);
  sessionListener.onData({ docs: [doc('sesi-01', {
    kelasId: 'kelas-01',
    judul: 'Pertemuan 1',
    waktuMulai: f.date('2026-12-01T04:30:00.000Z'),
    waktuSelesai: f.date('2026-12-01T05:30:00.000Z'),
    statusSesi: 'BELUM_DIBUKA',
    diarsipkan: false,
  })] });
  view = f.renderer.render();

  assert.equal(view.ringkasanLaboratorium.jumlahTotal, 1);
  assert.equal(view.ringkasanPraktikan.jumlahUnik, 1);
  assert.equal(view.ringkasanPraktikan.jumlahUnikPerLab['lab-01'], 1);
  assert.equal(view.aktivitasAkanDatang[0].judul, 'Pertemuan 1');
  assert.equal(view.aktivitasAkanDatang[0].lokasi, 'Gedung A');
  assert.equal(view.kegiatanLaboratorium.length, 1);
  assert.equal(view.kegiatanLaboratorium[0].status, 'AKAN DATANG');
  assert.equal(view.kegiatanLaboratorium[0].aktivitas.idSesi, 'sesi-01');
  assert.ok(sessionListener.target.constraints.some((item) => item.field === 'kelasId'));

  memberListener.onData([
    membership({ uid: 'praktikan-01' }),
    membership({ uid: 'praktikan-02' }),
    membership({ uid: 'asisten-01', peran: 'ASISTEN' }),
  ]);
  view = f.renderer.render();
  assert.equal(view.ringkasanPraktikan.jumlahUnik, 2);

  const membersBeforePeriodChange = f.pesertaListeners.length;
  view.ubahPeriode('BULAN');
  view = f.renderer.render();
  assert.equal(sessionListener.unsubscribed, true);
  assert.equal(f.pesertaListeners.length, membersBeforePeriodChange);
  assert.equal(view.ringkasanLaboratorium.jumlahTotal, 1);
  assert.equal(view.ringkasanPraktikan.jumlahUnik, 2);
  assert.equal(view.periode, 'BULAN');

  let nextSessionListener = f.listeners.filter((item) => item.target.target.name === 'sesi').at(-1);
  assert.notEqual(nextSessionListener, sessionListener);
  assert.equal(nextSessionListener.unsubscribed, false);
  const sessionStart = nextSessionListener.target.constraints.find(
    (item) => item.field === 'waktuMulai' && item.operator === '>=',
  );
  assert.equal(sessionStart.value.date.toISOString(), '2026-11-30T17:00:00.000Z');
  nextSessionListener.onData({ docs: [doc('sesi-01', {
    kelasId: 'kelas-01',
    judul: 'Pertemuan 1',
    lokasi: 'Gedung A',
    waktuMulai: f.date('2026-12-01T04:30:00.000Z'),
    waktuSelesai: f.date('2026-12-01T05:30:00.000Z'),
    statusSesi: 'BELUM_DIBUKA',
    diarsipkan: false,
  })] });
  view = f.renderer.render();
  assert.equal(view.periode, 'BULAN');
  assert.equal(view.aktivitasAkanDatang.length, 1);

  f.advanceTo('2026-12-01T04:30:00.010Z');
  view = f.renderer.render();
  assert.equal(view.aktivitasSaatIni.length, 1);
  assert.equal(view.kegiatanLaboratorium[0].status, 'SEDANG BERLANGSUNG');

  nextSessionListener.onData({ docs: [doc('sesi-01', {
    kelasId: 'kelas-01',
    judul: 'Pertemuan 1',
    lokasi: 'Gedung A',
    waktuMulai: f.date('2026-12-01T04:30:00.000Z'),
    waktuSelesai: f.date('2026-12-01T05:30:00.000Z'),
    statusSesi: 'DIBUKA',
    diarsipkan: false,
  })] });
  view = f.renderer.render();
  assert.equal(view.aktivitasSaatIni[0].statusSesi, 'DIBUKA');

  for (const listener of f.appStateListeners) listener('background');
  f.renderer.render();
  f.advanceTo('2026-12-01T05:30:00.010Z');
  for (const listener of f.appStateListeners) listener('active');
  view = f.renderer.render();
  assert.equal(view.riwayatAktivitas[0].sesiBelumDitutup, true);

  nextSessionListener.onError(Object.assign(new Error('denied'), { code: 'firestore/permission-denied' }));
  view = f.renderer.render();
  assert.equal(view.status.sesi.loading, false);
  assert.match(view.status.sesi.error, /izin/);

  const oldSessionCount = f.listeners.filter((item) => item.target.target.name === 'sesi').length;
  view.cobaLagiSesi();
  view = f.renderer.render();
  assert.equal(nextSessionListener.unsubscribed, true);
  assert.equal(f.listeners.filter((item) => item.target.target.name === 'sesi').length, oldSessionCount + 1);
  assert.equal(view.status.sesi.loading, true);

  memberListener.onError(Object.assign(new Error('denied'), { code: 'firestore/permission-denied' }));
  view = f.renderer.render();
  assert.equal(view.status.keanggotaan.loading, false);
  assert.match(view.status.keanggotaan.error, /izin/);
  assert.equal(view.ringkasanPraktikan, null);

  const oldMemberCount = f.pesertaListeners.length;
  view.cobaLagiKeanggotaan();
  view = f.renderer.render();
  assert.equal(memberListener.unsubscribed, true);
  assert.equal(f.pesertaListeners.length, oldMemberCount + 1);
  assert.equal(view.status.keanggotaan.loading, true);
  const retriedMemberListener = f.pesertaListeners.at(-1);
  retriedMemberListener.onData([
    membership({ uid: 'praktikan-01' }),
    membership({ uid: 'praktikan-02' }),
    membership({ uid: 'asisten-01', peran: 'ASISTEN' }),
  ]);
  view = f.renderer.render();
  assert.equal(view.ringkasanPraktikan.jumlahUnik, 2);

  const staleMemberCallback = memberListener.onData;
  f.setAuth({
    pengguna: { uid: 'aslab-02', peran: 'ASLAB' },
    loading: false,
    peran: 'ASLAB',
    profilBelumLengkap: false,
  });
  view = f.renderer.render();
  assert.equal(labListener.unsubscribed, true);
  assert.equal(memberListener.unsubscribed, true);
  assert.equal(f.kelasListeners[0].unsubscribed, true);
  assert.equal(view.ringkasanPraktikan, null);
  staleMemberCallback([membership({ uid: 'akun-lama' })]);
  view = f.renderer.render();
  assert.equal(view.ringkasanPraktikan, null);

  assert.ok(f.kelasListeners.length >= 2);
  f.renderer.unmount();
  assert.equal(f.appStateListeners.size, 0);
  assert.ok(f.listeners.every((item) => item.unsubscribed));
  assert.ok(f.kelasListeners.every((item) => item.unsubscribed));
  assert.ok(f.pesertaListeners.every((item) => item.unsubscribed));
  assert.ok(f.timers.every((timer) => timer.cancelled));
});
